import hashlib, secrets, smtplib
from datetime import datetime, timedelta
from email.message import EmailMessage
from fastapi import APIRouter, Depends, HTTPException
from fastapi.security import OAuth2PasswordRequestForm
from pydantic import BaseModel, EmailStr, Field, model_validator
from sqlalchemy import func, or_
from sqlalchemy.orm import Session
from ..core import current_user, get_db, hash_password, make_token, settings, verify_password
from ..models import PasswordResetToken, User

router = APIRouter(prefix="/auth", tags=["auth"])


def user_out(u: User):
    return {"id": u.id, "email": u.email, "username": u.username, "full_name": u.full_name,
            "role": u.role, "team_id": u.team_id, "is_active": u.is_active}


class Signup(BaseModel):
    email: EmailStr
    username: str = Field(min_length=3, max_length=40, pattern=r"^[A-Za-z0-9_.-]+$")
    full_name: str = Field(min_length=1, max_length=100)
    password: str = Field(min_length=8)
    confirm_password: str

    @model_validator(mode="after")
    def same(self):
        if self.password != self.confirm_password:
            raise ValueError("Passwords do not match")
        return self


@router.post("/signup")
def signup(body: Signup, db: Session = Depends(get_db)):
    if db.query(User).filter(or_(func.lower(User.email) == body.email.lower(),
                                 func.lower(User.username) == body.username.lower())).first():
        raise HTTPException(400, "Email or username already in use")
    u = User(email=body.email.lower(), username=body.username, full_name=body.full_name,
             password_hash=hash_password(body.password), role="member")
    db.add(u); db.commit()
    return {"access_token": make_token(u.id), "user": user_out(u)}


@router.post("/login")
def login(form: OAuth2PasswordRequestForm = Depends(), db: Session = Depends(get_db)):
    u = db.query(User).filter(func.lower(User.username) == form.username.lower()).first()
    if not u or not u.is_active or not verify_password(form.password, u.password_hash):
        raise HTTPException(401, "Wrong username or password")
    return {"access_token": make_token(u.id), "user": user_out(u)}


@router.get("/me")
def me(user: User = Depends(current_user)):
    return user_out(user)


def send_reset(email: str, link: str):
    if not settings.SMTP_HOST:
        print(f"[PASSWORD RESET] {email}: {link}")  # no SMTP configured: link goes to the server log
        return
    msg = EmailMessage()
    msg["Subject"], msg["From"], msg["To"] = "Reset your Logbook password", settings.SMTP_FROM or settings.SMTP_USER, email
    msg.set_content(f"Open this link within 30 minutes to set a new password:\n{link}\n\nIgnore this email if you did not ask for it.")
    with smtplib.SMTP(settings.SMTP_HOST, settings.SMTP_PORT) as s:
        s.starttls(); s.login(settings.SMTP_USER, settings.SMTP_PASSWORD); s.send_message(msg)


class Forgot(BaseModel):
    email: EmailStr


@router.post("/forgot-password")
def forgot(body: Forgot, db: Session = Depends(get_db)):
    u = db.query(User).filter(func.lower(User.email) == body.email.lower(), User.is_active == True).first()  # noqa: E712
    if u:
        token = secrets.token_urlsafe(32)
        db.add(PasswordResetToken(user_id=u.id, token_hash=hashlib.sha256(token.encode()).hexdigest(),
                                  expires_at=datetime.utcnow() + timedelta(minutes=30)))
        db.commit()
        try:
            send_reset(u.email, f"{settings.FRONTEND_URL}/reset?token={token}")
        except Exception as e:
            print("Reset email failed:", e)
    return {"detail": "If that email is registered, a reset link has been sent."}


class Reset(BaseModel):
    token: str
    new_password: str = Field(min_length=8)


@router.post("/reset-password")
def reset(body: Reset, db: Session = Depends(get_db)):
    t = db.query(PasswordResetToken).filter_by(token_hash=hashlib.sha256(body.token.encode()).hexdigest(), used_at=None).first()
    if not t or t.expires_at < datetime.utcnow():
        raise HTTPException(400, "This reset link is invalid or has expired")
    db.get(User, t.user_id).password_hash = hash_password(body.new_password)
    t.used_at = datetime.utcnow(); db.commit()
    return {"detail": "Password updated"}


class Change(BaseModel):
    old_password: str
    new_password: str = Field(min_length=8)


@router.post("/change-password")
def change(body: Change, user: User = Depends(current_user), db: Session = Depends(get_db)):
    if not verify_password(body.old_password, user.password_hash):
        raise HTTPException(400, "Current password is wrong")
    user.password_hash = hash_password(body.new_password); db.commit()
    return {"detail": "Password updated"}
