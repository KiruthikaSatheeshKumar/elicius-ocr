from datetime import datetime
from sqlalchemy import JSON, Boolean, DateTime, ForeignKey, Integer, String, UniqueConstraint
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship
from .core import Base

JB = JSON().with_variant(JSONB(), "postgresql")
now = datetime.utcnow


class Team(Base):
    __tablename__ = "teams"
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String, unique=True)


class User(Base):
    __tablename__ = "users"
    id: Mapped[int] = mapped_column(primary_key=True)
    email: Mapped[str] = mapped_column(String, unique=True)
    username: Mapped[str] = mapped_column(String, unique=True)
    full_name: Mapped[str] = mapped_column(String)
    password_hash: Mapped[str] = mapped_column(String)
    role: Mapped[str] = mapped_column(String, default="member")  # admin | lead | member
    team_id: Mapped[int | None] = mapped_column(ForeignKey("teams.id"), nullable=True)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=now)


class PasswordResetToken(Base):
    __tablename__ = "password_reset_tokens"
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    token_hash: Mapped[str] = mapped_column(String, unique=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime)
    used_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)


class Template(Base):
    __tablename__ = "templates"
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String)
    team_id: Mapped[int] = mapped_column(ForeignKey("teams.id"))
    created_by: Mapped[int] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime, default=now)
    tables = relationship("TemplateTable", cascade="all, delete-orphan", order_by="TemplateTable.position")


class TemplateTable(Base):
    __tablename__ = "template_tables"
    id: Mapped[int] = mapped_column(primary_key=True)
    template_id: Mapped[int] = mapped_column(ForeignKey("templates.id"))
    name: Mapped[str] = mapped_column(String)
    position: Mapped[int] = mapped_column(Integer)
    config: Mapped[dict] = mapped_column(JB)  # columns, widths, formatting, groups, initial rows


class Logbook(Base):
    __tablename__ = "logbooks"
    id: Mapped[int] = mapped_column(primary_key=True)
    owner_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    team_id: Mapped[int | None] = mapped_column(ForeignKey("teams.id"), nullable=True)
    template_id: Mapped[int | None] = mapped_column(ForeignKey("templates.id", ondelete="SET NULL"), nullable=True)
    title: Mapped[str] = mapped_column(String)
    source: Mapped[str] = mapped_column(String)  # excel_entry | scan_camera | scan_pdf | scan_excel
    created_at: Mapped[datetime] = mapped_column(DateTime, default=now)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=now)
    owner = relationship("User")
    tables = relationship("LogbookTable", cascade="all, delete-orphan", order_by="LogbookTable.position")
    files = relationship("LogbookFile", cascade="all, delete-orphan")
    shares = relationship("LogbookShare", cascade="all, delete-orphan")
    plots = relationship("LogbookPlot", cascade="all, delete-orphan", order_by="LogbookPlot.id")


class LogbookTable(Base):
    __tablename__ = "logbook_tables"
    id: Mapped[int] = mapped_column(primary_key=True)
    logbook_id: Mapped[int] = mapped_column(ForeignKey("logbooks.id"))
    name: Mapped[str] = mapped_column(String)
    position: Mapped[int] = mapped_column(Integer)
    config: Mapped[dict] = mapped_column(JB)  # independent copy of the template table config
    rows = relationship("LogbookRow", cascade="all, delete-orphan", order_by="LogbookRow.position")


class LogbookRow(Base):
    __tablename__ = "logbook_rows"
    id: Mapped[int] = mapped_column(primary_key=True)
    table_id: Mapped[int] = mapped_column(ForeignKey("logbook_tables.id"))
    position: Mapped[int] = mapped_column(Integer)
    group_label: Mapped[str | None] = mapped_column(String, nullable=True)
    data: Mapped[dict] = mapped_column(JB, default=dict)


class LogbookShare(Base):
    __tablename__ = "logbook_shares"
    id: Mapped[int] = mapped_column(primary_key=True)
    logbook_id: Mapped[int] = mapped_column(ForeignKey("logbooks.id"))
    user_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    team_id: Mapped[int | None] = mapped_column(ForeignKey("teams.id"), nullable=True)  # whole team
    permission: Mapped[str] = mapped_column(String)  # viewer | contributor | editor
    shared_by: Mapped[int] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime, default=now)


class LogbookFile(Base):
    __tablename__ = "logbook_files"
    id: Mapped[int] = mapped_column(primary_key=True)
    logbook_id: Mapped[int] = mapped_column(ForeignKey("logbooks.id"))
    kind: Mapped[str] = mapped_column(String)  # pdf | xlsx | original
    filename: Mapped[str] = mapped_column(String)
    path: Mapped[str] = mapped_column(String)
    size: Mapped[int | None] = mapped_column(Integer, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=now)


class LogbookPlot(Base):  # a saved chart of one table of this logbook; it stores only the choices, the values are read from the table when drawn
    __tablename__ = "logbook_plots"
    id: Mapped[int] = mapped_column(primary_key=True)
    logbook_id: Mapped[int] = mapped_column(ForeignKey("logbooks.id"))
    table_id: Mapped[int] = mapped_column(Integer)
    x_key: Mapped[str] = mapped_column(String)
    y_key: Mapped[str] = mapped_column(String)
    kind: Mapped[str] = mapped_column(String)  # bar | line | pie | stacked_bar | scatter | area | histogram | heatmap | bubble | box
    settings: Mapped[dict | None] = mapped_column(JB, nullable=True)  # name, y_keys, view, title, labels, legend, grid, colors, height; plots saved earlier have none
    created_by: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=now)


class ScanJob(Base):
    __tablename__ = "scan_jobs"
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    logbook_id: Mapped[int | None] = mapped_column(ForeignKey("logbooks.id", ondelete="SET NULL"), nullable=True)
    input_type: Mapped[str] = mapped_column(String)  # camera | pdf | excel
    status: Mapped[str] = mapped_column(String, default="pending")  # pending | processing | completed | failed
    files: Mapped[list] = mapped_column(JB)  # original file paths
    preview: Mapped[dict | None] = mapped_column(JB, nullable=True)
    error: Mapped[str | None] = mapped_column(String, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=now)
