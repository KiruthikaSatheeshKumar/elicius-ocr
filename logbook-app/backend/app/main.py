from contextlib import asynccontextmanager
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from .core import Base, SessionLocal, engine, hash_password, settings
from .models import User
from .routers import admin, auth, insights, logbooks, scan, templates


def add_plot_settings():
    """logbook_plots was created before charts had settings: add the one new column if it is missing (nothing is changed or deleted)."""
    from sqlalchemy import inspect, text
    if "settings" not in {c["name"] for c in inspect(engine).get_columns("logbook_plots")}:
        with engine.begin() as con:
            con.execute(text("ALTER TABLE logbook_plots ADD COLUMN settings " + ("JSONB" if engine.dialect.name == "postgresql" else "JSON")))


@asynccontextmanager
async def lifespan(app):
    Base.metadata.create_all(bind=engine)
    add_plot_settings()
    insights.setup()  # read-only view, helper functions and indexes; no data is touched
    db = SessionLocal()
    if not db.query(User).filter_by(role="admin").first():
        db.add(User(email=settings.ADMIN_EMAIL.lower(), username="admin", full_name="Administrator",
                    password_hash=hash_password(settings.ADMIN_PASSWORD), role="admin"))
        db.commit()
    db.close()
    yield


app = FastAPI(title="Logbook API", lifespan=lifespan)
app.add_middleware(CORSMiddleware, allow_origins=[settings.FRONTEND_URL], allow_methods=["*"], allow_headers=["*"])
for r in (auth, admin, templates, logbooks, scan, insights):
    app.include_router(r.router, prefix="/api")
