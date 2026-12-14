from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session
from ..core import current_user, get_db, require_roles
from ..models import Template, TemplateTable, User
from ..services import norm_config

router = APIRouter(prefix="/templates", tags=["templates"])


class TableIn(BaseModel):
    name: str = Field(min_length=1)
    config: dict


class TemplateIn(BaseModel):
    name: str = Field(min_length=1)
    tables: list[TableIn] = Field(min_length=1)


def out(t: Template):
    return {"id": t.id, "name": t.name, "tables": [{"id": x.id, "name": x.name, "config": x.config} for x in t.tables]}


def fill(t: Template, body: TemplateIn):
    t.name = body.name
    t.tables = []
    for i, x in enumerate(body.tables):
        cfg = norm_config(x.config)
        if cfg["kind"] == "grid" and not cfg["columns"]:
            raise HTTPException(400, f'Table "{x.name}" needs at least one column')
        t.tables.append(TemplateTable(name=x.name, position=i, config=cfg))


def visible(db, user):
    q = db.query(Template)
    return q if user.role == "admin" else q.filter(Template.team_id == user.team_id)


@router.get("")
def list_templates(user: User = Depends(current_user), db: Session = Depends(get_db)):
    return [out(t) for t in visible(db, user).order_by(Template.name)]


@router.post("")
def create(body: TemplateIn, user: User = Depends(require_roles("lead", "member")), db: Session = Depends(get_db)):
    if not user.team_id:
        raise HTTPException(400, "You are not assigned to a team yet")
    t = Template(team_id=user.team_id, created_by=user.id)
    fill(t, body); db.add(t); db.commit()
    return out(t)


def own(db, user, tid):
    t = db.get(Template, tid)
    if not t or t.team_id != user.team_id:
        raise HTTPException(404, "Template not found")
    return t


@router.put("/{tid}")  # changes apply to new logbooks only; existing logbooks keep their own copy
def update(tid: int, body: TemplateIn, user: User = Depends(require_roles("lead", "member")), db: Session = Depends(get_db)):
    t = own(db, user, tid); fill(t, body); db.commit()
    return out(t)


@router.delete("/{tid}")
def delete(tid: int, user: User = Depends(require_roles("lead", "member")), db: Session = Depends(get_db)):
    db.delete(own(db, user, tid)); db.commit()
    return {"detail": "Deleted"}
