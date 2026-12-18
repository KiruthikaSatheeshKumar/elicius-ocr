"""Query and analysis across all logbooks the user may see.

Everything reads from the read-only view `logbook_cells`: one line per (row, column) with the REAL column
name (looked up from each logbook table's config; for a free-form sheet the header above the fill-in cells), so grid and free-form
tables, manual and scanned logbooks can be queried together.
No existing table or row is changed.
"""
import re
from datetime import date
from decimal import Decimal, InvalidOperation
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import text
from sqlalchemy.orm import Session
from ..core import current_user, engine, get_db
from ..models import User
from ..nlq import MAX_VALUES, interpret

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
    # Two kinds of tables feed the view. Grid tables: one line per (row, column) of the table's columns.
    # Free-form sheets: one line per fill-in cell. Its column is the sheet column c (key 'c<c>'), named by the header text found
    # going up from the first fill-in cell of that column (the same rule as the Plots feature, see columnsOf in chartModel.js);
    # its row is the sheet row, given the row_id  logbook_rows.id * 100000 + sheet row  so that every sheet row is a row of its own.
    r"""CREATE VIEW logbook_cells AS
        WITH fill AS (
            SELECT t.id AS table_id, e.key AS k, split_part(e.key, ',', 1)::int AS rr, split_part(e.key, ',', 2)::int AS cc, t.config->'free'->'cells' AS cells
            FROM logbook_tables t
            CROSS JOIN LATERAL jsonb_each(CASE WHEN t.config->>'kind' = 'free' AND jsonb_typeof(t.config->'free'->'cells') = 'object'
                                               THEN t.config->'free'->'cells' ELSE '{}'::jsonb END) e
            WHERE coalesce(e.value->>'input', '') NOT IN ('', 'false') AND e.key ~ '^[0-9]+,[0-9]+$'
        ), fcol AS (
            SELECT f.table_id, f.cc, MIN(f.rr) AS r0, (array_agg(f.cells))[1] AS cells FROM fill f GROUP BY f.table_id, f.cc
        ), fname AS (
            SELECT c.table_id, c.cc,
                   coalesce((SELECT c.cells->(g::text || ',' || c.cc::text)->>'t' FROM generate_series(c.r0, 0, -1) g
                             WHERE coalesce(c.cells->(g::text || ',' || c.cc::text)->>'t', '') <> '' ORDER BY g DESC LIMIT 1),
                            'Column ' || (c.cc + 1)::text) AS name
            FROM fcol c
        )
        SELECT lb.id AS logbook_id, lb.title AS logbook_title, lb.source, lb.owner_id, lb.team_id, lb.template_id,
               tp.name AS template_name, tm.name AS team_name, lb.created_at::date AS logbook_date,
               t.id AS table_id, t.name AS table_name, r.id::bigint AS row_id, r.position AS row_position, r.group_label,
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
        ) WITH ORDINALITY AS c(col, ord)
        UNION ALL
        SELECT lb.id, lb.title, lb.source, lb.owner_id, lb.team_id, lb.template_id,
               tp.name, tm.name, lb.created_at::date,
               t.id, t.name, r.id::bigint * 100000 + f.rr, f.rr, NULL::text,
               EXISTS (SELECT 1 FROM fill f2 WHERE f2.table_id = f.table_id AND f2.rr = f.rr AND btrim(coalesce(r.data->>f2.k, '')) <> ''),
               f.cc + 1, 'c' || f.cc::text, n.name,
               lower(btrim(regexp_replace(n.name, '\s+', ' ', 'g'))),
               r.data->>f.k
        FROM fill f
        JOIN fname n ON n.table_id = f.table_id AND n.cc = f.cc
        JOIN logbook_tables t ON t.id = f.table_id
        JOIN logbooks lb ON lb.id = t.logbook_id
        JOIN logbook_rows r ON r.table_id = t.id
        LEFT JOIN templates tp ON tp.id = lb.template_id
        LEFT JOIN teams tm ON tm.id = lb.team_id""",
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
GROUPS = {"none", "logbook", "table", "template", "team", "day", "month", "date_column", "date_month", "column"}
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
    sort_column: str | None = None            # order rows by this column's value (numbers numerically)
    sort_desc: bool = False


class AnalyzeIn(Filters):
    columns: list[str] = []                   # empty = just count matching rows
    group_by: str = "none"
    date_column: str | None = None
    group_column: str | None = None           # group_by "column": one group per distinct value of this column


# ---------------------------------------------------------------- safe SQL builders (values always bound)
def access_sql(user: User, p: dict) -> str:
    """Same rule as the logbook screens: owner, admin, team head of the team, or shared with the user/team."""
    if user.role == "admin":
        return "TRUE"
    p["uid"], p["tid"] = user.id, user.team_id
    parts = ["v.owner_id = :uid",
             "EXISTS (SELECT 1 FROM logbook_shares s WHERE s.logbook_id = v.logbook_id AND "
             "(s.user_id = :uid OR (s.team_id IS NOT NULL AND s.team_id = :tid)))"]
    if user.role == "lead" and user.team_id:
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
# Every logbook, whether or not it has data yet (alias v has the columns access_sql needs)
LOGBOOKS = """FROM (SELECT l.id AS logbook_id, l.title AS logbook_title, l.created_at::date AS logbook_date, l.source, l.owner_id, l.team_id,
                      l.template_id, tp.name AS template_name FROM logbooks l LEFT JOIN templates tp ON tp.id = l.template_id) v"""


@router.get("/filters")
def filter_options(user: User = Depends(current_user), db: Session = Depends(get_db)):
    need_pg(); p: dict = {}
    base = f"FROM logbook_cells v WHERE {access_sql(user, p)}"
    mine = f"{LOGBOOKS} WHERE {access_sql(user, p)}"
    lbs = run(db, f"SELECT v.logbook_id AS id, v.logbook_title AS title, v.logbook_date AS date, v.source, v.template_id, v.team_id {mine} ORDER BY v.logbook_date DESC, v.logbook_id DESC", p)
    tpl = run(db, f"SELECT DISTINCT v.template_id AS id, v.template_name AS name {mine} AND v.template_id IS NOT NULL ORDER BY 2", p)
    teams = run(db, f"SELECT DISTINCT v.team_id AS id, v.team_name AS name {base} AND v.team_id IS NOT NULL ORDER BY 2", p)
    tables = run(db, f"SELECT DISTINCT v.table_name AS name {base} ORDER BY 1", p)
    return {"logbooks": [{**r, "date": str(r["date"])} for r in lbs], "templates": [dict(r) for r in tpl],
            "teams": [dict(r) for r in teams], "tables": [r["name"] for r in tables]}


@router.get("/columns")  # columns of the selected logbooks (under the user's access), to suggest questions that fit the data
def selected_columns(ids: str = "", user: User = Depends(current_user), db: Session = Depends(get_db)):
    need_pg()
    try:
        lbs = [int(x) for x in ids.split(",") if x.strip()][:200]
    except ValueError:
        raise HTTPException(400, "Invalid logbook list")
    if not lbs:
        return []
    cols, _ = column_meta(db, user, lbs)
    return [{"name": c["name"], "type": c["type"], "filled": c["filled"]} for c in cols]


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
    join, group_extra, order = "", "", "v.logbook_date DESC, v.logbook_id, v.table_id, v.row_position"
    if b.sort_column:
        d = "DESC" if b.sort_desc else "ASC"
        join = "LEFT JOIN LATERAL (SELECT d.value AS sv FROM logbook_cells d WHERE d.row_id = v.row_id AND d.column_name_norm = :scol LIMIT 1) sc ON TRUE"
        p["scol"] = norm(b.sort_column)
        group_extra = ", sc.sv"
        order = f"lb_num(sc.sv) {d} NULLS LAST, lower(sc.sv) {d} NULLS LAST, " + order
    rows = run(db, f"""SELECT v.logbook_id, v.logbook_title, v.logbook_date, v.table_name, v.row_position, v.group_label,
        jsonb_agg(jsonb_build_array(v.column_name, v.value) ORDER BY v.column_position) AS cells
        FROM logbook_cells v {join} WHERE {cond}{show}
        GROUP BY v.logbook_id, v.logbook_title, v.logbook_date, v.table_id, v.table_name, v.row_id, v.row_position, v.group_label{group_extra}
        ORDER BY {order} LIMIT :lim""", p)
    return {"total": total, "shown": len(rows), "logbooks": [dict(r) for r in lbs],
            "rows": [{"logbook_id": r["logbook_id"], "logbook": r["logbook_title"], "date": str(r["logbook_date"]),
                      "table": r["table_name"], "row": r["row_position"] + 1, "cells": r["cells"]} for r in rows]}


GROUP_SQL = {  # key expression, label expression
    "none": ("'all'", "'All selected logbooks'"),
    "logbook": ("v.logbook_id::text", "MIN(v.logbook_title)"),
    "table": ("lower(v.table_name)", "MIN(v.table_name)"),
    "template": ("coalesce(v.template_id::text, 'scanned')", "coalesce(MIN(v.template_name), 'Scanned / no template')"),
    "team": ("coalesce(v.team_id::text, 'none')", "coalesce(MIN(v.team_name), 'No team')"),
    "day": ("v.logbook_date::text", "MIN(v.logbook_date::text)"),
    "month": ("to_char(v.logbook_date, 'YYYY-MM')", "MIN(to_char(v.logbook_date, 'YYYY-MM'))"),
    "date_column": ("coalesce(dd.dv::text, 'no date')", "coalesce(MIN(dd.dv::text), 'No date in row')"),
    "date_month": ("coalesce(to_char(dd.dv, 'YYYY-MM'), 'no date')", "coalesce(MIN(to_char(dd.dv, 'YYYY-MM')), 'No date in row')"),
    "column": ("lower(coalesce(nullif(btrim(gc.gv), ''), '(blank)'))", "coalesce(nullif(MIN(btrim(gc.gv)), ''), '(blank)')"),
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
    if b.group_by in ("date_column", "date_month") and not b.date_column:
        raise HTTPException(400, "Choose the date column to group by")
    if b.group_by == "column" and not b.group_column:
        raise HTTPException(400, "Choose the column to group by")
    p: dict = {}
    w = where_sql(user, b, p)
    join = ""
    if b.group_by in ("date_column", "date_month"):
        join = "LEFT JOIN LATERAL (SELECT lb_date(d.value) AS dv FROM logbook_cells d WHERE d.row_id = v.row_id AND d.column_name_norm = :dcol LIMIT 1) dd ON TRUE"
        p["dcol"] = norm(b.date_column)
    elif b.group_by == "column":
        join = "LEFT JOIN LATERAL (SELECT d.value AS gv FROM logbook_cells d WHERE d.row_id = v.row_id AND d.column_name_norm = :gcol LIMIT 1) gc ON TRUE"
        p["gcol"] = norm(b.group_column)
    gk, gl = GROUP_SQL[b.group_by]
    order = "MIN(v.logbook_date), k" if b.group_by in ("logbook", "day", "month") else "k" if b.group_by in ("date_column", "date_month") else "label"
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
            if b.group_by in ("logbook", "day", "month", "date_column", "date_month"):
                s["trend"] = trend([x["avg"] for x in g])
        out.append(s)
    return {"series": out, "group_by": b.group_by}


# ---------------------------------------------------------------- ask a question in plain language
UNRELATED = "This question is not related to the selected logbook data. Please ask a relevant question."
INSUFFICIENT = "Insufficient data."
class AskIn(BaseModel):
    question: str
    logbook_ids: list[int]
    template_id: int | None = None


def fmt(v):
    if v is None:
        return None
    return int(v) if float(v).is_integer() else round(float(v), 2)


def column_meta(db, user, ids: list[int]):
    """Columns (with type and category values) found in the selected logbooks, read under the user's own access."""
    f = Filters(logbook_ids=ids, include_empty_rows=True); p: dict = {}   # columns are known from the headers even before anything is typed in them
    w = " AND ".join(where_sql(user, f, p))
    rows = run(db, f"""SELECT v.column_name_norm AS norm, MIN(v.column_name) AS name, MIN(v.column_position) AS pos,
        COUNT(*) FILTER (WHERE btrim(coalesce(v.value, '')) <> '') AS filled,
        COUNT(*) FILTER (WHERE lb_num(v.value) IS NOT NULL) AS numbers,
        COUNT(*) FILTER (WHERE lb_date(v.value) IS NOT NULL) AS dates
        FROM logbook_cells v WHERE {w} GROUP BY 1 ORDER BY 3, 2""", p)
    cols = []
    for r in rows:
        n = r["filled"]
        kind = "number" if n and r["numbers"] / n >= .8 else "date" if n and r["dates"] / n >= .8 else "text"
        cols.append({"name": r["name"].strip(), "norm": r["norm"], "type": kind, "filled": n, "values": None})
    text_cols = [c["norm"] for c in cols if c["type"] == "text"]
    if text_cols:
        p["tcols"] = text_cols
        vals = run(db, f"""SELECT v.column_name_norm AS norm, MIN(btrim(v.value)) AS raw, COUNT(DISTINCT v.row_id) AS n
            FROM logbook_cells v WHERE {w} AND v.column_name_norm = ANY(:tcols) AND btrim(coalesce(v.value, '')) <> ''
            GROUP BY v.column_name_norm, lower(btrim(v.value)) LIMIT 30000""", p)
        by: dict = {}
        for r in vals:
            by.setdefault(r["norm"], {})[r["raw"]] = r["n"]
        for c in cols:
            v = by.get(c["norm"])
            c["values"] = v if v and len(v) <= MAX_VALUES else None
    tables = [r["name"] for r in run(db, f"SELECT DISTINCT v.table_name AS name FROM logbook_cells v WHERE {w}", p)]
    return cols, tables


def value_counts(db, user, f: Filters, column: str, limit: int):
    p: dict = {}
    w = " AND ".join(where_sql(user, f, p)); p["fc"], p["lim"] = norm(column), limit
    rows = run(db, f"""SELECT lower(btrim(v.value)) AS k, MIN(btrim(v.value)) AS label, COUNT(DISTINCT v.row_id) AS n
        FROM logbook_cells v WHERE {w} AND v.column_name_norm = :fc AND btrim(coalesce(v.value, '')) <> ''
        GROUP BY 1 ORDER BY 3 DESC, 2 LIMIT :lim""", p)
    total = run(db, f"""SELECT COUNT(DISTINCT lower(btrim(v.value))) AS d, COUNT(DISTINCT v.row_id) AS n FROM logbook_cells v
        WHERE {w} AND v.column_name_norm = :fc AND btrim(coalesce(v.value, '')) <> ''""", p)[0]
    return [(r["label"], r["n"]) for r in rows], total["d"], total["n"]


def sources_of(db, user, f: Filters):
    p: dict = {}
    w = " AND ".join(where_sql(user, f, p))
    return [{"id": r["id"], "title": r["title"], "matches": r["n"]} for r in run(db, f"""SELECT v.logbook_id AS id, MIN(v.logbook_title) AS title,
        COUNT(DISTINCT v.row_id) AS n FROM logbook_cells v WHERE {w} GROUP BY 1 ORDER BY 3 DESC, 1""", p)]


METRIC = {"sum": ("sum", "Total"), "avg": ("avg", "Average"), "max": ("max", "Highest"), "min": ("min", "Lowest")}


def stats_table(series):
    return {"title": "Summary of numbers", "columns": ["Column", "Entries", "Missing", "Total", "Average", "Lowest", "Highest"],
            "rows": [[s["column"], s["overall"]["count"], s["overall"]["missing"], fmt(s["overall"]["sum"]), fmt(s["overall"]["avg"]),
                      fmt(s["overall"]["min"]), fmt(s["overall"]["max"])] for s in series]}


@router.post("/ask")
def ask(body: AskIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    need_pg()
    question = " ".join(body.question.split())
    if len(question) < 3:
        raise HTTPException(400, "Type a question first")
    if len(question) > 500:
        raise HTTPException(400, "Keep the question under 500 characters")
    ids = list(dict.fromkeys(body.logbook_ids))
    if not ids:
        raise HTTPException(400, "Select at least one logbook")
    if len(ids) > 200:
        raise HTTPException(400, "Select at most 200 logbooks")
    # authorisation: every selected logbook must be readable by this user (same rule as everywhere else)
    p: dict = {"ids": ids}
    ok = {r["id"]: r["template_id"] for r in run(db, f"SELECT v.logbook_id AS id, v.template_id {LOGBOOKS} WHERE {access_sql(user, p)} AND v.logbook_id = ANY(:ids)", p)}
    if set(ids) - set(ok):
        raise HTTPException(403, "You do not have permission to analyse one or more of the selected logbooks")
    if body.template_id and any(t != body.template_id for t in ok.values()):
        raise HTTPException(400, "The selected logbooks do not all use the chosen template")

    cols, tables = column_meta(db, user, ids)
    context = [r["t"] for r in run(db, "SELECT l.title AS t FROM logbooks l WHERE l.id = ANY(:ids) UNION SELECT tp.name FROM logbooks l JOIN templates tp ON tp.id = l.template_id WHERE l.id = ANY(:ids)", {"ids": ids}) if r["t"]]
    plan = interpret(question, cols, tables, context)
    names = ", ".join(c["name"] for c in cols[:12])
    base = {"question": question, "found": False, "chips": [], "kpis": [], "tables": [], "chart": None, "records": None, "sources": [], "answer": None}
    empty = not any(c["filled"] for c in cols)
    if not plan["related"]:   # nothing in the question points at the selected logbooks: no guessing
        if plan["measure"]:
            why = "The selected logbooks have no data entered yet." if empty else f"No column, value or table of the selected logbooks matches what you asked. Columns: {names or 'none'}."
            return {**base, "message": f"{INSUFFICIENT} {why}"}
        return {**base, "message": UNRELATED}
    if empty:
        return {**base, "message": f"{INSUFFICIENT} The selected logbooks have no data entered yet."}
    named = [c for c in cols if c["name"] in plan["named"]]
    if plan["measure"] and plan["intent"] not in ("count", "summary") and not named and not plan["conditions"] and not plan["table"] and not plan["text"]:
        return {**base, "message": f"{INSUFFICIENT} No column of the selected logbooks matches what you asked to calculate or compare. Columns: {names}."}
    if plan["measure"] and named and not any(c["filled"] for c in named):
        return {**base, "message": f"{INSUFFICIENT} {', '.join(c['name'] for c in named)} {'has' if len(named) == 1 else 'have'} no values entered in the selected logbooks."}
    out = {"question": question, "intent": plan["intent"], "found": True, "answer": None, "message": None,
           "chips": [], "kpis": [], "tables": [], "chart": None, "records": None, "sources": []}
    if plan["problem"]:
        unavailable = plan["problem"].startswith("I could not tell which numbers")
        out.update(found=False, message=(f'{INSUFFICIENT} No numeric column of the selected logbooks matches what you asked to calculate.' if unavailable else plan["problem"]) + f' Columns in the selected logbooks: {names}.')
        return out

    conds = [Cond(**c) for c in plan["conditions"]]
    f = Filters(logbook_ids=ids, conditions=conds, table_name=plan["table"], q=plan["text"])
    out["chips"] = [{"label": "Logbooks", "value": str(len(ids))}]
    out["chips"] += [{"label": "Filter", "value": f'{c["column"]} {dict(eq="=", ne="is not", gt=">", gte=">=", lt="<", lte="<=").get(c["op"], c["op"])} {c["value"]}'} for c in plan["conditions"]]
    if plan["table"]:
        out["chips"].append({"label": "Table", "value": plan["table"]})
    if plan["text"]:
        out["chips"].append({"label": "Contains", "value": plan["text"]})
    srt = plan["sort"] if plan["intent"] == "records" else None
    if srt:
        out["chips"].append({"label": "Sorted by", "value": f'{srt["column"]} {"descending" if srt["desc"] else "ascending"}'})
    if plan["num_cols"] and plan["intent"] in ("aggregate", "group"):
        out["chips"].append({"label": "Measure", "value": ", ".join(plan["num_cols"])})
    out["sources"] = sources_of(db, user, f)
    nothing = lambda: out.update(found=False, message=f"{INSUFFICIENT} No matching data was found in the selected logbooks. Try removing a filter or selecting more logbooks.")  # noqa: E731
    intent, grp = plan["intent"], plan["group"]

    if intent == "summary":
        sf = Filters(logbook_ids=ids, include_empty_rows=True); p = {}
        w = " AND ".join(where_sql(user, sf, p))
        per = run(db, f"""SELECT v.logbook_id AS id, MIN(v.logbook_title) AS title, MIN(v.logbook_date) AS d, COUNT(DISTINCT v.table_id) AS t,
            COUNT(DISTINCT v.row_id) FILTER (WHERE v.row_has_data) AS r, COUNT(*) FILTER (WHERE btrim(coalesce(v.value, '')) <> '') AS filled, COUNT(*) AS cells
            FROM logbook_cells v WHERE {w} GROUP BY 1 ORDER BY 3, 1""", p)
        rows_total = sum(r["r"] for r in per)
        if not rows_total:
            nothing(); return out
        out["sources"] = [{"id": r["id"], "title": r["title"], "matches": r["r"]} for r in per]
        out["answer"] = f"{len(per)} logbook{'s' if len(per) != 1 else ''} with {rows_total} filled row{'s' if rows_total != 1 else ''} across {len(cols)} column{'s' if len(cols) != 1 else ''}."
        filled, cells = sum(r["filled"] for r in per), sum(r["cells"] for r in per)
        out["kpis"] = [{"label": "Logbooks", "value": len(per)}, {"label": "Filled rows", "value": rows_total}, {"label": "Columns", "value": len(cols)},
                       {"label": "Cells filled", "value": f"{round(filled / cells * 100)}%" if cells else "0%"}]
        out["tables"].append({"title": "Logbooks", "columns": ["Logbook", "Created", "Tables", "Filled rows", "Cells filled"],
                              "rows": [[r["title"], str(r["d"]), r["t"], r["r"], f'{round(r["filled"] / r["cells"] * 100) if r["cells"] else 0}%'] for r in per]})
        numeric = [c["name"] for c in cols if c["type"] == "number"][:8]
        if numeric:
            series = analyze_data(db, user, AnalyzeIn(logbook_ids=ids, columns=numeric))["series"]
            out["tables"].append(stats_table(series))
        for c in [c for c in cols if c["type"] == "text" and c["values"] and 2 <= len(c["values"]) <= 15][:3]:
            top = sorted(c["values"].items(), key=lambda kv: -kv[1])
            out["tables"].append({"title": f'{c["name"]} breakdown', "columns": [c["name"], "Rows"], "rows": [[k, n] for k, n in top]})
        if len(per) > 1:
            out["chart"] = {"title": "Filled rows per logbook", "kind": "bar", "labels": [r["title"] for r in per], "series": [{"name": "Rows", "values": [r["r"] for r in per]}]}
        return out

    if not out["sources"]:
        nothing(); return out
    matched = sum(x["matches"] for x in out["sources"])

    if intent == "frequency":
        col = plan["subject"]
        top, distinct, rows_n = value_counts(db, user, f, col, plan["topn"])
        if not top:
            nothing(); return out
        out["answer"] = f'Most frequent {col}: {top[0][0]} ({top[0][1]} entr{"y" if top[0][1] == 1 else "ies"}). {distinct} different value{"s" if distinct != 1 else ""} across {rows_n} rows.'
        out["kpis"] = [{"label": "Most frequent", "value": top[0][0]}, {"label": "Entries", "value": top[0][1]}, {"label": "Different values", "value": distinct}]
        out["tables"].append({"title": f"{col} by frequency", "columns": [col, "Entries", "Share"], "rows": [[k, n, f"{round(n / rows_n * 100)}%"] for k, n in top]})
        out["chart"] = {"title": f"{col} by frequency", "kind": "bar", "labels": [k for k, _ in top], "series": [{"name": "Entries", "values": [n for _, n in top]}]}
        return out

    if intent == "count":
        out["answer"] = f"{matched} matching row{'s' if matched != 1 else ''} in {len(out['sources'])} logbook{'s' if len(out['sources']) != 1 else ''}."
        out["kpis"] = [{"label": "Matching rows", "value": matched}, {"label": "Logbooks", "value": len(out["sources"])}]
        if plan["subject"]:
            _, distinct, _ = value_counts(db, user, f, plan["subject"], 1)
            out["answer"] += f" That covers {distinct} different {plan['subject']} value{'s' if distinct != 1 else ''}."
            out["kpis"].append({"label": f"Different {plan['subject']}", "value": distinct})
        if len(out["sources"]) > 1:
            out["tables"].append({"title": "Matches per logbook", "columns": ["Logbook", "Rows"], "rows": [[x["title"], x["matches"]] for x in out["sources"]]})
            out["chart"] = {"title": "Matching rows per logbook", "kind": "bar", "labels": [x["title"] for x in out["sources"]], "series": [{"name": "Rows", "values": [x["matches"] for x in out["sources"]]}]}
        return out

    if intent in ("aggregate", "group"):
        agg = plan["agg"] or "sum"
        measure = plan["num_cols"] if agg != "count" else []
        by, label = grp["by"], None
        a = AnalyzeIn(**f.model_dump(), columns=measure)
        if by in ("month", "day"):
            dcol = next((c["name"] for c in cols if c["type"] == "date"), None)
            if dcol:
                a.group_by, a.date_column = ("date_month" if by == "month" else "date_column"), dcol
                label = f'{by} (from column "{dcol}")'
            else:
                a.group_by, label = by, f"{by} (logbook creation date)"
        elif by == "column":
            a.group_by, a.group_column, label = "column", grp["column"], grp["column"]
        elif by == "logbook":
            a.group_by, label = "logbook", "logbook"
        out["chips"].append({"label": "Grouped by", "value": label}) if label else None
        res = analyze_data(db, user, a)
        series = res["series"]
        if intent == "aggregate" or by == "none" or all(len(s["groups"]) <= 1 for s in series):
            for s in series:
                o = s["overall"]
                if not o["numeric_count"]:
                    out["found"], out["message"] = False, f'{INSUFFICIENT} "{s["column"]}" has no numeric values in the matching rows.'; return out
            parts = []
            for s in series:
                o = s["overall"]; key, word = METRIC[agg]
                v = fmt({"sum": o["sum"], "avg": o["avg"], "max": o["max"], "min": o["min"]}[agg])
                parts.append(f'{word.lower()} {s["column"]}: {v} ({o["numeric_count"]} values)')
                out["kpis"].append({"label": f'{word} {s["column"]}', "value": v})
            out["answer"] = "; ".join(parts).capitalize() + f" across {len(out['sources'])} logbook{'s' if len(out['sources']) != 1 else ''}."
            out["tables"].append(stats_table(series))
            if len(ids) > 1 and len(out["sources"]) > 1:  # break the answer down by logbook so it can be checked
                by_lb = analyze_data(db, user, AnalyzeIn(**f.model_dump(), columns=measure, group_by="logbook"))["series"]
                out["tables"].append({"title": "By logbook", "columns": ["Logbook"] + [f'{s["column"]} ({METRIC[agg][1].lower()})' for s in by_lb],
                                      "rows": [[g["label"]] + [fmt(next((x[METRIC[agg][0]] for x in s["groups"] if x["key"] == g["key"]), None)) for s in by_lb] for g in by_lb[0]["groups"]]})
                out["chart"] = {"title": f'{METRIC[agg][1]} by logbook', "kind": "bar", "labels": [g["label"] for g in by_lb[0]["groups"]],
                                "series": [{"name": s["column"], "values": [x[METRIC[agg][0]] for x in s["groups"]] } for s in by_lb]}
            return out
        # grouped
        if agg == "count":
            s = series[0]
            groups = s["groups"]
            out["answer"] = f"{s['overall']['count']} matching rows, split by {label}."
            out["tables"].append({"title": f"Rows by {label}", "columns": [label.split(" (")[0].capitalize(), "Rows"], "rows": [[g["label"], g["count"]] for g in groups]})
            out["chart"] = {"title": f"Rows by {label}", "kind": "line" if by in ("month", "day") else "bar", "labels": [g["label"] for g in groups], "series": [{"name": "Rows", "values": [g["count"] for g in groups]}]}
            return out
        key, word = METRIC[agg]
        series = [s for s in series if s["overall"]["numeric_count"]]
        if not series:
            out["found"], out["message"] = False, f"{INSUFFICIENT} There are no numeric values to compare in the matching rows."; return out
        head = label.split(" (")[0].capitalize()
        labels = list(dict.fromkeys(g["label"] for s in series for g in s["groups"]))
        if by == "column":  # largest first reads better for categories
            first = series[0]["groups"]
            labels = [g["label"] for g in sorted(first, key=lambda g: -(g[key] if g[key] is not None else float("-inf")))]
        val = lambda s, lab: next((g[key] for g in s["groups"] if g["label"] == lab), None)  # noqa: E731
        out["tables"].append({"title": f'{word} by {label}', "columns": [head] + [f'{s["column"]} ({word.lower()})' for s in series] + ["Entries"],
                              "rows": [[lab] + [fmt(val(s, lab)) for s in series] + [next((g["count"] for g in series[0]["groups"] if g["label"] == lab), 0)] for lab in labels]})
        out["chart"] = {"title": f'{word} {series[0]["column"]} by {label}', "kind": "line" if by in ("month", "day") else "bar", "labels": labels,
                        "series": [{"name": s["column"], "values": [val(s, lab) for lab in labels] } for s in series]}
        s0 = series[0]; ranked = [g for g in s0["groups"] if g[key] is not None]
        if ranked:
            hi, lo = max(ranked, key=lambda g: g[key]), min(ranked, key=lambda g: g[key])
            out["answer"] = f'{word} {s0["column"]} by {label}: highest in {hi["label"]} ({fmt(hi[key])})' + (f', lowest in {lo["label"]} ({fmt(lo[key])})' if lo is not hi else "") + "."
            out["kpis"] = [{"label": "Highest", "value": f'{hi["label"]}: {fmt(hi[key])}'}, {"label": "Lowest", "value": f'{lo["label"]}: {fmt(lo[key])}'}, {"label": "Groups", "value": len(ranked)}]
            if s0.get("trend"):
                t = s0["trend"]; out["answer"] += f' Trend: {"about flat" if t["direction"] == "flat" else "going " + t["direction"]}' + (f' ({t["change_pct"]}%)' if t["change_pct"] is not None else "") + "."
        return out

    # records: list the matching rows, and the distinct values of the column asked about
    d = search_data(db, user, SearchIn(**f.model_dump(), limit=plan["limit"] or 200, sort_column=srt and srt["column"], sort_desc=bool(srt and srt["desc"])))
    out["records"] = d
    out["answer"] = f'Found {d["total"]} matching row{"s" if d["total"] != 1 else ""} in {len(d["logbooks"])} logbook{"s" if len(d["logbooks"]) != 1 else ""}.'
    out["kpis"] = [{"label": "Matching rows", "value": d["total"]}, {"label": "Logbooks", "value": len(d["logbooks"])}]
    if plan["subject"]:
        top, distinct, _ = value_counts(db, user, f, plan["subject"], 30)
        if top:
            shown = ", ".join(f"{k} ({n})" if n > 1 else k for k, n in top[:12])
            out["answer"] += f' {plan["subject"]}: {shown}{" and more" if distinct > 12 else ""}.'
            out["kpis"].append({"label": f"Different {plan['subject']}", "value": distinct})
            out["tables"].append({"title": f"{plan['subject']} in matching rows", "columns": [plan["subject"], "Rows"], "rows": [[k, n] for k, n in top]})
    return out
