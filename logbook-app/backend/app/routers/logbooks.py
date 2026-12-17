import copy, os, re, uuid
from datetime import datetime
from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from sqlalchemy import or_
from sqlalchemy.orm import Session
from ..core import current_user, get_db, store_path
from ..models import Logbook, LogbookFile, LogbookPlot, LogbookRow, LogbookShare, LogbookTable, Template, User
from ..services import COLUMN_TYPES, build_pdf, plot_pos, norm_free, build_xlsx, free_inputs, initial_rows, merged_cells, norm_config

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
    if t.config.get("kind") == "free":
        return save_free(db, lb, t, body, lv)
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


def find_table(lb, tid):
    t = next((x for x in lb.tables if x.id == tid), None)
    if not t:
        raise HTTPException(404, "Table not found")
    return t


def grid_table(lb, tid):
    t = find_table(lb, tid)
    if t.config.get("kind") == "free":
        raise HTTPException(400, "This is a free-cell sheet: add rows and columns to it from the sheet buttons")
    return t


@router.get("/logbooks/{lid}/tables/{tid}/available-columns")  # every column of this table's original in the template the logbook was created from (it may be added again, even if present)
def available_columns(lid: int, tid: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    lb = load(db, user, lid, 3)
    t = find_table(lb, tid)
    out = []

    def sheet_columns(cfg):  # a free sheet's columns: the header text above each fill-in column, typed by its fill-in cells
        reg = cfg.get("free") or {}
        cells, hidden = reg.get("cells") or {}, merged_cells({"merges": reg.get("merges") or []})[0]
        found = {}
        for k, cell in cells.items():
            r, c = (int(x) for x in k.split(","))
            if cell.get("input") and (r, c) not in hidden:
                found.setdefault(c, []).append((r, cell))
        cols = []
        for c in sorted(found):
            r0, first = min(found[c], key=lambda x: x[0])
            head = next((cells[f"{r},{c}"]["t"] for r in range(r0, -1, -1) if cells.get(f"{r},{c}", {}).get("t")), "")
            cols.append({"name": head, "type": first.get("input"), "options": first.get("options") or [],
                         "width": (reg.get("widths") or {}).get(str(c)) or 160})
        return cols

    def cols_of(cfg):
        return sheet_columns(cfg) if cfg.get("kind") == "free" else cfg.get("columns") or []

    def take(cols, source):
        for c in cols:
            name = str(c.get("name", "")).strip()
            if name:
                typ = c.get("type") if c.get("type") in COLUMN_TYPES else "text"
                opts = c.get("options") or []
                out.append({"name": name, "type": "text" if typ == "dropdown" and not opts else typ, "options": opts,
                            "width": c.get("width") or 160, "source": source})
    tpl = db.get(Template, lb.template_id) if lb.template_id else None   # only this table's own table in the template the logbook was created from
    if tpl:
        mine = next((x for x in tpl.tables if x.position == t.position and x.name == t.name), None) or next((x for x in tpl.tables if x.position == t.position), None)
        if mine:
            take(cols_of(mine.config), f"template table {mine.name}")
    return out


class ColumnIn(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    type: str = "text"
    options: list[str] = []
    width: int = Field(160, ge=60, le=800)
    duplicate: bool = False   # "add existing column": the same name may be added again


@router.post("/logbooks/{lid}/tables/{tid}/columns")  # appends a column; existing rows simply have no value in it yet
def add_column(lid: int, tid: int, body: ColumnIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    lb = load(db, user, lid, 3)
    t = grid_table(lb, tid)
    name = body.name.strip()
    if not name:
        raise HTTPException(400, "Give the column a name")
    if body.type not in COLUMN_TYPES:
        raise HTTPException(400, "Column type must be text, dropdown or checkbox")
    if not body.duplicate and name.lower() in {c["name"].strip().lower() for c in t.config["columns"]}:
        raise HTTPException(400, f'This table already has a column called "{name}"')
    col = {"key": uuid.uuid4().hex[:8], "name": name, "width": body.width, "type": body.type}
    if body.type == "dropdown":
        col["options"] = list(dict.fromkeys(o.strip() for o in body.options if o.strip()))
        if not col["options"]:
            raise HTTPException(400, "A dropdown column needs at least one option")
    t.config = norm_config({**t.config, "columns": [*t.config["columns"], col]})  # reassign so the JSON change is saved
    lb.updated_at = datetime.utcnow()
    db.commit()
    return {"config": t.config}


class SheetIn(BaseModel):
    free: dict


@router.put("/logbooks/{lid}/tables/{tid}/sheet")  # grow a free-cell sheet: new rows/columns are appended, nothing that exists can move or change
def grow_sheet(lid: int, tid: int, body: SheetIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    lb = load(db, user, lid, 2)
    lv = level(user, lb)
    t = find_table(lb, tid)
    if t.config.get("kind") != "free":
        raise HTTPException(400, "This table is not a free-cell sheet")
    old, new = t.config["free"], norm_free(body.free)
    if new["rows"] < old["rows"] or new["cols"] < old["cols"]:
        raise HTTPException(400, "Rows and columns can be added here, not removed")
    if lv == 2 and new["cols"] != old["cols"]:
        raise HTTPException(403, "Contributors can add rows but not columns")
    inside = lambda k: int(k.split(",")[0]) < old["rows"] and int(k.split(",")[1]) < old["cols"]  # noqa: E731
    if (any(new["cells"].get(k) != v for k, v in old["cells"].items()) or any(k not in old["cells"] for k in new["cells"] if inside(k))
            or any(m not in new["merges"] for m in old["merges"]) or any(m not in old["merges"] and m[0] < old["rows"] and m[1] < old["cols"] for m in new["merges"])
            or any(new["heights"].get(k) != v for k, v in old["heights"].items()) or any(new["widths"].get(k) != v for k, v in old["widths"].items())):
        raise HTTPException(400, "Existing cells cannot be changed here; only new rows and columns can be added")
    t.config = norm_config({**t.config, "free": new})  # reassign so the JSON change is saved
    lb.updated_at = datetime.utcnow()
    db.commit()
    return {"config": t.config}


def save_free(db, lb, t, body, lv):
    """A free-cell sheet keeps all its fill-in values in one row, keyed "r,c". Only fill-in cells accept values, and only valid ones."""
    spec = free_inputs(t.config)
    data = {k: str(v) for k, v in ((body.rows[0].data if body.rows else {}) or {}).items() if str(v) != ""}
    for k, v in data.items():
        c = spec.get(k)
        if not c:
            raise HTTPException(400, f"Cell {k} is not a fill-in cell")
        if (c["input"] == "dropdown" and v not in c.get("options", [])) or (c["input"] == "checkbox" and v != "true") or len(v) > 2000:
            raise HTTPException(400, f"Invalid value for cell {k}")
    row = t.rows[0] if t.rows else LogbookRow(position=0)
    if lv == 2 and any(data.get(k) != v for k, v in (row.data or {}).items() if k in spec):
        raise HTTPException(403, "Contributors can fill empty cells but cannot change or clear existing entries")
    row.position, row.data, row.group_label = 0, data, None
    t.rows = [row]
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


class ExportIn(BaseModel):
    plot_images: dict[int, str] = Field(default_factory=dict, max_length=60)   # plot id -> PNG data URL drawn by the browser's Plotly (PDF only)


@router.post("/logbooks/{lid}/export")  # builds Excel + PDF and keeps them under My Documents
def export(lid: int, body: ExportIn | None = None, user: User = Depends(current_user), db: Session = Depends(get_db)):
    lb = load(db, user, lid, 3)
    images = {k: v for k, v in (body.plot_images if body else {}).items() if any(p.id == k for p in lb.plots)}
    for f in [f for f in lb.files if f.kind in ("pdf", "xlsx")]:
        if os.path.exists(f.path):
            os.remove(f.path)
        lb.files.remove(f)
    base = re.sub(r"[^\w .-]", "_", lb.title)[:80]
    for ext, fn in (("xlsx", lambda l, p: build_xlsx(l, p, images)), ("pdf", lambda l, p: build_pdf(l, p, images))):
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


PLOT_KINDS = ("bar", "line", "pie", "stacked_bar", "scatter", "area", "histogram", "heatmap", "bubble", "box")
HEX = re.compile(r"#[0-9A-Fa-f]{6}")


class PlotIn(BaseModel):
    table_id: int
    x_key: str = Field("", max_length=64)   # empty only for a histogram, which needs no X field
    y_key: str = Field(min_length=1, max_length=64)   # the first Y field; all of them are in settings.y_keys
    kind: str
    settings: dict | None = None


def plot_settings(body: PlotIn, keys: set) -> dict:
    """Only known settings are kept, each checked; the fields must belong to the table and X can never be one of the Y fields."""
    s = body.settings or {}
    ys = [k for k in dict.fromkeys(s.get("y_keys") or [body.y_key]) if isinstance(k, str)][:8]
    if body.y_key not in ys:
        ys.insert(0, body.y_key)
    if body.x_key in ys or not set(ys) <= keys or (body.x_key and body.x_key not in keys) or (not body.x_key and body.kind != "histogram"):
        raise HTTPException(400, "Choose different columns of the selected table for the X and Y axes")
    text = lambda k, n: str(s.get(k) or "")[:n]  # noqa: E731
    out = {"y_keys": ys, "name": text("name", 100), "title": text("title", 200), "x_label": text("x_label", 100), "y_label": text("y_label", 100),
           "legend": bool(s.get("legend", True)), "grid": bool(s.get("grid", True)), "view": "3d" if s.get("view") == "3d" else "2d"}
    try:
        out["height"] = max(200, min(900, int(s.get("height") or 340)))
    except (TypeError, ValueError):
        out["height"] = 340
    pos = plot_pos(s.get("pos"))
    if pos:
        out["pos"] = pos   # where the chart sits on the Plots board (units of 1/1000 of the board width); the exports reproduce it
    out["colors"] = [c for c in (s.get("colors") or [])[:8] if isinstance(c, str) and HEX.fullmatch(c)]
    return out


def plot_out(p):
    return {"id": p.id, "table_id": p.table_id, "x_key": p.x_key, "y_key": p.y_key, "kind": p.kind, "settings": p.settings}


def plot_keys(t):
    return {"c%d" % c for c in range(t.config["free"]["cols"])} if t.config.get("kind") == "free" else {c["key"] for c in t.config["columns"]}


@router.get("/logbooks/{lid}/plots")  # saved charts of this logbook only
def list_plots(lid: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    return [plot_out(p) for p in load(db, user, lid).plots]


@router.post("/logbooks/{lid}/plots")
def add_plot(lid: int, body: PlotIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    lb = load(db, user, lid, 2)
    t = find_table(lb, body.table_id)
    if body.kind not in PLOT_KINDS:
        raise HTTPException(400, "Unknown chart type")
    p = LogbookPlot(logbook_id=lb.id, table_id=t.id, x_key=body.x_key, y_key=body.y_key, kind=body.kind, settings=plot_settings(body, plot_keys(t)), created_by=user.id)
    db.add(p); db.commit()
    return plot_out(p)


@router.put("/logbooks/{lid}/plots/{pid}")  # edit one saved chart; the others are untouched
def update_plot(lid: int, pid: int, body: PlotIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    lb = load(db, user, lid, 2)
    p = next((x for x in lb.plots if x.id == pid), None)
    if not p:
        raise HTTPException(404, "Plot not found")
    t = find_table(lb, body.table_id)
    if body.kind not in PLOT_KINDS:
        raise HTTPException(400, "Unknown chart type")
    p.table_id, p.x_key, p.y_key, p.kind, p.settings = t.id, body.x_key, body.y_key, body.kind, plot_settings(body, plot_keys(t))
    db.commit()
    return plot_out(p)


@router.delete("/logbooks/{lid}/plots/{pid}")
def delete_plot(lid: int, pid: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    lb = load(db, user, lid, 2)
    p = next((x for x in lb.plots if x.id == pid), None)
    if not p:
        raise HTTPException(404, "Plot not found")
    db.delete(p); db.commit()
    return {"detail": "Deleted"}
