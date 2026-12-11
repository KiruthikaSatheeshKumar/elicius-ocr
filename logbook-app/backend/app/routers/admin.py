from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy.orm import Session
from ..core import current_user, get_db, hash_password, require_roles
from ..models import Team, User
from .auth import user_out

router = APIRouter(tags=["admin"])
ROLES = {"admin", "team_head", "member"}


@router.get("/users")
def list_users(db: Session = Depends(get_db), _=Depends(require_roles("admin"))):
    return [user_out(u) for u in db.query(User).order_by(User.id)]


class NewUser(BaseModel):
    email: EmailStr
    username: str = Field(min_length=3, pattern=r"^[A-Za-z0-9_.-]+$")
    full_name: str
    password: str = Field(min_length=8)
    role: str = "member"
    team_id: int | None = None


@router.post("/users")
def create_user(body: NewUser, db: Session = Depends(get_db), _=Depends(require_roles("admin"))):
    if body.role not in ROLES:
        raise HTTPException(400, "Unknown role")
    if db.query(User).filter((User.email == body.email.lower()) | (User.username == body.username)).first():
        raise HTTPException(400, "Email or username already in use")
    u = User(email=body.email.lower(), username=body.username, full_name=body.full_name,
             password_hash=hash_password(body.password), role=body.role, team_id=body.team_id)
    db.add(u); db.commit()
    return user_out(u)


class UserPatch(BaseModel):
    full_name: str | None = None
    email: EmailStr | None = None
    role: str | None = None
    team_id: int | None = None
    is_active: bool | None = None


@router.patch("/users/{uid}")
def patch_user(uid: int, body: UserPatch, db: Session = Depends(get_db), admin: User = Depends(require_roles("admin"))):
    u = db.get(User, uid)
    if not u:
        raise HTTPException(404, "User not found")
    data = body.model_dump(exclude_unset=True)
    if "role" in data and data["role"] not in ROLES:
        raise HTTPException(400, "Unknown role")
    if u.id == admin.id and (data.get("is_active") is False or data.get("role", "admin") != "admin"):
        raise HTTPException(400, "You cannot deactivate or demote your own account")
    if "team_id" in data and data["team_id"] and not db.get(Team, data["team_id"]):
        raise HTTPException(400, "Team not found")
    for k, v in data.items():
        setattr(u, k, v)
    db.commit()
    return user_out(u)


@router.get("/teams")
def list_teams(db: Session = Depends(get_db), _=Depends(current_user)):
    return [{"id": t.id, "name": t.name} for t in db.query(Team).order_by(Team.name)]


class TeamIn(BaseModel):
    name: str = Field(min_length=1)


@router.post("/teams")
def create_team(body: TeamIn, db: Session = Depends(get_db), _=Depends(require_roles("admin"))):
    if db.query(Team).filter_by(name=body.name).first():
        raise HTTPException(400, "Team name already exists")
    t = Team(name=body.name); db.add(t); db.commit()
    return {"id": t.id, "name": t.name}


@router.get("/directory")  # people a logbook can be shared with
def directory(db: Session = Depends(get_db), user: User = Depends(current_user)):
    return [{"id": u.id, "full_name": u.full_name, "role": u.role, "team_id": u.team_id}
            for u in db.query(User).filter(User.is_active == True, User.id != user.id)  # noqa: E712
            .order_by(User.full_name)]
