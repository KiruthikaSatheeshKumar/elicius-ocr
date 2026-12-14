import copy, os, re
from datetime import datetime
from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from sqlalchemy import or_
from sqlalchemy.orm import Session
from ..core import current_user, get_db, store_path
from ..models import Logbook, LogbookFile, LogbookRow, LogbookShare, LogbookTable, Template, User
from ..services import build_pdf, build_xlsx, initial_rows, norm_config

router = APIRouter(tags=["logbooks"])
LEVEL = {"viewer": 1, "contributor": 2, "editor": 3, "owner": 4}
NAME = {v: k for k, v in LEVEL.items()}


def level(user: User, lb: Logbook) -> int:
    if lb.owner_id == user.id:
        return 4
    best = 0
    if user.role == "admin" or (user.role == "lead" and lb.team_id and lb.team_id == user.team_id):
        best = 1  # admins and team heads can view, never edit others' logbooks unless it is shared with them
    for s in lb.shares:
        if s.user_id == user.id or (s.team_id and s.team_id == user.team_id):
            best = max(best, LEVEL[s.permission])
    return best


def load(db: Session, user: User, lid: int, need: int = 1) -> Logbook:
    lb = db.get(Logbook, lid)
    if not lb or level(user, lb) < 1:
        raise HTTPException(404, "Logbook not found")
    if level(user, lb) < need:
        raise HTTPException(403, "You do not have permission for this action")
    return lb


def row_out(r):
    return {"id": r.id, "group": r.group_label, "data": r.data or {}}


def summary(lb: Logbook, user: User):
    return {"id": lb.id, "title": lb.title, "source": lb.source, "owner": lb.owner.full_name, "owner_id": lb.owner_id,
            "created_at": lb.created_at.isoformat(), "updated_at": lb.updated_at.isoformat(),
            "permission": NAME[level(user, lb)],
            "files": [{"id": f.id, "kind": f.kind, "filename": f.filename} for f in lb.files],
            "shared": bool(lb.shares)}


def detail(lb: Logbook, user: User):
    return summary(lb, user) | {"tables": [{"id": t.id, "name": t.name, "config": t.config,
                                            "rows": [row_out(r) for r in t.rows]} for t in lb.tables]}


class NewLogbook(BaseModel):
    template_id: int
    title: str = Field(min_length=1, max_length=150)


@router.post("/logbooks")  # always private; the template structure is copied, not linked
def create(body: NewLogbook, user: User = Depends(current_user), db: Session = Depends(get_db)):
    t = db.get(Template, body.template_id)
    if not t or (user.role != "admin" and t.team_id != user.team_id):
        raise HTTPException(404, "Template not found")
    lb = Logbook(owner_id=user.id, team_id=user.team_id, template_id=t.id, title=body.title, source="excel_entry")
    for i, tt in enumerate(t.tables):
        cfg = norm_config(copy.deepcopy(tt.config))
        lt = LogbookTable(name=tt.name, position=i, config=cfg)
        lt.rows = [LogbookRow(position=j, group_label=r["group"], data=r["data"]) for j, r in enumerate(initial_rows(cfg))]
        lb.tables.append(lt)
    db.add(lb); db.commit()
    return detail(lb, user)


@router.get("/logbooks")
def list_logbooks(scope: str = "mine", q: str = "", user: User = Depends(current_user), db: Session = Depends(get_db)):
    query = db.query(Logbook)
    if scope == "all":
        if user.role != "admin":
            raise HTTPException(403, "Admins only")
    elif scope == "team":
        if user.role != "lead":
            raise HTTPException(403, "Team heads only")
        query = query.filter(Logbook.team_id == user.team_id)
    elif scope == "shared":
        cond = [LogbookShare.user_id == user.id]
        if user.team_id:
            cond.append(LogbookShare.team_id == user.team_id)
        ids = [s.logbook_id for s in db.query(LogbookShare).filter(or_(*cond))]
        query = query.filter(Logbook.id.in_(ids), Logbook.owner_id != user.id)
    else:
        query = query.filter(Logbook.owner_id == user.id)
    if q:
        query = query.filter(Logbook.title.ilike(f"%{q}%"))
    return [summary(lb, user) for lb in query.order_by(Logbook.updated_at.desc()).limit(500)]


@router.get("/logbooks/{lid}")
def get_one(lid: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    return detail(load(db, user, lid), user)


class Rename(BaseModel):
    title: str = Field(min_length=1, max_length=150)


@router.patch("/logbooks/{lid}")
def rename(lid: int, body: Rename, user: User = Depends(current_user), db: Session = Depends(get_db)):
    lb = load(db, user, lid, 4); lb.title = body.title; db.commit()
    return summary(lb, user)


@router.delete("/logbooks/{lid}")
def delete(lid: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    from ..models import ScanJob
    lb = load(db, user, lid, 4)
    paths = [f.path for f in lb.files]
    db.query(ScanJob).filter_by(logbook_id=lb.id).update({"logbook_id": None})
    db.delete(lb); db.commit()
    for p in paths:
        if os.path.exists(p):
            os.remove(p)
    return {"detail": "Deleted"}


class RowIn(BaseModel):
    id: int | None = None
    group: str | None = None
    data: dict = {}


class RowsIn(BaseModel):
    rows: list[RowIn]


@router.put("/logbooks/{lid}/tables/{tid}/rows")  # fixed columns can never change here
def save_rows(lid: int, tid: int, body: RowsIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    lb = load(db, user, lid, 2)
    lv = level(user, lb)
    t = next((x for x in lb.tables if x.id == tid), None)
    if not t:
        raise HTTPException(404, "Table not found")
    keys = {c["key"] for c in t.config["columns"]}
    gk = t.config["group_key"]
    existing = {r.id: r for r in t.rows}
    kinds = {c["key"]: c for c in t.config["columns"]}

    def valid(k, v):  # dropdown cells only accept their listed options; checkboxes only "true"
        c = kinds[k]
        return v in c.get("options", []) if c.get("type") == "dropdown" else v == "true" if c.get("type") == "checkbox" else True

    clean = lambda d: {k: str(v) for k, v in (d or {}).items() if k in keys and k != gk and str(v) != ""}  # noqa: E731
    for r in body.rows:
        bad = next((k for k, v in clean(r.data).items() if not valid(k, v)), None)
        if bad:
            raise HTTPException(400, f'Invalid value for column "{kinds[bad]["name"]}"')
    incoming = {r.id for r in body.rows if r.id}
    if not incoming <= set(existing):
        raise HTTPException(400, "Unknown row")
    if lv == 2:  # contributor: add rows only, existing rows stay untouched
        if incoming != set(existing) or any(
                clean(r.data) != clean(existing[r.id].data) or (r.group or None) != (existing[r.id].group_label or None)
                for r in body.rows if r.id):
            raise HTTPException(403, "Contributors can add rows but cannot change or delete existing rows")
    new_rows = []
    for i, r in enumerate(body.rows):
        row = existing.get(r.id) or LogbookRow()
        row.position, row.data = i, clean(r.data)
        row.group_label = (r.group or "") if gk else None
        new_rows.append(row)
    t.rows = new_rows
    lb.updated_at = datetime.utcnow()
    db.commit()
    return [row_out(r) for r in t.rows]


ALIGNS = {"left", "center", "right", "full"}


class TableLayout(BaseModel):
    id: int
    align: str = "left"   # left / center / right: where the table sits inside its row
    width_pct: int = Field(100, ge=15, le=100)   # share of the page width; the row wraps when tables don't fit
    new_row: bool = False   # force this table to start a new row (vertical stacking)


class LayoutIn(BaseModel):
    tables: list[TableLayout]   # in the order the tables should appear


@router.put("/logbooks/{lid}/layout")  # how the tables are arranged on the page: order, alignment, width. Row data is never touched.
def save_layout(lid: int, body: LayoutIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    lb = load(db, user, lid, 3)
    by_id = {t.id: t for t in lb.tables}
    ids = [x.id for x in body.tables]
    if len(ids) != len(set(ids)) or set(ids) != set(by_id):
        raise HTTPException(400, "The layout must list every table of this logbook exactly once")
    if any(x.align not in ALIGNS for x in body.tables):
        raise HTTPException(400, "Alignment must be left, center, right or full")
    for i, x in enumerate(body.tables):
        t = by_id[x.id]
        t.position = i
        t.config = {**t.config, "layout": {"align": x.align, "width_pct": x.width_pct, "new_row": x.new_row}}  # reassign so the JSON change is saved
    db.commit()
    db.refresh(lb)
    return [{"id": t.id, "position": t.position, "layout": t.config.get("layout")} for t in lb.tables]


@router.post("/logbooks/{lid}/export")  # builds Excel + PDF and keeps them under My Documents
def export(lid: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    lb = load(db, user, lid, 3)
    for f in [f for f in lb.files if f.kind in ("pdf", "xlsx")]:
        if os.path.exists(f.path):
            os.remove(f.path)
        lb.files.remove(f)
    base = re.sub(r"[^\w .-]", "_", lb.title)[:80]
    for ext, fn in (("xlsx", build_xlsx), ("pdf", build_pdf)):
        path = store_path(f"logbooks/{lb.id}", ext)
        fn(lb, path)
        lb.files.append(LogbookFile(kind=ext, filename=f"{base}.{ext}", path=path, size=os.path.getsize(path)))
    db.commit()
    return summary(lb, user)


@router.get("/files/{fid}")
def download(fid: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    f = db.get(LogbookFile, fid)
    if not f:
        raise HTTPException(404, "File not found")
    load(db, user, f.logbook_id)
    if not os.path.exists(f.path):
        raise HTTPException(404, "File is missing on the server")
    return FileResponse(f.path, filename=f.filename)


class ShareIn(BaseModel):
    user_id: int | None = None
    team: bool = False
    permission: str


class SharesIn(BaseModel):
    shares: list[ShareIn]


def shares_out(lb):
    return [{"user_id": s.user_id, "team": s.team_id is not None, "permission": s.permission} for s in lb.shares]


@router.get("/logbooks/{lid}/shares")
def get_shares(lid: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    return shares_out(load(db, user, lid, 4))


@router.put("/logbooks/{lid}/shares")  # replaces the list; an empty list stops all sharing
def set_shares(lid: int, body: SharesIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    lb = load(db, user, lid, 4)
    new = []
    for s in body.shares:
        if s.permission not in ("viewer", "contributor", "editor"):
            raise HTTPException(400, "Permission must be viewer, contributor or editor")
        if s.team:
            if not user.team_id:
                raise HTTPException(400, "You are not in a team")
            new.append(LogbookShare(team_id=user.team_id, permission=s.permission, shared_by=user.id))
        else:
            target = s.user_id and db.get(User, s.user_id)
            if not target or not target.is_active or target.id == user.id:
                raise HTTPException(400, "Choose a valid person to share with")
            new.append(LogbookShare(user_id=target.id, permission=s.permission, shared_by=user.id))
    lb.shares = new
    db.commit()
    return shares_out(lb)
