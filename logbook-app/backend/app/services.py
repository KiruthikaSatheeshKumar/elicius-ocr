import copy, os, re, uuid
from openpyxl import Workbook, load_workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4, landscape
from reportlab.lib.styles import getSampleStyleSheet
from reportlab.platypus import PageBreak, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

DEFAULT = {
    "columns": [], "group_key": None,
    "header": {"bg": "#4472C4", "color": "#FFFFFF", "height": 54},
    "body": {"height": 38, "band": ["#FFFFFF", "#D9E1F2"]},
    "groups": [{"label": "#DAE0F2", "band": "#E8F0FA"}, {"label": "#FFF2CC", "band": "#FFF2CC"}],
    "font": {"name": "Calibri", "size": 11}, "align": "center",
    "initial": {"rows": 10, "groups": [], "rows_per_group": 4},
}


COLUMN_TYPES = ("text", "dropdown", "checkbox")
CHECKED = "true"  # value stored in a checkbox cell; unchecked cells are simply empty


def norm_config(cfg: dict | None) -> dict:
    out = copy.deepcopy(DEFAULT)
    for k, v in (cfg or {}).items():
        out[k] = {**out[k], **v} if isinstance(v, dict) and isinstance(out.get(k), dict) else v
    cols = []
    for c in out["columns"]:
        kind = c.get("type") if c.get("type") in COLUMN_TYPES else "text"
        col = {"key": c.get("key") or uuid.uuid4().hex[:8], "name": str(c.get("name", "")).strip() or "Column",
               "width": int(c.get("width") or 160), "type": kind}
        if kind == "dropdown":  # unique, non-empty choices in the order given
            col["options"] = list(dict.fromkeys(str(o).strip() for o in c.get("options") or [] if str(o).strip()))
        cols.append(col)
    out["columns"] = cols
    if out["group_key"] not in [c["key"] for c in cols]:
        out["group_key"] = None
    return out


def initial_rows(cfg: dict):
    ini, gk = cfg["initial"], cfg["group_key"]
    if gk and ini["groups"]:
        return [{"group": g, "data": {}} for g in ini["groups"] for _ in range(int(ini["rows_per_group"]))]
    return [{"group": "" if gk else None, "data": {}} for _ in range(int(ini["rows"]))]


def layout(table):
    """Resolve fills, group spans and values once, for both Excel and PDF."""
    cfg = table.config
    gk = cfg["group_key"]
    keys = [c["key"] for c in cfg["columns"]]
    gi = keys.index(gk) if gk else None
    out, g_idx, prev, within = [], -1, object(), 0
    for i, r in enumerate(table.rows):
        first = False
        if gk:
            if r.group_label != prev:
                g_idx, within, prev, first = g_idx + 1, 0, r.group_label, True
            pal = cfg["groups"][g_idx % len(cfg["groups"])]
            fill = pal["band"] if within % 2 == 0 else "#FFFFFF"
            within += 1
        else:
            pal, fill = None, cfg["body"]["band"][i % 2]
        vals = [(r.data or {}).get(k, "") for k in keys]
        vals = [("Yes" if v == CHECKED else "") if c.get("type") == "checkbox" else v for v, c in zip(vals, cfg["columns"])]
        if gi is not None:
            vals[gi] = r.group_label or ""
        out.append({"vals": vals, "fill": fill, "label_fill": pal["label"] if pal else None, "first": first})
    if gk:  # span of each group
        for i, row in enumerate(out):
            if row["first"]:
                n = 1
                while i + n < len(out) and not out[i + n]["first"]:
                    n += 1
                row["span"] = n
    return out, gi


def _num(v):
    if isinstance(v, str) and re.fullmatch(r"-?[1-9]\d*(\.\d+)?|0|-?0\.\d+", v.strip()):
        return float(v) if "." in v else int(v)
    return v


def _hex(c):
    return c.lstrip("#").upper()


def build_xlsx(lb, path):
    wb = Workbook(); wb.remove(wb.active)
    thin, thick = Side(style="thin", color="000000"), Side(style="medium", color="000000")
    for t in lb.tables:
        cfg = t.config
        ws = wb.create_sheet(re.sub(r"[\[\]:*?/\\]", "", t.name)[:31] or "Sheet")
        font = cfg["font"]
        al = Alignment(horizontal=cfg["align"], vertical="center", wrap_text=True)
        for j, c in enumerate(cfg["columns"], 1):
            ws.column_dimensions[ws.cell(1, j).column_letter].width = round(c["width"] / 7, 1)
            cell = ws.cell(1, j, c["name"])
            cell.font = Font(name=font["name"], size=font["size"], bold=True, color=_hex(cfg["header"]["color"]))
            cell.fill = PatternFill("solid", fgColor=_hex(cfg["header"]["bg"]))
            cell.alignment, cell.border = al, Border(left=thick, right=thick, top=thick, bottom=thick)
        ws.row_dimensions[1].height = cfg["header"]["height"] * 0.75
        rows, gi = layout(t)
        for i, row in enumerate(rows):
            r = i + 2
            ws.row_dimensions[r].height = cfg["body"]["height"] * 0.75
            for j, v in enumerate(row["vals"], 1):
                is_label = gi is not None and j - 1 == gi
                if is_label and not row["first"]:
                    v = None
                cell = ws.cell(r, j, _num(v) if v != "" else None)
                cell.font = Font(name=font["name"], size=font["size"], bold=is_label)
                cell.fill = PatternFill("solid", fgColor=_hex(row["label_fill"] if is_label else row["fill"]))
                cell.alignment = al
                top = thick if (row["first"] and gi is not None) else thin
                cell.border = Border(left=thick if is_label else thin, right=thin, top=top, bottom=thin)
            if gi is not None and row["first"] and row["span"] > 1:
                ws.merge_cells(start_row=r, end_row=r + row["span"] - 1, start_column=gi + 1, end_column=gi + 1)
        # close the table with a heavier bottom edge
        for j in range(1, len(cfg["columns"]) + 1):
            c = ws.cell(len(rows) + 1, j)
            c.border = Border(left=c.border.left, right=c.border.right, top=c.border.top, bottom=thick)
    wb.save(path)


def build_pdf(lb, path):
    styles = getSampleStyleSheet()
    doc = SimpleDocTemplate(path, pagesize=landscape(A4), leftMargin=24, rightMargin=24, topMargin=28, bottomMargin=28)
    story = []
    for n, t in enumerate(lb.tables):
        cfg = t.config
        if n:
            story.append(PageBreak())
        story += [Paragraph(f"{lb.title} - {t.name}", styles["Heading2"]), Spacer(1, 8)]
        rows, gi = layout(t)
        data = [[c["name"] for c in cfg["columns"]]]
        for row in rows:
            data.append([("" if gi is not None and j == gi and not row["first"] else v) for j, v in enumerate(row["vals"])])
        total = sum(c["width"] for c in cfg["columns"]) or 1
        widths = [c["width"] / total * (landscape(A4)[0] - 48) for c in cfg["columns"]]
        st = [("GRID", (0, 0), (-1, -1), 0.5, colors.black), ("BOX", (0, 0), (-1, -1), 1.5, colors.black),
              ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor(cfg["header"]["bg"])),
              ("TEXTCOLOR", (0, 0), (-1, 0), colors.HexColor(cfg["header"]["color"])),
              ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"), ("FONTSIZE", (0, 0), (-1, -1), cfg["font"]["size"] - 1),
              ("ALIGN", (0, 0), (-1, -1), cfg["align"].upper()), ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
              ("TOPPADDING", (0, 0), (-1, -1), 6), ("BOTTOMPADDING", (0, 0), (-1, -1), 6)]
        for i, row in enumerate(rows, 1):
            st.append(("BACKGROUND", (0, i), (-1, i), colors.HexColor(row["fill"])))
            if gi is not None and row["first"]:
                st += [("BACKGROUND", (gi, i), (gi, i), colors.HexColor(row["label_fill"])),
                       ("FONTNAME", (gi, i), (gi, i), "Helvetica-Bold"), ("LINEABOVE", (0, i), (-1, i), 1.5, colors.black)]
                if row["span"] > 1:
                    st.append(("SPAN", (gi, i), (gi, i + row["span"] - 1)))
        story.append(Table(data, colWidths=widths, repeatRows=1, style=TableStyle(st)))
    doc.build(story)


# ---------------- scan / OCR ----------------

def _clean(v):
    if v is None:
        return ""
    if isinstance(v, float) and v.is_integer():
        return str(int(v))
    return str(v).strip()


def _table(name, matrix, group_col=None, groups=None):
    matrix = [r for r in matrix if any(_clean(c) for c in r)]
    if not matrix:
        return None
    width = max(len(r) for r in matrix)
    header = [_clean(h) or f"Column {i + 1}" for i, h in enumerate(matrix[0] + [""] * (width - len(matrix[0])))]
    rows = []
    for k, r in enumerate(matrix[1:]):
        cells = [_clean(c) for c in r] + [""] * (width - len(r))
        rows.append({"group": groups[k] if groups else None, "cells": cells})
    return {"name": name[:60] or "Table", "columns": header, "group_col": group_col, "rows": rows}


def parse_excel(path):
    tables = []
    for ws in load_workbook(path, data_only=True).worksheets:
        merged = [m for m in ws.merged_cells.ranges if m.max_row > m.min_row and m.min_col == m.max_col]
        grid = [[c for c in row] for row in ws.iter_rows(values_only=True)]
        first = next((i for i, r in enumerate(grid) if any(_clean(c) for c in r)), None)
        if first is None:
            continue
        gcol = merged[0].min_col - 1 if merged else None
        groups = None
        if gcol is not None:
            groups = []
            for r in range(first + 1, len(grid)):
                m = next((m for m in merged if m.min_col - 1 == gcol and m.min_row - 1 <= r <= m.max_row - 1), None)
                groups.append(_clean(grid[m.min_row - 1][gcol]) if m else _clean(grid[r][gcol]))
        t = _table(ws.title, grid[first:], gcol, groups)
        if t:
            tables.append(t)
    return tables


def ocr_image(img):
    import pytesseract
    d = pytesseract.image_to_data(img, output_type=pytesseract.Output.DICT)
    lines = {}
    for i, w in enumerate(d["text"]):
        if w.strip() and float(d["conf"][i]) > 0:
            lines.setdefault((d["block_num"][i], d["par_num"][i], d["line_num"][i]), []).append(
                (d["left"][i], d["width"][i], d["height"][i], w))
    matrix = []
    for key in sorted(lines):
        words, row, cell = sorted(lines[key]), [], []
        for k, (x, w, h, text) in enumerate(words):
            if cell and x - (words[k - 1][0] + words[k - 1][1]) > h * 1.2:
                row.append(" ".join(cell)); cell = []
            cell.append(text)
        row.append(" ".join(cell))
        matrix.append(row)
    return matrix


def scan_files(paths, input_type):
    from PIL import Image
    if input_type == "excel":
        return parse_excel(paths[0])
    tables = []
    if input_type == "pdf":
        import pdfplumber
        with pdfplumber.open(paths[0]) as pdf:
            for n, page in enumerate(pdf.pages, 1):
                found = [t for t in page.extract_tables() if t]
                if found:
                    for m, tb in enumerate(found, 1):
                        t = _table(f"Page {n} Table {m}", tb)
                        t and tables.append(t)
                else:
                    t = _table(f"Page {n}", ocr_image(page.to_image(resolution=200).original))
                    t and tables.append(t)
    else:
        for n, p in enumerate(paths, 1):
            t = _table(f"Page {n}", ocr_image(Image.open(p)))
            t and tables.append(t)
    return tables
