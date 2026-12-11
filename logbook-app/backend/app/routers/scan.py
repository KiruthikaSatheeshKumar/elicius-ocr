import os
from fastapi import APIRouter, BackgroundTasks, Depends, File, Form, HTTPException, UploadFile
from pydantic import BaseModel
from sqlalchemy.orm import Session
from ..core import SessionLocal, current_user, get_db, store_path
from ..models import Logbook, LogbookFile, LogbookRow, LogbookTable, ScanJob, User
from ..services import norm_config, scan_files
from .logbooks import detail

router = APIRouter(prefix="/scan", tags=["scan"])
ALLOWED = {"camera": {"jpg", "jpeg", "png", "webp"}, "pdf": {"pdf"}, "excel": {"xlsx", "xlsm"}}
MAX_BYTES = 25 * 1024 * 1024


def job_out(j: ScanJob, with_preview=False):
    o = {"id": j.id, "input_type": j.input_type, "status": j.status, "error": j.error,
         "logbook_id": j.logbook_id, "created_at": j.created_at.isoformat(), "pages": len(j.files)}
    return o | {"preview": j.preview} if with_preview else o


def run_job(job_id: int):
    db = SessionLocal()
    try:
        job = db.get(ScanJob, job_id)
        job.status, job.error = "processing", None
        db.commit()
        try:
            tables = scan_files(job.files, job.input_type)
            if not tables:
                raise ValueError("No table or text could be read from this file")
            job.preview, job.status = {"tables": tables}, "completed"
        except Exception as e:
            job.status, job.error = "failed", str(e)[:300]
        db.commit()
    finally:
        db.close()


def mine(db, user, jid) -> ScanJob:
    j = db.get(ScanJob, jid)
    if not j or j.user_id != user.id:
        raise HTTPException(404, "Scan not found")
    return j


@router.post("")
async def upload(bg: BackgroundTasks, input_type: str = Form(...), files: list[UploadFile] = File(...),
                 user: User = Depends(current_user), db: Session = Depends(get_db)):
    if input_type not in ALLOWED:
        raise HTTPException(400, "input_type must be camera, pdf or excel")
    if input_type != "camera" and len(files) != 1:
        raise HTTPException(400, "Upload one file")
    paths = []
    for f in files:
        ext = (f.filename or "").rsplit(".", 1)[-1].lower()
        data = await f.read()
        if ext not in ALLOWED[input_type] or len(data) > MAX_BYTES:
            raise HTTPException(400, f"Allowed: {', '.join(sorted(ALLOWED[input_type]))}, up to 25 MB each")
        p = store_path(f"scans/{user.id}", ext)
        with open(p, "wb") as out:
            out.write(data)
        paths.append(p)
    job = ScanJob(user_id=user.id, input_type=input_type, files=paths)
    db.add(job); db.commit()
    bg.add_task(run_job, job.id)
    return job_out(job)


@router.get("")
def list_jobs(user: User = Depends(current_user), db: Session = Depends(get_db)):
    return [job_out(j) for j in db.query(ScanJob).filter_by(user_id=user.id).order_by(ScanJob.id.desc()).limit(50)]


@router.get("/{jid}")
def get_job(jid: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    return job_out(mine(db, user, jid), with_preview=True)


@router.post("/{jid}/retry")
def retry(jid: int, bg: BackgroundTasks, user: User = Depends(current_user), db: Session = Depends(get_db)):
    j = mine(db, user, jid)
    if j.status != "failed":
        raise HTTPException(400, "Only failed scans can be retried")
    j.status = "pending"; db.commit()
    bg.add_task(run_job, j.id)
    return job_out(j)


class ScanRow(BaseModel):
    group: str | None = None
    cells: list[str]


class ScanTable(BaseModel):
    name: str
    columns: list[str]
    group_col: int | None = None
    rows: list[ScanRow]


class Verified(BaseModel):
    title: str
    tables: list[ScanTable]


@router.post("/{jid}/verify")  # the user has checked the preview: save it as a normal logbook
def verify(jid: int, body: Verified, user: User = Depends(current_user), db: Session = Depends(get_db)):
    j = mine(db, user, jid)
    if j.status != "completed" or j.logbook_id:
        raise HTTPException(400, "This scan is not waiting for verification")
    if not body.tables or not body.title.strip():
        raise HTTPException(400, "A title and at least one table are required")
    source = {"camera": "scan_camera", "pdf": "scan_pdf", "excel": "scan_excel"}[j.input_type]
    lb = Logbook(owner_id=user.id, team_id=user.team_id, title=body.title.strip(), source=source)
    for i, t in enumerate(body.tables):
        keys = [f"c{n}" for n in range(len(t.columns))]
        gcol = t.group_col if t.group_col is not None and 0 <= t.group_col < len(keys) else None
        cfg = norm_config({"columns": [{"key": k, "name": n, "width": 160} for k, n in zip(keys, t.columns)],
                           "group_key": keys[gcol] if gcol is not None else None})
        lt = LogbookTable(name=t.name or f"Table {i + 1}", position=i, config=cfg)
        for r, row in enumerate(t.rows):
            cells = (row.cells + [""] * len(keys))[:len(keys)]
            lt.rows.append(LogbookRow(position=r, group_label=(row.group or "") if gcol is not None else None,
                                      data={k: v for n, (k, v) in enumerate(zip(keys, cells)) if v and n != gcol}))
        lb.tables.append(lt)
    for p in j.files:
        lb.files.append(LogbookFile(kind="original", filename=os.path.basename(p), path=p, size=os.path.getsize(p)))
    db.add(lb); db.flush()
    j.logbook_id = lb.id
    db.commit()
    return detail(lb, user)
