// Pure grid logic for the template canvas (free-form design cells above and below the data band).
// A region is { rows, cells: {"r,c": {t, bg, color, bold, italic, size, align, border}}, merges: [[r1,c1,r2,c2]], heights: {row: px} }.
// Every function returns a new region and never mutates its input.

export const EMPTY = { rows: 0, cells: {}, merges: [], heights: {} };
export const DEFAULT_ROW = 30;
export const key = (r, c) => `${r},${c}`;
export const regionOf = (cfg, name) => ({ ...EMPTY, ...(cfg.sheet?.[name] || {}) });
export const withRegion = (cfg, name, reg) => ({ sheet: { top: regionOf(cfg, "top"), bottom: regionOf(cfg, "bottom"), [name]: reg } });

export const rect = (a, b) => ({ r1: Math.min(a.r, b.r), c1: Math.min(a.c, b.c), r2: Math.max(a.r, b.r), c2: Math.max(a.c, b.c) });
const hits = (m, q) => m[0] <= q.r2 && m[2] >= q.r1 && m[1] <= q.c2 && m[3] >= q.c1;

/** Grow a selection until it fully contains every merged cell it touches, as Excel does. */
export function expand(reg, q) {
  let cur = { ...q }, changed = true;
  while (changed) {
    changed = false;
    for (const m of reg.merges) {
      if (hits(m, cur) && (m[0] < cur.r1 || m[1] < cur.c1 || m[2] > cur.r2 || m[3] > cur.c2)) {
        cur = { r1: Math.min(cur.r1, m[0]), c1: Math.min(cur.c1, m[1]), r2: Math.max(cur.r2, m[2]), c2: Math.max(cur.c2, m[3]) };
        changed = true;
      }
    }
  }
  return cur;
}

function eachCell(q, fn) { for (let r = q.r1; r <= q.r2; r++) for (let c = q.c1; c <= q.c2; c++) fn(r, c); }
const tidy = (cell) => (Object.keys(cell).length ? cell : null);

export function setText(reg, r, c, t) {
  const cells = { ...reg.cells }, cell = { ...(cells[key(r, c)] || {}) };
  if (t) cell.t = t; else delete cell.t;
  const out = tidy(cell); if (out) cells[key(r, c)] = out; else delete cells[key(r, c)];
  return { ...reg, cells };
}

/** Apply a format patch to every cell of the selection; a null/false/"" value removes that property. */
export function format(reg, q, patch) {
  const cells = { ...reg.cells };
  eachCell(expand(reg, q), (r, c) => {
    const cell = { ...(cells[key(r, c)] || {}), ...patch };
    for (const k of Object.keys(cell)) if (cell[k] === null || cell[k] === false || cell[k] === "" || cell[k] === undefined) delete cell[k];
    const out = tidy(cell); if (out) cells[key(r, c)] = out; else delete cells[key(r, c)];
  });
  return { ...reg, cells };
}

export function clearText(reg, q) {
  let out = reg;
  eachCell(expand(reg, q), (r, c) => { if (out.cells[key(r, c)]?.t) out = setText(out, r, c, ""); });
  return out;
}

/** Merge the selection into one cell. The first non-empty text (reading order) is kept in the top-left cell. */
export function merge(reg, q) {
  const area = expand(reg, q);
  if (area.r1 === area.r2 && area.c1 === area.c2) return reg;
  let text = "";
  eachCell(area, (r, c) => { if (!text) text = reg.cells[key(r, c)]?.t || ""; });
  let out = { ...reg, merges: reg.merges.filter((m) => !hits(m, area)) };
  eachCell(area, (r, c) => { out = setText(out, r, c, r === area.r1 && c === area.c1 ? text : ""); });
  return { ...out, merges: [...out.merges, [area.r1, area.c1, area.r2, area.c2]] };
}

export const unmerge = (reg, q) => ({ ...reg, merges: reg.merges.filter((m) => !hits(m, q)) });
export const mergeAt = (reg, r, c) => reg.merges.find((m) => r >= m[0] && r <= m[2] && c >= m[1] && c <= m[3]);

/** Row-by-row layout for rendering: merged cells appear once with rowSpan/colSpan, covered cells are left out. */
export function layoutRegion(reg, ncols) {
  const hidden = new Set(), spans = {};
  for (const [r1, c1, r2, c2] of reg.merges) {
    spans[key(r1, c1)] = [r2 - r1 + 1, c2 - c1 + 1];
    for (let r = r1; r <= r2; r++) for (let c = c1; c <= c2; c++) if (r !== r1 || c !== c1) hidden.add(key(r, c));
  }
  return Array.from({ length: reg.rows }, (_, r) => ({
    r, height: reg.heights[r] ?? DEFAULT_ROW,
    cells: Array.from({ length: ncols }, (_, c) => c).filter((c) => !hidden.has(key(r, c))).map((c) => {
      const [rowSpan, colSpan] = spans[key(r, c)] || [1, 1];
      return { r, c, rowSpan, colSpan, cell: reg.cells[key(r, c)] || {} };
    }),
  }));
}

// ---- inserting and deleting rows / columns. `axis` 0 = rows, 1 = columns.
function shiftKeys(map, axis, at, by) {
  const out = {};
  for (const [k, v] of Object.entries(map)) {
    const p = k.split(",").map(Number);
    if (p[axis] >= at) p[axis] += by;
    out[p.join(",")] = v;
  }
  return out;
}

// Sizes live in `heights` (rows) and `widths` (columns, free sheets only), keyed by index.
const shiftSizes = (map, at) => Object.fromEntries(Object.entries(map).map(([k, v]) => [Number(k) >= at ? Number(k) + 1 : k, v]));
const dropSize = (map, at) => Object.fromEntries(Object.entries(map).filter(([k]) => Number(k) !== at).map(([k, v]) => [Number(k) > at ? Number(k) - 1 : k, v]));
const sizeKey = (axis) => (axis === 0 ? "heights" : "widths");
const count = (reg, axis, by) => (axis === 0 ? { rows: reg.rows + by } : reg.cols != null ? { cols: reg.cols + by } : {});

function insertAt(reg, axis, at) {
  const merges = reg.merges.map((m) => {
    const lo = m[axis], hi = m[axis + 2], n = [...m];
    if (lo >= at) { n[axis] += 1; n[axis + 2] += 1; } else if (hi >= at) n[axis + 2] += 1; // inserted inside a merge: it grows
    return n;
  });
  const sk = sizeKey(axis);
  return { ...reg, ...count(reg, axis, 1), cells: shiftKeys(reg.cells, axis, at, 1), merges, ...(reg[sk] ? { [sk]: shiftSizes(reg[sk], at) } : {}) };
}

function removeAt(reg, axis, at) {
  const cells = {};
  for (const [k, v] of Object.entries(reg.cells)) {
    const p = k.split(",").map(Number);
    if (p[axis] === at) continue;
    if (p[axis] > at) p[axis] -= 1;
    cells[p.join(",")] = v;
  }
  const merges = reg.merges.map((m) => {
    const n = [...m];
    if (n[axis] > at) { n[axis] -= 1; n[axis + 2] -= 1; } else if (n[axis + 2] >= at) n[axis + 2] -= 1;
    return n;
  }).filter((m) => (m[2] - m[0] + 1) * (m[3] - m[1] + 1) > 1 && m[axis + 2] >= m[axis]);
  const sk = sizeKey(axis);
  return { ...reg, ...count(reg, axis, -1), cells, merges, ...(reg[sk] ? { [sk]: dropSize(reg[sk], at) } : {}) };
}

/** Insert a copy of row/column `at` at position `to` (after it by default): cells, formatting, size and merges that sit inside that one row/column. */
function duplicateAt(reg, axis, at, to = at + 1) {
  const out = insertAt(reg, axis, to), cells = { ...out.cells };
  for (const [k, v] of Object.entries(reg.cells)) {
    const p = k.split(",").map(Number);
    if (p[axis] !== at) continue;
    p[axis] = to;
    if (!out.merges.some((m) => p[0] >= m[0] && p[0] <= m[2] && p[1] >= m[1] && p[1] <= m[3])) cells[p.join(",")] = structuredClone(v);
  }
  const copies = reg.merges.filter((m) => m[axis] === at && m[axis + 2] === at).map((m) => { const n = [...m]; n[axis] = to; n[axis + 2] = to; return n; });
  const sk = sizeKey(axis), size = reg[sk]?.[at];
  return { ...out, cells, merges: [...out.merges, ...copies], ...(size != null ? { [sk]: { ...out[sk], [to]: size } } : {}) };
}

export const insertRow = (reg, at) => insertAt(reg, 0, at);
export const deleteRow = (reg, at) => removeAt(reg, 0, at);
export const insertCol = (reg, at) => insertAt(reg, 1, at);
export const deleteCol = (reg, at) => removeAt(reg, 1, at);
export const duplicateRow = (reg, at, to) => duplicateAt(reg, 0, at, to);
export const duplicateCol = (reg, at, to) => duplicateAt(reg, 1, at, to);
export const setHeight = (reg, r, h) => ({ ...reg, heights: { ...reg.heights, [r]: Math.max(14, Math.round(h)) } });
export const setWidth = (reg, c, w) => ({ ...reg, widths: { ...reg.widths, [c]: Math.max(30, Math.round(w)) } });

// ---- free-cell sheets: the whole table is one region with its own column count and widths.
export const DEFAULT_COL = 100;
export const FREE_ROWS = 20, FREE_COLS = 8;
export const freeOf = (cfg) => ({ rows: FREE_ROWS, cols: FREE_COLS, cells: {}, merges: [], heights: {}, widths: {}, ...(cfg.free || {}) });
export const emptyFree = () => ({ rows: FREE_ROWS, cols: FREE_COLS, cells: {}, merges: [], heights: {}, widths: {} });
/** Fill-in cells that are really visible (not hidden under a merge): { "r,c": cell }. */
export function freeInputs(reg) {
  const hidden = new Set();
  for (const [r1, c1, r2, c2] of reg.merges) for (let r = r1; r <= r2; r++) for (let c = c1; c <= c2; c++) if (r !== r1 || c !== c1) hidden.add(key(r, c));
  return Object.fromEntries(Object.entries(reg.cells).filter(([k, c]) => c.input && !hidden.has(k)));
}

// ---- copy / paste of a block of cells (text + formatting inside the app, plain tab-separated text with other programs)
export const copyGrid = (reg, q) => Array.from({ length: q.r2 - q.r1 + 1 }, (_, i) => Array.from({ length: q.c2 - q.c1 + 1 }, (_, j) => structuredClone(reg.cells[key(q.r1 + i, q.c1 + j)] || {})));
export const gridText = (grid) => grid.map((row) => row.map((c) => (c.t || "").replace(/[\t\r\n]+/g, " ")).join("\t")).join("\n");
export const parseText = (text) => text.replace(/\r/g, "").replace(/\n$/, "").split("\n").map((line) => line.split("\t").map((t) => (t ? { t } : {})));
export function pasteGrid(reg, r, c, grid, withFormat) {
  const cells = { ...reg.cells }, hidden = new Set();
  for (const [r1, c1, r2, c2] of reg.merges) for (let a = r1; a <= r2; a++) for (let b = c1; b <= c2; b++) if (a !== r1 || b !== c1) hidden.add(key(a, b));
  const ncols = reg.cols ?? Infinity;
  grid.forEach((row, i) => row.forEach((cell, j) => {
    const rr = r + i, cc = c + j, k = key(rr, cc);
    if (rr >= reg.rows || cc >= ncols || hidden.has(k)) return;
    let next = withFormat ? { ...cell } : { ...(cells[k] || {}) };
    if (!withFormat) { if (cell.t) next.t = cell.t; else delete next.t; }
    next = tidy(next); if (next) cells[k] = next; else delete cells[k];
  }));
  return { ...reg, cells };
}

// ---- growing a free sheet while members use it: rows and columns are only ever appended, so existing entries (keyed by "r,c") never move.
const lastInputLine = (reg, axis) => Math.max(-1, ...Object.keys(freeInputs(reg)).map((k) => Number(k.split(",")[axis])));
const hiddenCells = (reg) => {
  const h = new Set();
  for (const [r1, c1, r2, c2] of reg.merges) for (let r = r1; r <= r2; r++) for (let c = c1; c <= c2; c++) if (r !== r1 || c !== c1) h.add(key(r, c));
  return h;
};
/** A new row at the bottom that looks like the last row members fill in: same cells, fill-in types, formatting and height. */
export function appendRow(reg) {
  const src = lastInputLine(reg, 0);
  return duplicateRow(reg, src >= 0 ? src : reg.rows - 1, reg.rows);
}
/** A new column at the right that looks like the last column members fill in. `name` becomes its header; `type`/`options` set its fill-in cells. */
export function appendCol(reg, { name, type = "text", options = [], width }) {
  const inputs = freeInputs(reg), src = lastInputLine(reg, 1) >= 0 ? lastInputLine(reg, 1) : reg.cols - 1, at = reg.cols, hidden = hiddenCells(reg);
  let out = duplicateCol(reg, src, at);
  const isHead = (r) => { const c = reg.cells[key(r, src)]; return c?.t && !c.input && !hidden.has(key(r, src)); };
  const rowsOfInput = Object.keys(inputs).filter((k) => Number(k.split(",")[1]) === src).map((k) => Number(k.split(",")[0]));
  let head = Array.from({ length: reg.rows }, (_, r) => r).find(isHead);
  if (head === undefined) head = rowsOfInput.length ? Math.max(0, Math.min(...rowsOfInput) - 1) : 0;
  const cells = { ...out.cells };
  for (let r = 0; r < reg.rows; r++) {
    const k = key(r, at); let cell = cells[k] ? { ...cells[k] } : null;
    if (cell) { delete cell.t; if (cell.input) { cell.input = type; if (type === "dropdown") cell.options = options; else delete cell.options; } }
    if (!rowsOfInput.length && r > head && !hidden.has(key(r, src))) cell = { ...(cell || {}), input: type, ...(type === "dropdown" ? { options } : {}) };   // a sheet with no fill-in cells yet
    if (r === head) cell = { ...(cell || {}), t: name };
    if (cell && Object.keys(cell).length) cells[k] = cell; else delete cells[k];
  }
  if (head < reg.rows && cells[key(head, at)]?.input) cells[key(head, at)] = { ...cells[key(head, at)], t: name };   // header row is itself a fill-in row: the name is its hint
  return setWidth({ ...out, cells }, at, width || reg.widths?.[src] || DEFAULT_COL);
}
