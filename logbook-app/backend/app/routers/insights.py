"""Query and analysis across all logbooks the user may see.

Everything reads from the read-only view `logbook_cells`: one line per (row, column) with the REAL column
name (looked up from each logbook table's config), so manual and scanned logbooks can be queried together.
No existing table or row is changed.
"""
import io
import re
from datetime import date
from decimal import Decimal, InvalidOperation
from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import StreamingResponse
from openpyxl import Workbook
from openpyxl.styles import Font
from pydantic import BaseModel, Field
from sqlalchemy import text
from sqlalchemy.orm import Session
from ..core import current_user, engine, get_db
from ..models import User

router = APIRouter(prefix="/insights", tags=["insights"])

# ---------------------------------------------------------------- database objects (created at startup)
DDL = [
    # text -> number ("42", "41.5", "45 C", "38%"); anything else is NULL, never an error
    r"""CREATE OR REPLACE FUNCTION lb_num(t text) RETURNS numeric LANGUAGE sql IMMUTABLE AS $$
        SELECT CASE WHEN t ~ '^\s*-?[0-9]+(\.[0-9]+)?\s*[\x25°A-Za-z. ]{0,6}$'
               THEN (regexp_match(t, '^\s*(-?[0-9]+(?:\.[0-9]+)?)'))[1]::numeric END $$""",
    # text -> date, day-first for dd/mm/yyyy; invalid dates are NULL, never an error
    r"""CREATE OR REPLACE FUNCTION lb_date(t text) RETURNS date LANGUAGE plpgsql STABLE AS $$
        BEGIN
          IF t ~ '^\s*\d{4}-\d{1,2}-\d{1,2}\s*$' THEN RETURN to_date(btrim(t), 'YYYY-MM-DD');
          ELSIF t ~ '^\s*\d{1,2}[/.-]\d{1,2}[/.-]\d{4}\s*$' THEN
            RETURN to_date(regexp_replace(btrim(t), '[/.]', '-', 'g'), 'DD-MM-YYYY');
          END IF;
          RETURN NULL;
        EXCEPTION WHEN others THEN RETURN NULL;
        END $$""",
    "DROP VIEW IF EXISTS logbook_cells",
    r"""CREATE VIEW logbook_cells AS
        SELECT lb.id AS logbook_id, lb.title AS logbook_title, lb.source, lb.owner_id, lb.team_id, lb.template_id,
               tp.name AS template_name, tm.name AS team_name, lb.created_at::date AS logbook_date,
               t.id AS table_id, t.name AS table_name, r.id AS row_id, r.position AS row_position, r.group_label,
               COALESCE(r.data <> '{}'::jsonb, false) AS row_has_data,
               c.ord::int AS column_position, c.col->>'key' AS column_key, c.col->>'name' AS column_name,
               lower(btrim(regexp_replace(c.col->>'name', '\s+', ' ', 'g'))) AS column_name_norm,
               CASE WHEN c.col->>'key' = t.config->>'group_key' THEN r.group_label
                    ELSE r.data->>(c.col->>'key') END AS value
        FROM logbook_rows r
        JOIN logbook_tables t ON t.id = r.table_id
        JOIN logbooks lb ON lb.id = t.logbook_id
        LEFT JOIN templates tp ON tp.id = lb.template_id
        LEFT JOIN teams tm ON tm.id = lb.team_id
        CROSS JOIN LATERAL jsonb_array_elements(
            CASE WHEN jsonb_typeof(t.config->'columns') = 'array' THEN t.config->'columns' ELSE '[]'::jsonb END
        ) WITH ORDINALITY AS c(col, ord)""",
    # PostgreSQL does not index foreign keys by itself; these make the joins above fast
    "CREATE INDEX IF NOT EXISTS ix_logbook_rows_table ON logbook_rows (table_id)",
    "CREATE INDEX IF NOT EXISTS ix_logbook_tables_logbook ON logbook_tables (logbook_id)",
    "CREATE INDEX IF NOT EXISTS ix_logbooks_owner ON logbooks (owner_id)",
    "CREATE INDEX IF NOT EXISTS ix_logbooks_team ON logbooks (team_id)",
    "CREATE INDEX IF NOT EXISTS ix_logbooks_template ON logbooks (template_id)",
    "CREATE INDEX IF NOT EXISTS ix_logbook_shares_logbook ON logbook_shares (logbook_id)",
    "CREATE INDEX IF NOT EXISTS ix_logbook_shares_user ON logbook_shares (user_id)",
]


def setup():
    if engine.dialect.name != "postgresql":
        return
    with engine.begin() as cx:
        for stmt in DDL:
            cx.exec_driver_sql(stmt)


def need_pg():
    if engine.dialect.name != "postgresql":
        raise HTTPException(501, "Insights need PostgreSQL")


# ---------------------------------------------------------------- request models
OPS = {"eq", "ne", "gt", "gte", "lt", "lte", "contains", "missing", "present", "on_or_after", "on_or_before"}
GROUPS = {"none", "logbook", "table", "template", "team", "day", "month", "date_column"}
norm = lambda s: re.sub(r"\s+", " ", (s or "").strip()).lower()  # noqa: E731


class Cond(BaseModel):
    column: str
    op: str
    value: str | None = None


class Filters(BaseModel):
    logbook_ids: list[int] = []
    template_id: int | None = None
    team_id: int | None = None
    table_name: str | None = None
    source: str | None = None
    date_from: date | None = None
    date_to: date | None = None
    q: str | None = None                      # text found in any cell of the row
    conditions: list[Cond] = []               # all must be true for the same row
    include_empty_rows: bool = False          # untouched template rows are skipped by default


class SearchIn(Filters):
    show_columns: list[str] = []
    limit: int = Field(200, ge=1, le=1000)


class AnalyzeIn(Filters):
    columns: list[str] = []                   # empty = just count matching rows
    group_by: str = "none"
    date_column: str | None = None


# ---------------------------------------------------------------- safe SQL builders (values always bound)
def access_sql(user: User, p: dict) -> str:
    """Same rule as the logbook screens: owner, admin, team head of the team, or shared with the user/team."""
    if user.role == "admin":
        return "TRUE"
    p["uid"], p["tid"] = user.id, user.team_id
    parts = ["v.owner_id = :uid",
             "EXISTS (SELECT 1 FROM logbook_shares s WHERE s.logbook_id = v.logbook_id AND "
             "(s.user_id = :uid OR (s.team_id IS NOT NULL AND s.team_id = :tid)))"]
    if user.role == "team_head" and user.team_id:
        parts.append("v.team_id = :tid")
    return "(" + " OR ".join(parts) + ")"


def like(s: str) -> str:
    return "%" + s.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"


def num(s: str | None) -> Decimal:
    try:
        return Decimal((s or "").strip())
    except InvalidOperation:
        raise HTTPException(400, f'"{s}" is not a number')


def cond_sql(c: Cond, i: int, p: dict) -> str:
    if c.op not in OPS:
        raise HTTPException(400, f"Unknown operator {c.op}")
    p[f"cn{i}"] = norm(c.column)
    base = f"EXISTS (SELECT 1 FROM logbook_cells c WHERE c.row_id = v.row_id AND c.column_name_norm = :cn{i} AND "
    pv = f"pv{i}"
    if c.op in ("missing", "present"):
        return base + ("(c.value IS NULL OR btrim(c.value) = ''))" if c.op == "missing" else "btrim(coalesce(c.value, '')) <> '')")
    if c.value is None or not c.value.strip():
        raise HTTPException(400, f"Give a value for '{c.column}'")
    if c.op in ("gt", "gte", "lt", "lte"):
        p[pv] = num(c.value)
        return base + f"lb_num(c.value) {dict(gt='>', gte='>=', lt='<', lte='<=')[c.op]} :{pv})"
    if c.op in ("on_or_after", "on_or_before"):
        try:
            p[pv] = date.fromisoformat(c.value.strip())
        except ValueError:
            raise HTTPException(400, "Dates must look like 2026-12-31")
        return base + f"lb_date(c.value) {'>=' if c.op == 'on_or_after' else '<='} :{pv})"
    if c.op == "contains":
        p[pv] = like(c.value.strip())
        return base + f"c.value ILIKE :{pv} ESCAPE '\\')"
    p[pv] = c.value.strip().lower()
    try:
        p[pv + "n"] = Decimal(c.value.strip())
        eq = f"(lower(btrim(c.value)) = :{pv} OR lb_num(c.value) = :{pv}n)"
    except InvalidOperation:
        eq = f"lower(btrim(c.value)) = :{pv}"
    return base + (eq if c.op == "eq" else f"btrim(coalesce(c.value, '')) <> '' AND NOT {eq}") + ")"


def where_sql(user: User, f: Filters, p: dict) -> list[str]:
    w = [access_sql(user, p)]
    if f.logbook_ids:
        w.append("v.logbook_id = ANY(:lbs)"); p["lbs"] = f.logbook_ids
    if f.template_id:
        w.append("v.template_id = :tpl"); p["tpl"] = f.template_id
    if f.team_id:
        w.append("v.team_id = :team"); p["team"] = f.team_id
    if f.table_name:
        w.append("lower(v.table_name) = :tname"); p["tname"] = norm(f.table_name)
    if f.source:
        w.append("v.source = :src"); p["src"] = f.source
    if f.date_from:
        w.append("v.logbook_date >= :dfrom"); p["dfrom"] = f.date_from
    if f.date_to:
        w.append("v.logbook_date <= :dto"); p["dto"] = f.date_to
    if not f.include_empty_rows:
        w.append("v.row_has_data")
    if f.q and f.q.strip():
        w.append("EXISTS (SELECT 1 FROM logbook_cells c WHERE c.row_id = v.row_id AND c.value ILIKE :qq ESCAPE '\\')")
        p["qq"] = like(f.q.strip())
    for i, c in enumerate(f.conditions):
        w.append(cond_sql(c, i, p))
    return w


def run(db: Session, sql: str, p: dict):
    return db.execute(text(sql), p).mappings().all()


def fl(x):
    return None if x is None else float(x)


# ---------------------------------------------------------------- endpoints
@router.get("/filters")
def filter_options(user: User = Depends(current_user), db: Session = Depends(get_db)):
    need_pg(); p: dict = {}
    base = f"FROM logbook_cells v WHERE {access_sql(user, p)}"
    lbs = run(db, f"SELECT DISTINCT v.logbook_id AS id, v.logbook_title AS title, v.logbook_date AS date, v.source, v.template_id, v.team_id {base} ORDER BY v.logbook_date DESC, v.logbook_id DESC", p)
    tpl = run(db, f"SELECT DISTINCT v.template_id AS id, v.template_name AS name {base} AND v.template_id IS NOT NULL ORDER BY 2", p)
    teams = run(db, f"SELECT DISTINCT v.team_id AS id, v.team_name AS name {base} AND v.team_id IS NOT NULL ORDER BY 2", p)
    tables = run(db, f"SELECT DISTINCT v.table_name AS name {base} ORDER BY 1", p)
    return {"logbooks": [{**r, "date": str(r["date"])} for r in lbs], "templates": [dict(r) for r in tpl],
            "teams": [dict(r) for r in teams], "tables": [r["name"] for r in tables]}


@router.get("/columns")  # the real column names found across your logbooks, with a guessed data type
def columns(template_id: int | None = None, user: User = Depends(current_user), db: Session = Depends(get_db)):
    need_pg(); p: dict = {}
    w = [access_sql(user, p), "v.row_has_data"]
    if template_id:
        w.append("v.template_id = :tpl"); p["tpl"] = template_id
    rows = run(db, f"""SELECT v.column_name_norm AS key, MIN(v.column_name) AS name,
        COUNT(DISTINCT v.logbook_id) AS logbooks, COUNT(DISTINCT v.table_id) AS tables,
        COUNT(*) FILTER (WHERE btrim(coalesce(v.value, '')) <> '') AS filled,
        COUNT(*) FILTER (WHERE lb_num(v.value) IS NOT NULL) AS numbers,
        COUNT(*) FILTER (WHERE lb_date(v.value) IS NOT NULL) AS dates
        FROM logbook_cells v WHERE {' AND '.join(w)} GROUP BY 1 ORDER BY 2""", p)
    out = []
    for r in rows:
        f = r["filled"]
        kind = "number" if f and r["numbers"] / f >= .8 else "date" if f and r["dates"] / f >= .8 else "text"
        out.append({"key": r["key"], "name": r["name"].strip(), "type": kind, "logbooks": r["logbooks"], "tables": r["tables"], "filled": f})
    return out


def search_data(db, user, b: SearchIn):
    p: dict = {}
    w = where_sql(user, b, p)
    show = ""
    if b.show_columns:
        show = " AND v.column_name_norm = ANY(:show)"; p["show"] = [norm(x) for x in b.show_columns]
    cond = " AND ".join(w)
    total = run(db, f"SELECT COUNT(DISTINCT v.row_id) AS n FROM logbook_cells v WHERE {cond}", p)[0]["n"]
    lbs = run(db, f"""SELECT v.logbook_id AS id, v.logbook_title AS title, COUNT(DISTINCT v.row_id) AS matches
        FROM logbook_cells v WHERE {cond} GROUP BY 1, 2 ORDER BY 3 DESC, 1""", p)
    p["lim"] = b.limit
    rows = run(db, f"""SELECT v.logbook_id, v.logbook_title, v.logbook_date, v.table_name, v.row_position, v.group_label,
        jsonb_agg(jsonb_build_array(v.column_name, v.value) ORDER BY v.column_position) AS cells
        FROM logbook_cells v WHERE {cond}{show}
        GROUP BY v.logbook_id, v.logbook_title, v.logbook_date, v.table_id, v.table_name, v.row_id, v.row_position, v.group_label
        ORDER BY v.logbook_date DESC, v.logbook_id, v.table_id, v.row_position LIMIT :lim""", p)
    return {"total": total, "shown": len(rows), "logbooks": [dict(r) for r in lbs],
            "rows": [{"logbook_id": r["logbook_id"], "logbook": r["logbook_title"], "date": str(r["logbook_date"]),
                      "table": r["table_name"], "row": r["row_position"] + 1, "cells": r["cells"]} for r in rows]}


@router.post("/search")
def search(body: SearchIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    need_pg()
    return search_data(db, user, body)


GROUP_SQL = {  # key expression, label expression
    "none": ("'all'", "'All selected logbooks'"),
    "logbook": ("v.logbook_id::text", "MIN(v.logbook_title)"),
    "table": ("lower(v.table_name)", "MIN(v.table_name)"),
    "template": ("coalesce(v.template_id::text, 'scanned')", "coalesce(MIN(v.template_name), 'Scanned / no template')"),
    "team": ("coalesce(v.team_id::text, 'none')", "coalesce(MIN(v.team_name), 'No team')"),
    "day": ("v.logbook_date::text", "MIN(v.logbook_date::text)"),
    "month": ("to_char(v.logbook_date, 'YYYY-MM')", "MIN(to_char(v.logbook_date, 'YYYY-MM'))"),
    "date_column": ("coalesce(dd.dv::text, 'no date')", "coalesce(MIN(dd.dv::text), 'No date in row')"),
}


def trend(points: list[float]):
    pts = [x for x in points if x is not None]
    if len(pts) < 2:
        return None
    first, last = pts[0], pts[-1]
    n = len(pts); mx = (n - 1) / 2; my = sum(pts) / n
    slope = sum((i - mx) * (y - my) for i, y in enumerate(pts)) / sum((i - mx) ** 2 for i in range(n))
    pct = None if first == 0 else (last - first) / abs(first) * 100
    direction = "flat" if pct is not None and abs(pct) < 5 else "up" if slope > 0 else "down" if slope < 0 else "flat"
    return {"direction": direction, "first": first, "last": last, "change": last - first,
            "change_pct": None if pct is None else round(pct, 1), "slope_per_step": round(slope, 4)}


def analyze_data(db, user, b: AnalyzeIn):
    if b.group_by not in GROUPS:
        raise HTTPException(400, "Unknown group_by")
    if b.group_by == "date_column" and not b.date_column:
        raise HTTPException(400, "Choose the date column to group by")
    p: dict = {}
    w = where_sql(user, b, p)
    join = ""
    if b.group_by == "date_column":
        join = "LEFT JOIN LATERAL (SELECT lb_date(d.value) AS dv FROM logbook_cells d WHERE d.row_id = v.row_id AND d.column_name_norm = :dcol LIMIT 1) dd ON TRUE"
        p["dcol"] = norm(b.date_column)
    gk, gl = GROUP_SQL[b.group_by]
    order = "MIN(v.logbook_date), k" if b.group_by in ("logbook", "day", "month") else "k" if b.group_by == "date_column" else "label"
    if not b.columns:   # "how many entries": count rows
        rows = run(db, f"""SELECT {gk} AS k, {gl} AS label, COUNT(DISTINCT v.row_id) AS n
            FROM logbook_cells v {join} WHERE {' AND '.join(w)} GROUP BY 1 ORDER BY {order}""", p)
        return {"series": [{"column": "Entries (rows)", "type": "count", "groups": [{"key": r["k"], "label": r["label"], "count": r["n"]} for r in rows],
                            "overall": {"count": sum(r["n"] for r in rows)}}], "group_by": b.group_by}
    p["cols"] = [norm(c) for c in b.columns]
    rows = run(db, f"""SELECT v.column_name_norm AS series, {gk} AS k, {gl} AS label, MIN(v.column_name) AS cname,
        COUNT(*) FILTER (WHERE btrim(coalesce(v.value, '')) <> '') AS n,
        COUNT(*) FILTER (WHERE btrim(coalesce(v.value, '')) = '') AS missing,
        COUNT(lb_num(v.value)) AS n_num, SUM(lb_num(v.value)) AS s, AVG(lb_num(v.value)) AS a,
        MIN(lb_num(v.value)) AS mn, MAX(lb_num(v.value)) AS mx,
        MIN(lb_date(v.value)) AS dmin, MAX(lb_date(v.value)) AS dmax,
        COUNT(DISTINCT lower(btrim(v.value))) FILTER (WHERE btrim(coalesce(v.value, '')) <> '') AS distinct_values
        FROM logbook_cells v {join} WHERE {' AND '.join(w)} AND v.column_name_norm = ANY(:cols)
        GROUP BY 1, 2 ORDER BY series, {order}""", p)
    series = {}
    for r in rows:
        s = series.setdefault(r["series"], {"column": r["cname"].strip(), "groups": []})
        s["groups"].append({"key": r["k"], "label": r["label"], "count": r["n"], "missing": r["missing"], "numeric_count": r["n_num"],
                            "sum": fl(r["s"]), "avg": None if r["a"] is None else round(float(r["a"]), 3), "min": fl(r["mn"]), "max": fl(r["mx"]),
                            "date_min": r["dmin"] and str(r["dmin"]), "date_max": r["dmax"] and str(r["dmax"]), "distinct": r["distinct_values"]})
    out = []
    for s in series.values():
        g = s["groups"]; nn = sum(x["numeric_count"] for x in g); cnt = sum(x["count"] for x in g)
        s["type"] = "number" if cnt and nn / cnt >= .8 else "text"
        vals = [x for x in g if x["avg"] is not None]
        s["overall"] = {"count": cnt, "missing": sum(x["missing"] for x in g), "numeric_count": nn,
                        "sum": sum(x["sum"] for x in g if x["sum"] is not None) if nn else None,
                        "avg": round(sum(x["sum"] for x in g if x["sum"] is not None) / nn, 3) if nn else None,
                        "min": min((x["min"] for x in g if x["min"] is not None), default=None),
                        "max": max((x["max"] for x in g if x["max"] is not None), default=None)}
        if b.group_by != "none" and len(vals) > 1:
            s["highest"] = max(vals, key=lambda x: x["avg"])["label"]; s["lowest"] = min(vals, key=lambda x: x["avg"])["label"]
            if b.group_by in ("logbook", "day", "month", "date_column"):
                s["trend"] = trend([x["avg"] for x in g])
        out.append(s)
    return {"series": out, "group_by": b.group_by}


@router.post("/analyze")
def analyze(body: AnalyzeIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    need_pg()
    return analyze_data(db, user, body)


class ExportIn(BaseModel):
    mode: str = "records"          # records | analysis
    search: SearchIn = SearchIn()
    analyze: AnalyzeIn = AnalyzeIn()


@router.post("/export")
def export(body: ExportIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    need_pg()
    wb = Workbook(); ws = wb.active
    bold = Font(bold=True)
    if body.mode == "analysis":
        ws.title = "Analysis"
        ws.append(["Column", "Group", "Entries", "Missing", "Numeric values", "Sum", "Average", "Min", "Max"])
        for s in analyze_data(db, user, body.analyze)["series"]:
            for g in s["groups"]:
                ws.append([s["column"], g["label"], g["count"], g.get("missing"), g.get("numeric_count"), g.get("sum"), g.get("avg"), g.get("min"), g.get("max")])
    else:
        ws.title = "Records"
        body.search.limit = 1000
        data = search_data(db, user, body.search); names: list[str] = []
        for r in data["rows"]:
            for n, _ in r["cells"]:
                if n not in names:
                    names.append(n)
        ws.append(["Logbook", "Logbook date", "Table", "Row"] + names)
        for r in data["rows"]:
            vals = {n: v for n, v in r["cells"]}
            ws.append([r["logbook"], r["date"], r["table"], r["row"]] + [vals.get(n) for n in names])
    for c in ws[1]:
        c.font = bold
    buf = io.BytesIO(); wb.save(buf); buf.seek(0)
    return StreamingResponse(buf, media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                             headers={"Content-Disposition": 'attachment; filename="insights.xlsx"'})
