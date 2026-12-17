import copy, os, re, uuid
from openpyxl import Workbook, load_workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4, landscape
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from xml.sax.saxutils import escape
from reportlab.platypus import Flowable, PageBreak, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

DEFAULT = {
    "columns": [], "group_key": None, "group_keys": None,   # group_keys: every merged group column, in column order; group_key is the first one
    "header": {"bg": "#4472C4", "color": "#FFFFFF", "height": 54},
    "body": {"height": 38, "band": ["#FFFFFF", "#D9E1F2"]},
    "groups": [{"label": "#DAE0F2", "band": "#E8F0FA"}, {"label": "#FFF2CC", "band": "#FFF2CC"}],
    "font": {"name": "Calibri", "size": 11}, "align": "center",
    "title": {"text": "", "bg": "#1F3864", "color": "#FFFFFF", "height": 40},   # optional merged banner above the header
    "header_groups": [],   # merged upper header cells: [{"label", "start" (column index), "span"}]
    "row_heights": {},     # body row index -> pixels; other rows use body.height
    "sheet": None,         # free-form design cells above ("top") and below ("bottom") the data band, see norm_region
    "layout": None,        # how this table sits among the others: {"align", "width_pct", "new_row"}
    "kind": "grid",        # "grid" = fixed columns + data rows; "free" = a free-cell spreadsheet stored in "free"
    "free": None,          # free-cell sheet, see norm_free
    "initial": {"rows": 10, "groups": [], "rows_per_group": 4, "merge": {}},   # merge[key] = {"groups": [labels], "rows_per_group": n}
}


COLUMN_TYPES = ("text", "dropdown", "checkbox")
CHECKED = "true"  # value stored in a checkbox cell; unchecked cells are simply empty


def group_keys(cfg: dict) -> list:
    """Merged group columns. Older configs only have a single group_key."""
    ks = cfg.get("group_keys")
    return list(ks) if ks is not None else ([cfg["group_key"]] if cfg.get("group_key") else [])


def group_spec(cfg: dict, key: str) -> dict:
    """Initial labels and rows-per-group for one group column (older configs keep these for the first column in initial)."""
    ini = cfg.get("initial") or {}
    m = (ini.get("merge") or {}).get(key)
    if m is None:
        m = {"groups": ini.get("groups", []), "rows_per_group": ini.get("rows_per_group", 4)} if key == (group_keys(cfg) or [None])[0] else {}
    return {"groups": [str(g) for g in m.get("groups") or [] if str(g).strip()], "rows_per_group": max(1, int(m.get("rows_per_group") or 4))}


def _color(v, default):
    return v if isinstance(v, str) and re.fullmatch(r"#[0-9A-Fa-f]{6}", v) else default


def _int(v, lo, hi, default):
    try:
        return min(hi, max(lo, int(v)))
    except (TypeError, ValueError):
        return default


def norm_style(st) -> dict:
    """Per-column formatting: body fill/text colour/bold/alignment and header fill/text colour. Unset keys fall back to the table's."""
    st, out = st if isinstance(st, dict) else {}, {}
    for k in ("bg", "color", "hbg", "hcolor"):
        if _color(st.get(k), None):
            out[k] = st[k]
    if st.get("bold") is True:
        out["bold"] = True
    if st.get("align") in ("left", "center", "right"):
        out["align"] = st["align"]
    return out


def norm_region(reg, ncols: int, max_rows: int = 60, fill: bool = False) -> dict:
    """Free-form design cells. Columns line up with the table's data columns; cells hold static text and formatting only.
    cells: {"r,c": {t, bg, color, bold, italic, size, align, border}}, merges: [[r1, c1, r2, c2]], heights: {row: px}.
    With fill=True (free-cell sheets) a cell may also be a fill-in cell: input = text | dropdown | checkbox, plus options for a dropdown."""
    reg = reg if isinstance(reg, dict) else {}
    rows = _int(reg.get("rows"), 0, max_rows, 0)
    cells = {}
    for k, v in (reg.get("cells") if isinstance(reg.get("cells"), dict) else {}).items():
        try:
            r, c = (int(x) for x in str(k).split(","))
        except ValueError:
            continue
        if not (0 <= r < rows and 0 <= c < ncols and isinstance(v, dict)):
            continue
        cell = {}
        if str(v.get("t") or ""):
            cell["t"] = str(v["t"])[:500]
        for f in ("bg", "color"):
            if _color(v.get(f), None):
                cell[f] = v[f]
        for f in ("bold", "italic", "border"):
            if v.get(f) is True:
                cell[f] = True
        if v.get("size"):
            cell["size"] = _int(v["size"], 6, 48, 11)
        if v.get("align") in ("left", "center", "right"):
            cell["align"] = v["align"]
        if fill and v.get("input") in COLUMN_TYPES:
            cell["input"] = v["input"]
            if v["input"] == "dropdown":
                cell["options"] = list(dict.fromkeys(str(o).strip()[:100] for o in v.get("options") or [] if str(o).strip()))[:100]
        if cell:
            cells[f"{r},{c}"] = cell
    merges, taken = [], set()
    for m in reg.get("merges") if isinstance(reg.get("merges"), list) else []:
        try:
            a, b, c, d = (int(x) for x in m)
        except (TypeError, ValueError):
            continue
        r1, r2, c1, c2 = min(a, c), max(a, c), min(b, d), max(b, d)
        area = {(r, k) for r in range(r1, r2 + 1) for k in range(c1, c2 + 1)}
        if r1 < 0 or c1 < 0 or r2 >= rows or c2 >= ncols or len(area) < 2 or area & taken:
            continue
        taken |= area; merges.append([r1, c1, r2, c2])
    hs = reg.get("heights") if isinstance(reg.get("heights"), dict) else {}
    heights = {str(int(k)): _int(v, 14, 400, 30) for k, v in hs.items() if str(k).isdigit() and int(k) < rows}
    return {"rows": rows, "cells": cells, "merges": merges, "heights": heights}


def norm_free(reg) -> dict:
    """A free-cell spreadsheet: rows x cols of cells with merges, row heights and column widths. Fill-in cells are what members complete."""
    reg = reg if isinstance(reg, dict) else {}
    rows, cols = _int(reg.get("rows"), 1, 200, 20), _int(reg.get("cols"), 1, 52, 8)
    out = norm_region({**reg, "rows": rows}, cols, max_rows=200, fill=True)
    ws = reg.get("widths") if isinstance(reg.get("widths"), dict) else {}
    out["cols"] = cols
    out["widths"] = {str(int(k)): _int(v, 30, 800, 100) for k, v in ws.items() if str(k).isdigit() and int(k) < cols}
    return out


def free_inputs(cfg: dict) -> dict:
    """The fill-in cells of a free-cell sheet that are really visible (not hidden under a merge): {"r,c": cell}."""
    reg = cfg.get("free")
    if cfg.get("kind") != "free" or not reg:
        return {}
    hidden, _ = merged_cells(reg)
    return {k: c for k, c in reg["cells"].items() if c.get("input") and tuple(int(x) for x in k.split(",")) not in hidden}


def region_of(cfg: dict, name: str) -> dict:
    return norm_region((cfg.get("sheet") or {}).get(name), len(cfg["columns"]))


def merged_cells(reg: dict):
    """(set of cells hidden under a merge, {anchor: (r2, c2)})."""
    hidden, anchors = set(), {}
    for r1, c1, r2, c2 in reg["merges"]:
        anchors[(r1, c1)] = (r2, c2)
        hidden |= {(r, c) for r in range(r1, r2 + 1) for c in range(c1, c2 + 1)} - {(r1, c1)}
    return hidden, anchors


def norm_config(cfg: dict | None) -> dict:
    out = copy.deepcopy(DEFAULT)
    for k, v in (cfg or {}).items():
        out[k] = {**out[k], **v} if isinstance(v, dict) and isinstance(out.get(k), dict) else v
    cols = []
    for c in out["columns"]:
        kind = c.get("type") if c.get("type") in COLUMN_TYPES else "text"
        col = {"key": c.get("key") or uuid.uuid4().hex[:8], "name": str(c.get("name", "")).strip() or "Column",
               "width": int(c.get("width") or 160), "type": kind}
        if norm_style(c.get("style")):
            col["style"] = norm_style(c.get("style"))
        if kind == "dropdown":  # unique, non-empty choices in the order given
            col["options"] = list(dict.fromkeys(str(o).strip() for o in c.get("options") or [] if str(o).strip()))
        cols.append(col)
    out["columns"] = cols
    n = len(cols)
    t = out["title"]
    out["title"] = {"text": str(t.get("text") or "").strip()[:200], "bg": _color(t.get("bg"), "#1F3864"),
                    "color": _color(t.get("color"), "#FFFFFF"), "height": _int(t.get("height"), 20, 200, 40)}
    gs, last = [], 0   # header groups: in order, inside the table, never overlapping
    for g in sorted((g for g in out["header_groups"] if isinstance(g, dict)), key=lambda g: _int(g.get("start"), 0, 10**6, 0)):
        start = _int(g.get("start"), 0, 10**6, 0)
        if start >= n or start < last or not str(g.get("label") or "").strip():
            continue
        span = _int(g.get("span"), 1, n - start, 1)
        gs.append({"label": str(g["label"]).strip()[:100], "start": start, "span": span}); last = start + span
    out["header_groups"] = gs
    rh = {}
    for k, v in (out["row_heights"] if isinstance(out["row_heights"], dict) else {}).items():
        if str(k).isdigit():
            rh[str(int(k))] = _int(v, 20, 400, out["body"]["height"])
    out["row_heights"] = rh
    sh = out["sheet"] if isinstance(out["sheet"], dict) else {}
    out["sheet"] = {"top": norm_region(sh.get("top"), n), "bottom": norm_region(sh.get("bottom"), n)}
    lay = out["layout"]
    out["layout"] = ({"align": lay.get("align") if lay.get("align") in ("left", "center", "right") else "left",
                      "width_pct": _int(lay.get("width_pct"), 15, 100, 100), "new_row": bool(lay.get("new_row"))}
                     if isinstance(lay, dict) else None)
    if out.get("kind") == "free":   # a free-cell sheet has no fixed columns: everything lives in "free"
        out["kind"], out["free"] = "free", norm_free(out["free"])
        out["columns"], out["header_groups"], out["sheet"] = [], [], {"top": norm_region(None, 0), "bottom": norm_region(None, 0)}
        out["group_keys"], out["group_key"], out["initial"]["merge"] = [], None, {}
        return out
    out["kind"], out["free"] = "grid", None
    text = {c["key"] for c in cols if c["type"] == "text"}
    wanted = group_keys(out)
    keys = [c["key"] for c in cols if c["key"] in text and c["key"] in wanted]  # unique, text columns only, column order
    out["group_keys"], out["group_key"] = keys, keys[0] if keys else None
    out["initial"]["merge"] = {k: group_spec(out, k) for k in keys}
    if keys:  # keep the older single-group fields in step with the first column
        out["initial"]["groups"], out["initial"]["rows_per_group"] = out["initial"]["merge"][keys[0]].values()
    return out


def initial_rows(cfg: dict):
    if cfg.get("kind") == "free":   # one row holds every fill-in value, keyed by "r,c"
        return [{"group": None, "data": {}}]
    ini, ks = cfg["initial"], group_keys(cfg)
    if not ks:
        return [{"group": None, "data": {}} for _ in range(int(ini["rows"]))]
    specs = {k: group_spec(cfg, k) for k in ks}
    n = max((len(sp["groups"]) * sp["rows_per_group"] for sp in specs.values()), default=0) or int(ini["rows"])
    label = lambda k, i: (lambda sp: sp["groups"][i // sp["rows_per_group"]] if i // sp["rows_per_group"] < len(sp["groups"]) else "")(specs[k])  # noqa: E731
    return [{"group": label(ks[0], i), "data": {k: label(k, i) for k in ks[1:] if label(k, i)}} for i in range(n)]


def group_value(row, ks, k):
    """The first group column lives in group_label, the others in the row data."""
    return (row.group_label or "") if k == ks[0] else str((row.data or {}).get(k, ""))


def layout(table):
    """Resolve fills, merged group cells and values once, for both Excel and PDF.
    Each group column merges independently: consecutive rows with the same label form one merged cell."""
    cfg = table.config
    keys = [c["key"] for c in cfg["columns"]]
    ks = [k for k in group_keys(cfg) if k in keys]
    gis = [keys.index(k) for k in ks]
    runs = {}  # key -> per row (run index, first row of run, span)
    for k in ks:
        r_idx, prev, res = -1, object(), []
        for r in table.rows:
            v = group_value(r, ks, k)
            first = v != prev
            if first:
                r_idx, prev = r_idx + 1, v
            res.append([r_idx, first, 0])
        for i, x in enumerate(res):
            if x[1]:
                n = 1
                while i + n < len(res) and not res[i + n][1]:
                    n += 1
                x[2] = n
        runs[k] = res
    out, within = [], 0
    for i, r in enumerate(table.rows):
        first = bool(ks) and runs[ks[0]][i][1]
        if ks:
            pal0 = cfg["groups"][runs[ks[0]][i][0] % len(cfg["groups"])]
            within = 0 if first else within + 1
            fill = pal0["band"] if within % 2 == 0 else "#FFFFFF"
        else:
            fill = cfg["body"]["band"][i % 2]
        vals = [(r.data or {}).get(k, "") for k in keys]
        vals = [("Yes" if v == CHECKED else "") if c.get("type") == "checkbox" else v for v, c in zip(vals, cfg["columns"])]
        cells = {}
        for k, gi in zip(ks, gis):
            vals[gi] = group_value(r, ks, k)
            idx, f, span = runs[k][i]
            cells[gi] = {"first": f, "span": span, "fill": cfg["groups"][idx % len(cfg["groups"])]["label"]}
        out.append({"vals": vals, "fill": fill, "first": first, "cells": cells})
    return out, gis


def _num(v):
    if isinstance(v, str) and re.fullmatch(r"-?[1-9]\d*(\.\d+)?|0|-?0\.\d+", v.strip()):
        return float(v) if "." in v else int(v)
    return v


def _hex(c):
    return c.lstrip("#").upper()


def _layout_of(t):
    l = (t.config or {}).get("layout") or {}
    return _int(l.get("width_pct"), 15, 100, 100), bool(l.get("new_row"))


def flow_rows(tables):
    """Group tables into rows the way the editor wraps them: side by side while they fit in 100%, else a new row."""
    rows, used = [], 0
    for t in tables:
        pct, new = _layout_of(t)
        if rows and not new and used + pct <= 100:
            rows[-1].append(t); used += pct
        else:
            rows.append([t]); used = pct
    return rows


def _write_design(ws, reg, r, c0, n, cfg, text=None):
    """Free-form design rows: static text with their own fill, font, borders and merges. Returns the next free row.
    text(i, j, cell) overrides the value of a cell (free-cell sheets put members' entries there)."""
    thin = Side(style="thin", color="000000")
    hidden, _ = merged_cells(reg)
    for i in range(reg["rows"]):
        ws.row_dimensions[r + i].height = reg["heights"].get(str(i), 30) * 0.75
        for j in range(n):
            d = reg["cells"].get(f"{i},{j}", {})
            cell = ws.cell(r + i, c0 + j, (text(i, j, d) if text else d.get("t")) if (i, j) not in hidden else None)
            cell.font = Font(name=cfg["font"]["name"], size=d.get("size", cfg["font"]["size"]), bold=d.get("bold", False),
                             italic=d.get("italic", False), color=_hex(d["color"]) if d.get("color") else None)
            if d.get("bg"):
                cell.fill = PatternFill("solid", fgColor=_hex(d["bg"]))
            cell.alignment = Alignment(horizontal=d.get("align", "left"), vertical="center", wrap_text=True)
            if d.get("border"):
                cell.border = Border(left=thin, right=thin, top=thin, bottom=thin)
    for r1, c1, r2, c2 in reg["merges"]:
        ws.merge_cells(start_row=r + r1, end_row=r + r2, start_column=c0 + c1, end_column=c0 + c2)
    return r + reg["rows"]


def _free_text(t):
    """Text of each cell of a free-cell sheet: fill-in cells show what the member entered, the rest show the design text."""
    vals = (t.rows[0].data if t.rows else None) or {}

    def text(i, j, d):
        if not d.get("input"):
            return d.get("t") or None
        v = str(vals.get(f"{i},{j}", ""))
        v = ("Yes" if v == CHECKED else "") if d["input"] == "checkbox" else v
        return _num(v) if v != "" else None
    return text


def _write_free_xlsx(ws, t, c0, r0):
    reg, n = t.config["free"], t.config["free"]["cols"]
    for j in range(n):
        ws.column_dimensions[ws.cell(1, c0 + j).column_letter].width = round(reg["widths"].get(str(j), 100) / 7, 1)
    _write_design(ws, reg, r0, c0, n, t.config, text=_free_text(t))
    return n


def _write_xlsx_table(ws, t, c0, r0):
    cfg = t.config
    if cfg.get("kind") == "free":
        return _write_free_xlsx(ws, t, c0, r0)
    cols, n, font = cfg["columns"], len(cfg["columns"]), cfg["font"]
    title, groups = cfg.get("title") or {}, cfg.get("header_groups") or []
    thin, thick = Side(style="thin", color="000000"), Side(style="medium", color="000000")
    box = Border(left=thick, right=thick, top=thick, bottom=thick)
    al = Alignment(horizontal=cfg["align"], vertical="center", wrap_text=True)
    col_at = lambda j: ws.cell(1, c0 + j).column_letter  # noqa: E731

    def head(r, j, text, bg, color):
        cell = ws.cell(r, c0 + j, text or None)
        cell.font = Font(name=font["name"], size=font["size"], bold=True, color=_hex(color))
        cell.fill, cell.alignment, cell.border = PatternFill("solid", fgColor=_hex(bg)), al, box

    r = r0
    for j, c in enumerate(cols):
        ws.column_dimensions[col_at(j)].width = round(c["width"] / 7, 1)
    if title.get("text"):  # merged banner across the whole table
        for j in range(n):
            head(r, j, title["text"] if j == 0 else None, title["bg"], title["color"])
        if n > 1:
            ws.merge_cells(start_row=r, end_row=r, start_column=c0, end_column=c0 + n - 1)
        ws.row_dimensions[r].height = title["height"] * 0.75
        r += 1
    r = _write_design(ws, region_of(cfg, "top"), r, c0, n, cfg)
    hdr = cfg["header"]
    covered = {j for g in groups for j in range(g["start"], g["start"] + g["span"])}
    if groups:  # upper header row; columns without a group span both header rows
        for j, c in enumerate(cols):
            st = c.get("style") or {}
            head(r, j, c["name"] if j not in covered else None, st.get("hbg", hdr["bg"]), st.get("hcolor", hdr["color"]))
        for g in groups:
            ws.cell(r, c0 + g["start"]).value = g["label"]
            if g["span"] > 1:
                ws.merge_cells(start_row=r, end_row=r, start_column=c0 + g["start"], end_column=c0 + g["start"] + g["span"] - 1)
        ws.row_dimensions[r].height = hdr["height"] * 0.75
        r += 1
    hr = r
    for j, c in enumerate(cols):
        st = c.get("style") or {}
        head(hr, j, c["name"] if (j in covered or not groups) else None, st.get("hbg", hdr["bg"]), st.get("hcolor", hdr["color"]))
        if groups and j not in covered:
            ws.merge_cells(start_row=hr - 1, end_row=hr, start_column=c0 + j, end_column=c0 + j)
    ws.row_dimensions[hr].height = hdr["height"] * 0.75
    rows, gis = layout(t)
    heights = cfg.get("row_heights") or {}
    for i, row in enumerate(rows):
        rr = hr + 1 + i
        ws.row_dimensions[rr].height = heights.get(str(i), cfg["body"]["height"]) * 0.75
        for j, v in enumerate(row["vals"]):
            g = row["cells"].get(j)  # set when this column is a merged group column
            st = cols[j].get("style") or {}
            if g and not g["first"]:
                v = None
            cell = ws.cell(rr, c0 + j, _num(v) if v != "" else None)
            cell.font = Font(name=font["name"], size=font["size"], bold=bool(g) or bool(st.get("bold")), color=_hex(st["color"]) if st.get("color") else None)
            cell.fill = PatternFill("solid", fgColor=_hex(g["fill"] if g else st.get("bg", row["fill"])))
            cell.alignment = Alignment(horizontal=st.get("align", cfg["align"]), vertical="center", wrap_text=True)
            top = thick if (row["first"] or (g and g["first"])) else thin
            cell.border = Border(left=thick if g else thin, right=thin, top=top, bottom=thin)
        for gi, g in row["cells"].items():
            if g["first"] and g["span"] > 1:
                ws.merge_cells(start_row=rr, end_row=rr + g["span"] - 1, start_column=c0 + gi, end_column=c0 + gi)
    for j in range(n):  # close the table with a heavier bottom edge
        c = ws.cell(hr + len(rows), c0 + j)
        c.border = Border(left=c.border.left, right=c.border.right, top=c.border.top, bottom=thick)
    _write_design(ws, region_of(cfg, "bottom"), hr + len(rows) + 1, c0, n, cfg)
    return n


def build_xlsx(lb, path, plot_images=None):
    """One sheet per row of the layout: a table on its own, or the tables that sit side by side placed next to each other."""
    wb = Workbook(); wb.remove(wb.active)
    for grp in flow_rows(lb.tables):
        ws = wb.create_sheet((re.sub(r"[\[\]:*?/\\]", "", " + ".join(t.name for t in grp))[:31]) or "Sheet")
        c0 = 1
        for t in grp:
            c0 += _write_xlsx_table(ws, t, c0, 1) + 1
    xlsx_plots(wb, lb, plot_images)
    wb.save(path)


def _xl_box_image(raw, name, w, h, head, pad):
    """PNG of a whole chart box for Excel: the widget name on top, the browser's picture under it (charts with no native Excel equivalent)."""
    import io
    from PIL import Image as PILImage, ImageDraw, ImageFont
    box = PILImage.new("RGB", (w, h), "white")
    d = ImageDraw.Draw(box)
    d.rectangle([0, 0, w - 1, h - 1], outline="#cbd5e1")
    try:
        font = ImageFont.load_default(size=max(10, int(head * 0.45)))
    except TypeError:   # an older Pillow has only the small built-in font
        font = ImageFont.load_default()
    d.text((pad, head // 2), name[:120], fill="black", font=font, anchor="lm")
    pic = PILImage.open(io.BytesIO(raw)).convert("RGB").resize((max(1, w - pad), max(1, h - head - pad)))
    box.paste(pic, (pad // 2, head))
    out = io.BytesIO()
    box.save(out, "PNG")
    return out.getvalue()


def xlsx_plots(wb, lb, images=None):
    """A "Plots" sheet laid out like the Plots board: every chart sits at its saved position and size (1 unit = 1 pixel of a 1000 px wide board) under its name.
    Bar, line and pie charts with one Y field are real Excel charts reading the exported values (a block of cells to the right of the board);
    other charts are the browser's picture of the same chart when one was sent."""
    from openpyxl.chart import BarChart, LineChart, PieChart, Reference
    from openpyxl.drawing.image import Image as XLImage
    from openpyxl.drawing.spreadsheet_drawing import AbsoluteAnchor
    from openpyxl.drawing.xdr import XDRPoint2D, XDRPositiveSize2D
    import io
    EMU, DATA_COL = 9525, 20
    boxes, images, ws, row = plot_boxes(lb), images or {}, None, 1
    for p in lb.plots:
        try:
            st = p.settings or {}
            b = boxes[p.id]
            img = plot_image(images[p.id]) if p.id in images else None
            spec = plot_spec(lb, p)
            native = bool(spec) and len(st.get("y_keys") or [p.y_key]) == 1 and st.get("view") != "3d" and (not img or p.kind in ("bar", "stacked_bar", "line", "pie"))
            if not native and not img:
                continue
            name, sub = plot_heading(lb, p)
            ws = ws or wb.create_sheet("Plots")
            anchor = AbsoluteAnchor(pos=XDRPoint2D(b["x"] * EMU, b["y"] * EMU), ext=XDRPositiveSize2D(b["w"] * EMU, b["h"] * EMU))
            if native:
                xn, yn, t, labels, values = spec
                ws.cell(row, DATA_COL, plot_title(p, xn, yn, t)).font = Font(bold=True)
                ws.cell(row + 1, DATA_COL, xn).font = ws.cell(row + 1, DATA_COL + 1, yn).font = Font(bold=True)
                for i, (x, y) in enumerate(zip(labels, values)):
                    ws.cell(row + 2 + i, DATA_COL, x); ws.cell(row + 2 + i, DATA_COL + 1, y)
                last = row + 1 + len(values)
                kind = _EXPORT_KIND[p.kind]
                ch = {"bar": BarChart, "line": LineChart, "pie": PieChart}[kind]()
                ttl = (st.get("title") or "").strip()
                ch.title = name if not ttl or ttl == name else f"{name}: {ttl}"
                ch.add_data(Reference(ws, min_col=DATA_COL + 1, min_row=row + 1, max_row=last), titles_from_data=True)
                ch.set_categories(Reference(ws, min_col=DATA_COL, min_row=row + 2, max_row=last))
                if kind != "pie":
                    ch.x_axis.title, ch.y_axis.title = (st.get("x_label") or xn), (st.get("y_label") or yn)
                    ch.x_axis.delete = ch.y_axis.delete = False
                    ch.legend = None
                ch.anchor = anchor
                ws.add_chart(ch)
                row += len(values) + 4
            else:
                head, pad = round(b["w"] * 0 + BOARD["HEAD"]), BOARD["PAD"]
                im = XLImage(io.BytesIO(_xl_box_image(img[0], name, b["w"], b["h"], head, pad)))
                im.anchor = anchor
                ws.add_image(im)
        except Exception:   # one plot that cannot be drawn must not stop the export
            continue
    if ws:
        ws.column_dimensions["T"].width, ws.column_dimensions["U"].width = 28, 16


def _para(txt, d, cfg):
    """A wrapping paragraph carrying the cell's own font, size, colour and alignment (free-cell sheets)."""
    bold, ital = d.get("bold"), d.get("italic")
    size = d.get("size", cfg["font"]["size"]) - 1
    stl = ParagraphStyle("c", fontName="Helvetica" + ("-BoldOblique" if bold and ital else "-Bold" if bold else "-Oblique" if ital else ""),
                         fontSize=size, leading=size * 1.2, textColor=colors.HexColor(d["color"]) if d.get("color") else colors.black,
                         alignment={"left": 0, "center": 1, "right": 2}[d.get("align", "left")])
    return Paragraph(escape(str(txt)).replace("\n", "<br/>"), stl)


def _pdf_design(reg, data, st, heights, r, n, cfg, text=None):
    """Append free-form design rows to a PDF table. Returns the next row index. text(i, j, cell) supplies free-sheet values."""
    HC = colors.HexColor
    hidden, _ = merged_cells(reg)
    for i in range(reg["rows"]):
        if text:
            data.append([("" if (i, j) in hidden else _para(text(i, j, reg["cells"].get(f"{i},{j}", {})) or "", reg["cells"].get(f"{i},{j}", {}), cfg)) for j in range(n)])
        else:
            data.append([("" if (i, j) in hidden else reg["cells"].get(f"{i},{j}", {}).get("t", "")) for j in range(n)])
        heights.append(reg["heights"].get(str(i), 30) * 0.75)
        for j in range(n):
            d = reg["cells"].get(f"{i},{j}", {})
            k = r + i
            st.append(("ALIGN", (j, k), (j, k), d.get("align", "left").upper()))
            st.append(("FONTNAME", (j, k), (j, k), "Helvetica" + ("-BoldOblique" if d.get("bold") and d.get("italic") else "-Bold" if d.get("bold") else "-Oblique" if d.get("italic") else "")))
            st.append(("FONTSIZE", (j, k), (j, k), d.get("size", cfg["font"]["size"]) - 1))
            if d.get("bg"):
                st.append(("BACKGROUND", (j, k), (j, k), HC(d["bg"])))
            if d.get("color"):
                st.append(("TEXTCOLOR", (j, k), (j, k), HC(d["color"])))
            if d.get("border"):
                st.append(("BOX", (j, k), (j, k), 0.5, colors.black))
    for r1, c1, r2, c2 in reg["merges"]:
        st.append(("SPAN", (c1, r + r1), (c2, r + r2)))
    return r + reg["rows"]


def _pdf_free(t, width):
    cfg = t.config
    reg, n = cfg["free"], cfg["free"]["cols"]
    total = sum(reg["widths"].get(str(j), 100) for j in range(n)) or 1
    data, heights, st = [], [], [("VALIGN", (0, 0), (-1, -1), "MIDDLE"), ("TOPPADDING", (0, 0), (-1, -1), 2), ("BOTTOMPADDING", (0, 0), (-1, -1), 2)]
    _pdf_design(reg, data, st, heights, 0, n, cfg, text=_free_text(t))
    return Table(data, colWidths=[reg["widths"].get(str(j), 100) / total * width for j in range(n)], rowHeights=heights, style=TableStyle(st))


def _pdf_table(t, width):
    cfg = t.config
    if cfg.get("kind") == "free":
        return _pdf_free(t, width)
    cols, n = cfg["columns"], len(cfg["columns"])
    title, groups, hdr = cfg.get("title") or {}, cfg.get("header_groups") or [], cfg["header"]
    rows, gis = layout(t)
    total = sum(c["width"] for c in cols) or 1
    widths = [c["width"] / total * width for c in cols]
    HC = colors.HexColor
    data, heights = [], []
    st = [("FONTSIZE", (0, 0), (-1, -1), cfg["font"]["size"] - 1),
          ("ALIGN", (0, 0), (-1, -1), cfg["align"].upper()), ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
          ("TOPPADDING", (0, 0), (-1, -1), 6), ("BOTTOMPADDING", (0, 0), (-1, -1), 6)]
    r = 0
    if title.get("text"):
        data.append([title["text"]] + [""] * (n - 1)); heights.append(title["height"] * 0.75)
        st += [("SPAN", (0, r), (-1, r)), ("BACKGROUND", (0, r), (-1, r), HC(title["bg"])), ("TEXTCOLOR", (0, r), (-1, r), HC(title["color"])),
               ("FONTNAME", (0, r), (-1, r), "Helvetica-Bold")]
        r += 1
    title_rows = r
    r = _pdf_design(region_of(cfg, "top"), data, st, heights, r, n, cfg)
    design_rows = r - title_rows
    top = r
    covered = {j for g in groups for j in range(g["start"], g["start"] + g["span"])}
    if groups:
        row = [("" if j in covered else c["name"]) for j, c in enumerate(cols)]
        for g in groups:
            row[g["start"]] = g["label"]
            if g["span"] > 1:
                st.append(("SPAN", (g["start"], r), (g["start"] + g["span"] - 1, r)))
        data.append(row); heights.append(None)
        r += 1
    data.append([(c["name"] if (j in covered or not groups) else "") for j, c in enumerate(cols)]); heights.append(None)
    hr = r
    if groups:
        st += [("SPAN", (j, top), (j, hr)) for j in range(n) if j not in covered]
    st += [("BACKGROUND", (0, top), (-1, hr), HC(hdr["bg"])), ("TEXTCOLOR", (0, top), (-1, hr), HC(hdr["color"])),
           ("FONTNAME", (0, top), (-1, hr), "Helvetica-Bold")]
    for j, c in enumerate(cols):
        s = c.get("style") or {}
        if s.get("hbg"):
            st.append(("BACKGROUND", (j, top), (j, hr), HC(s["hbg"])))
        if s.get("hcolor"):
            st.append(("TEXTCOLOR", (j, top), (j, hr), HC(s["hcolor"])))
    rh = cfg.get("row_heights") or {}
    for i, row in enumerate(rows):
        data.append([("" if j in row["cells"] and not row["cells"][j]["first"] else v) for j, v in enumerate(row["vals"])])
        heights.append(rh[str(i)] * 0.75 if str(i) in rh else None)
        k = hr + 1 + i
        for j, c in enumerate(cols):
            if j in gis:
                continue
            s = c.get("style") or {}
            # plain columns only, so row colour never paints over a merged group cell that spans down from above
            st.append(("BACKGROUND", (j, k), (j, k), HC(s.get("bg", row["fill"]))))
            if s.get("color"):
                st.append(("TEXTCOLOR", (j, k), (j, k), HC(s["color"])))
            if s.get("bold"):
                st.append(("FONTNAME", (j, k), (j, k), "Helvetica-Bold"))
            if s.get("align"):
                st.append(("ALIGN", (j, k), (j, k), s["align"].upper()))
        if row["first"]:
            st.append(("LINEABOVE", (0, k), (-1, k), 1.5, colors.black))
        for gi, g in row["cells"].items():
            if not g["first"]:
                continue
            st += [("BACKGROUND", (gi, k), (gi, k), HC(g["fill"])), ("FONTNAME", (gi, k), (gi, k), "Helvetica-Bold"),
                   ("LINEABOVE", (gi, k), (gi, k), 1.5, colors.black)]
            if g["span"] > 1:
                st.append(("SPAN", (gi, k), (gi, k + g["span"] - 1)))
    last = hr + len(rows)
    # gridlines and the heavy outline cover the title and the data band; design cells draw only the borders they ask for
    for a, z in ([(0, last)] if not design_rows else ([(0, title_rows - 1)] if title_rows else []) + [(top, last)]):
        st += [("GRID", (0, a), (-1, z), 0.5, colors.black), ("BOX", (0, a), (-1, z), 1.5, colors.black)]
    _pdf_design(region_of(cfg, "bottom"), data, st, heights, last + 1, n, cfg)
    return Table(data, colWidths=widths, rowHeights=heights, repeatRows=hr + 1, style=TableStyle(st))


def _pdf_place(t):
    """(width %, align, new row) the way the logbook page shows a table, including older logbooks that stored {align, width in px}.
    Used by the PDF only; the Excel export keeps flow_rows / _layout_of."""
    l = (t.config or {}).get("layout") or {}
    pct = l.get("width_pct")
    if pct is None:
        pct = 100 if l.get("align") == "full" or not l.get("width") else round(_int(l.get("width"), 0, 10**6, 1100) / 1100 * 100)
    return _int(pct, 15, 100, 100), (l.get("align") if l.get("align") in ("left", "center", "right") else "left"), bool(l.get("new_row"))


def pdf_rows(tables):
    """Group tables into the rows the logbook page shows: side by side while their widths fit in 100%, else a new row."""
    rows, used = [], 0
    for t in tables:
        pct, _, new = _pdf_place(t)
        if rows and not new and used + pct <= 100:
            rows[-1].append(t); used += pct
        else:
            rows.append([t]); used = pct
    return rows


def _chunks(tbl, width, first, rest):
    """Cut a table into pieces that each fit one page (the first piece has less room because of the headings above it); header rows repeat."""
    out, limit = [], first
    while True:
        parts = tbl.split(width, limit)
        if len(parts) < 2:
            return out + [tbl]
        out.append(parts[0]); tbl, limit = parts[1], rest


def _pdf_row(grp, title, styles, avail, gap, frame_h):
    """One layout row as a single flowable. Each table gets its page width (the page's formula: P% of the row minus its share of the gap) and
    its alignment (free space goes to the auto margins, as in the page); tables that fit side by side share the same page.
    A table taller than the page continues on the next page, still side by side with the others."""
    places = [_pdf_place(t) for t in grp]
    widths = [avail * p / 100 - gap * (1 - p / 100) for p, _, _ in places]
    free = max(0, avail - sum(widths) - gap * (len(grp) - 1))
    autos = sum((a in ("center", "right")) + (a == "center") for _, a, _ in places)
    share = free / autos if autos else 0
    head = [[Paragraph(t.name, styles["Heading3"]), Spacer(1, 4)] if len(grp) > 1 else [] for t in grp]
    first = frame_h - 140   # room left on the first page under the logbook title and the table names
    pieces = [_chunks(_pdf_table(t, w), w, first, frame_h - 30) for t, w in zip(grp, widths)]
    outer_rows = []
    for k in range(max(len(x) for x in pieces)):
        cells = []
        for i, ((_, align, _), w) in enumerate(zip(places, widths)):
            if align in ("center", "right") and share:
                cells.append("")
            cells.append(([*head[i]] if k == 0 else []) + ([pieces[i][k]] if k < len(pieces[i]) else []) or "")
            if align == "center" and share:
                cells.append("")
            if i < len(grp) - 1:
                cells.append("")
        outer_rows.append(cells)
    cols = []
    for i, ((_, align, _), w) in enumerate(zip(places, widths)):
        cols += ([share] if align in ("center", "right") and share else []) + [w] + ([share] if align == "center" and share else []) + ([gap] if i < len(grp) - 1 else [])
    outer = Table(outer_rows, colWidths=cols, hAlign="LEFT")
    outer.setStyle(TableStyle([("VALIGN", (0, 0), (-1, -1), "TOP"), ("LEFTPADDING", (0, 0), (-1, -1), 0), ("TOPPADDING", (0, 0), (-1, -1), 0),
                               ("BOTTOMPADDING", (0, 0), (-1, -1), 0), ("RIGHTPADDING", (0, 0), (-1, -1), 0)]))
    return outer


# ---------------- saved plots in the PDF ----------------
# Same rules as the Plots panel on the entry page (frontend/src/components/Plots.jsx): the values are read from the saved rows when the PDF is made.

def _plot_columns(t) -> list:
    cfg = t.config
    if cfg.get("kind") != "free":
        return [{"key": c["key"], "name": c["name"]} for c in cfg["columns"]]
    cells, first = (cfg.get("free") or {}).get("cells") or {}, {}
    for k, cell in cells.items():
        if cell.get("input"):
            r, c = (int(x) for x in k.split(","))
            first[c] = min(first.get(c, r), r)
    cols = []
    for c in sorted(first):
        head = next((cells[f"{r},{c}"]["t"] for r in range(first[c], -1, -1) if cells.get(f"{r},{c}", {}).get("t")), "")
        cols.append({"key": f"c{c}", "name": head or f"Column {c + 1}"})
    return cols


def _plot_pairs(t, xk, yk) -> list:
    if t.config.get("kind") != "free":
        gk = t.config.get("group_key")
        val = lambda r, k: r.group_label if k == gk else (r.data or {}).get(k)  # noqa: E731
        return [(val(r, xk), val(r, yk)) for r in t.rows]
    cells, data = t.config["free"]["cells"], (t.rows[0].data if t.rows else None) or {}
    cx, cy = int(xk[1:]), int(yk[1:])
    rows = sorted({int(k.split(",")[0]) for k, c in cells.items() if c.get("input") and int(k.split(",")[1]) in (cx, cy)})
    return [(data.get(f"{r},{cx}"), data.get(f"{r},{cy}")) for r in rows]


def _plot_num(v):
    if v == "true":
        return 1.0
    s = str(v if v is not None else "").replace(",", "").strip()
    try:
        n = float(s)
    except ValueError:
        return None
    return n if s and n == n and abs(n) != float("inf") else None


def plot_values(t, xk, yk, kind):
    """(labels, values) of one plot, or None when a column is gone or no row has an X value and a numeric Y value."""
    keys = {c["key"] for c in _plot_columns(t)}
    if xk not in keys or yk not in keys:
        return None
    pts = [(str(x if x is not None else "").strip(), _plot_num(y)) for x, y in _plot_pairs(t, xk, yk)]
    pts = [(x, y) for x, y in pts if x and y is not None]
    if kind != "line":   # bar and pie add up the rows that share an X value
        sums = {}
        for x, y in pts:
            sums[x] = sums.get(x, 0) + y
        pts = [(x, y) for x, y in sums.items() if kind != "pie" or y > 0]
    return ([x for x, _ in pts], [y for _, y in pts]) if pts else None


_EXPORT_KIND = {"bar": "bar", "stacked_bar": "bar", "line": "line", "scatter": "line", "area": "line", "pie": "pie"}   # histogram, heatmap, bubble and box plots stay on screen only


def plot_title(p, xn, yn, t):
    name = ((getattr(p, "settings", None) or {}).get("name") or "").strip()
    return f"{name} - {t.name} ({p.kind})" if name else f"{yn} by {xn} - {t.name} ({p.kind})"


def plot_spec(lb, p):
    """(x name, y name, table, labels, values) for a saved plot, or None when it cannot be drawn (table or column gone, or no valid rows)."""
    t = next((x for x in lb.tables if x.id == p.table_id), None)
    kind = _EXPORT_KIND.get(p.kind)
    if not t or not kind or p.x_key == p.y_key:
        return None
    names = {c["key"]: c["name"] for c in _plot_columns(t)}
    data = plot_values(t, p.x_key, p.y_key, kind)
    return (names[p.x_key], names[p.y_key], t, *data) if data else None


_PLOT_COLORS = ["#4472C4", "#B8661B", "#1b6b3a", "#a32626", "#6a4c93", "#2a8fa8", "#8a8a2a", "#c2549a"]


def plot_drawing(kind, labels, values, xname="", yname="", width=700, height=225):
    from reportlab.graphics.charts.barcharts import VerticalBarChart
    from reportlab.graphics.charts.legends import Legend
    from reportlab.graphics.charts.linecharts import HorizontalLineChart
    from reportlab.graphics.charts.piecharts import Pie
    from reportlab.graphics.charts.textlabels import Label
    from reportlab.graphics.shapes import Drawing, String
    d = Drawing(width, height)
    if kind == "pie":
        pie, total = Pie(), sum(values)
        pie.x, pie.y, pie.width, pie.height = 20, 15, height - 30, height - 30
        pie.data = values
        for i in range(len(values)):
            pie.slices[i].fillColor = colors.HexColor(_PLOT_COLORS[i % len(_PLOT_COLORS)])
            pie.slices[i].strokeColor = colors.white
        d.add(pie)
        lg = Legend()
        lg.x, lg.y, lg.alignment, lg.fontSize, lg.columnMaximum = 310, height - 20, "right", 8, 14
        lg.colorNamePairs = [(colors.HexColor(_PLOT_COLORS[i % len(_PLOT_COLORS)]), f"{labels[i][:30]}: {values[i]:g} ({values[i] / total * 100:.1f}%)") for i in range(len(values))]
        d.add(lg)
        return d
    ch = VerticalBarChart() if kind == "bar" else HorizontalLineChart()
    ch.x, ch.y, ch.width, ch.height = 62, 70, width - 82, height - 85
    ch.data = [values]
    ch.categoryAxis.categoryNames = [x[:18] for x in labels]
    ch.categoryAxis.labels.angle, ch.categoryAxis.labels.boxAnchor = 40, "ne"
    ch.categoryAxis.labels.fontSize = ch.valueAxis.labels.fontSize = 7
    ch.valueAxis.valueMin = min(0, min(values))
    if kind == "bar":
        ch.bars[0].fillColor = colors.HexColor(_PLOT_COLORS[0])
    else:
        ch.lines[0].strokeColor, ch.lines[0].strokeWidth = colors.HexColor(_PLOT_COLORS[0]), 1.5
        ch.lines[0].symbol = None
    d.add(ch)
    d.add(String(ch.x + ch.width / 2, 6, xname[:60], fontSize=9, textAnchor="middle"))   # X-axis title: the selected X column
    ylab = Label(); ylab.setOrigin(12, ch.y + ch.height / 2); ylab.angle = 90; ylab.setText(yname[:60]); ylab.fontSize = 9   # Y-axis title: the selected Y column
    d.add(ylab)
    return d


# ---- the Plots board: each chart is a box {x, y, w, h} in units of 1/1000 of the board width (same rules as frontend/src/components/chartModel.js)
BOARD = {"W": 1000, "HEAD": 30, "PAD": 8, "MIN_W": 200, "MIN_H": 180, "MAX_H": 600, "GAP": 20}


def plot_pos(p):
    """A checked box, or None when p is not one."""
    if not isinstance(p, dict):
        return None
    try:
        x, y, w, h = (round(float(p[k])) for k in "xywh")
    except (KeyError, TypeError, ValueError, OverflowError):
        return None
    w = max(BOARD["MIN_W"], min(BOARD["W"], w))
    return {"x": max(0, min(BOARD["W"] - w, x)), "y": max(0, min(20000, y)), "w": w, "h": max(BOARD["MIN_H"], min(BOARD["MAX_H"], h))}


def plot_boxes(lb) -> dict:
    """{plot id: box}. Plots without a saved box flow into two columns under the placed ones, exactly as on screen."""
    out, loose = {}, []
    for p in lb.plots:
        b = plot_pos((p.settings or {}).get("pos"))
        if b:
            out[p.id] = b
        else:
            loose.append(p)
    y0 = max((b["y"] + b["h"] for b in out.values()), default=-BOARD["GAP"]) + BOARD["GAP"]
    cols, half = [y0, y0], (BOARD["W"] - BOARD["GAP"]) // 2
    for p in loose:
        c = 1 if cols[1] < cols[0] else 0
        try:
            px = int((p.settings or {}).get("height") or 340)
        except (TypeError, ValueError):
            px = 340
        h = max(BOARD["MIN_H"], min(BOARD["MAX_H"], round(px / 1.2) + BOARD["HEAD"] + BOARD["PAD"]))
        out[p.id] = {"x": half + BOARD["GAP"] if c else 0, "y": cols[c], "w": half, "h": h}
        cols[c] += h + BOARD["GAP"]
    return out


def plot_image(data_url, max_bytes=8_000_000):
    """(png bytes, width, height) from a data URL made by the browser, or None when it is not a sane PNG."""
    import base64, io
    from PIL import Image as PILImage
    try:
        head, _, b64 = str(data_url).partition(",")
        if head != "data:image/png;base64" or len(b64) > max_bytes * 4 // 3 + 8:
            return None
        raw = base64.b64decode(b64, validate=True)
        im = PILImage.open(io.BytesIO(raw))
        im.verify()
        w, h = im.size
        return (raw, w, h) if 0 < w <= 8000 and 0 < h <= 8000 and im.format == "PNG" else None
    except Exception:
        return None


def plot_heading(lb, p):
    """Name of a saved plot for the PDF: its widget name, else 'Y by X - table (type)'."""
    t = next((x for x in lb.tables if x.id == p.table_id), None)
    st = getattr(p, "settings", None) or {}
    name = (st.get("name") or "").strip()
    names = {c["key"]: c["name"] for c in _plot_columns(t)} if t else {}
    ys = ", ".join(names.get(k, k) for k in (st.get("y_keys") or [p.y_key]))
    by = f" by {names.get(p.x_key, p.x_key)}" if p.x_key else ""
    kind = p.kind.replace("_", " ")
    return name or f"{ys}{by}", f"{t.name if t else 'Table removed'} - {kind}"


def plot_items(lb, images=None):
    """What can be drawn for each saved plot, in board order: dicts with the box, the widget name and either the browser's picture or a native drawing."""
    images, boxes, out = images or {}, plot_boxes(lb), []
    for p in lb.plots:
        try:
            img = plot_image(images[p.id]) if p.id in images else None
            spec = None if img else plot_spec(lb, p)
            if not img and not spec:
                continue
            name, sub = plot_heading(lb, p)
            out.append({"plot": p, "box": boxes[p.id], "name": name, "tag": sub, "img": img, "spec": spec})
        except Exception:   # one plot that cannot be drawn must not stop the export
            continue
    return sorted(out, key=lambda i: (i["box"]["y"], i["box"]["x"]))


class _PlotBoard(Flowable):
    """One page of the Plots board: every chart box at its saved position and size (scaled to the page width), with its name on top and its plot inside."""

    def __init__(self, items, top):
        super().__init__()
        self.items, self.top = items, top
        self.units_high = max(i["box"]["y"] + i["box"]["h"] for i in items) - top

    def wrap(self, aw, ah):
        self.k = aw / BOARD["W"]
        self.width, self.height = aw, self.units_high * self.k
        return self.width, self.height

    def draw(self):
        import io
        from reportlab.graphics import renderPDF
        from reportlab.lib.utils import ImageReader
        from reportlab.pdfbase.pdfmetrics import stringWidth
        c, k, H = self.canv, self.k, self.height
        fit = lambda text, font, size, room: text if stringWidth(text, font, size) <= room else next((text[:n] + "..." for n in range(len(text), 0, -1) if stringWidth(text[:n] + "...", font, size) <= room), "")  # noqa: E731
        for it in self.items:
            b = it["box"]
            x, w, h = b["x"] * k, b["w"] * k, b["h"] * k
            yb = H - (b["y"] - self.top + b["h"]) * k
            head, pad = BOARD["HEAD"] * k, BOARD["PAD"] * k
            c.setStrokeColor(colors.HexColor("#cbd5e1")); c.setFillColor(colors.white)
            c.roundRect(x, yb, w, h, 4, stroke=1, fill=1)
            tag = fit(it["tag"], "Helvetica", 7, w * 0.4)
            c.setFillColor(colors.HexColor("#64748b")); c.setFont("Helvetica", 7)
            c.drawRightString(x + w - pad, yb + h - head * 0.62, tag)
            c.setFillColor(colors.black); c.setFont("Helvetica-Bold", 9)
            c.drawString(x + pad, yb + h - head * 0.62, fit(it["name"], "Helvetica-Bold", 9, w - 3 * pad - stringWidth(tag, "Helvetica", 7)))
            bx, by, bw, bh = x + pad / 2, yb + pad / 2, w - pad, h - head - pad   # the plot area: the same box the browser drew its picture for
            if it["img"]:
                c.drawImage(ImageReader(io.BytesIO(it["img"][0])), bx, by, bw, bh)
            else:
                xn, yn, t, labels, values = it["spec"]
                renderPDF.draw(plot_drawing(_EXPORT_KIND[it["plot"].kind], labels, values, xn, yn, width=bw, height=bh), c, bx, by)


def pdf_plots(lb, styles, images=None, frame=(794, 539)) -> list:
    """The Plots pages of the PDF: the on-screen board (positions, sizes, names), one page after another when it is taller than a page.
    A chart's picture is the browser's Plotly rendering when given, so every chart type appears; without one only bar, line, pie, scatter and area are drawn here.
    A chart is never split across pages."""
    from reportlab.platypus import KeepTogether
    items = plot_items(lb, images)
    if not items:
        return []
    budget = (frame[1] - 40) / (frame[0] / BOARD["W"])   # units of height that fit under the page heading
    pages, cur, top = [], [], 0
    for it in items:
        b = it["box"]
        if cur and b["y"] + b["h"] - top > budget:
            pages.append((cur, top)); cur = []
        if not cur:
            top = b["y"]
        cur.append(it)
    pages.append((cur, top))
    out = []
    for n, (its, t0) in enumerate(pages):
        title = f"{escape(lb.title)} - Plots" + (f" ({n + 1}/{len(pages)})" if len(pages) > 1 else "")
        out += [PageBreak(), KeepTogether([Paragraph(title, styles["Heading2"]), Spacer(1, 6), _PlotBoard(its, t0)])]
    return out


def build_pdf(lb, path, plot_images=None):
    styles = getSampleStyleSheet()
    doc = SimpleDocTemplate(path, pagesize=landscape(A4), leftMargin=24, rightMargin=24, topMargin=28, bottomMargin=28)
    avail, gap, story = landscape(A4)[0] - 48, 12, []
    for n, grp in enumerate(pdf_rows(lb.tables)):  # a page per layout row; tables that sit side by side share it
        if n:
            story.append(PageBreak())
        story += [Paragraph(f"{lb.title} - {grp[0].name}" if len(grp) == 1 else lb.title, styles["Heading2"]), Spacer(1, 8)]
        if len(grp) == 1 and _pdf_place(grp[0])[0] == 100:
            story.append(_pdf_table(grp[0], avail))
        else:
            story.append(_pdf_row(grp, lb.title, styles, avail, gap, landscape(A4)[1] - 56))
    story += pdf_plots(lb, styles, plot_images, (avail, landscape(A4)[1] - 56))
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


def tesseract():
    """pytesseract configured from TESSERACT_CMD in .env (or PATH when it is empty). Every OCR call goes through here, including background scan jobs."""
    import pytesseract
    from .core import settings
    cmd = (settings.TESSERACT_CMD or "").strip().strip('"')
    if cmd:
        if not os.path.isfile(cmd):
            raise RuntimeError(f"TESSERACT_CMD points to a file that does not exist: {cmd}")
        pytesseract.pytesseract.tesseract_cmd = cmd
    return pytesseract


def ocr_image(img):
    pytesseract = tesseract()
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
