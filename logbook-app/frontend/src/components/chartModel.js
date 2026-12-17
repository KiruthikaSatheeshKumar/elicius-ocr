// Data and figure building shared by every chart of the app (Plots in a logbook, Insights results). No drawing here: buildFigure returns Plotly { data, layout }.
// A dataset is { fields: [{ key, name }], records: [{ [key]: value }] }; a chart config says which fields go on which axis.

export const PALETTE = ["#4472C4", "#B8661B", "#1b6b3a", "#a32626", "#6a4c93", "#2a8fa8", "#8a8a2a", "#c2549a"];
const FONT = { family: "Poppins, system-ui, sans-serif", size: 12, color: "#1e293b" };

/** multi: several Y fields allowed; noX: no X field is used; d3: has a 3D view (needs two Y fields). */
export const KINDS = [
  { value: "line", label: "Line", multi: true, d3: true },
  { value: "bar", label: "Bar", multi: true },
  { value: "stacked_bar", label: "Stacked Bar", multi: true },
  { value: "scatter", label: "Scatter", multi: true, d3: true },
  { value: "area", label: "Area", multi: true },
  { value: "pie", label: "Pie" },
  { value: "histogram", label: "Histogram", multi: true, noX: true },
  { value: "heatmap", label: "Heatmap", multi: true, d3: true },
  { value: "bubble", label: "Bubble", multi: true, d3: true },
  { value: "box", label: "Box Plot", multi: true },
];
export const kindOf = (v) => KINDS.find((k) => k.value === v);
export const can3d = (kind, nY) => !!kindOf(kind)?.d3 && nY >= 2;
export const KIND_HINT = { bubble: "Y1 is the height, Y2 the bubble size (3D: Y1 and Y2 are the two axes, Y3 the size).", heatmap: "Each Y field is a row; cells add up its values per X value.", histogram: "Counts the values of each Y field; no X field.", pie: "Adds up the Y values per X value.", box: "Spread of each Y field per X value." };

export const num = (v) => { if (v === "true") return 1; const s = String(v ?? "").replace(/,/g, "").trim(), n = Number(s); return s !== "" && Number.isFinite(n) ? n : null; };

// ---- datasets
/** Fields of a logbook table: its columns, or for a free sheet its fill-in columns (key "c<index>", header text above the first fill-in cell). */
export function columnsOf(t) {
  if (t.config.kind !== "free") return t.config.columns.map((c) => ({ key: c.key, name: c.name }));
  const cells = t.config.free?.cells || {}, first = {};
  for (const [k, cell] of Object.entries(cells)) { if (cell.input) { const [r, c] = k.split(",").map(Number); first[c] = Math.min(first[c] ?? Infinity, r); } }
  return Object.keys(first).map(Number).sort((a, b) => a - b).map((c) => {
    let head = ""; for (let r = first[c]; r >= 0 && !head; r--) head = cells[`${r},${c}`]?.t || "";
    return { key: `c${c}`, name: head || `Column ${c + 1}` };
  });
}
/** The saved rows of a table as records. A free sheet's fill-in cells of one row make one record. */
export function datasetOfTable(t) {
  const fields = columnsOf(t);
  if (t.config.kind !== "free") {
    const gk = t.config.group_key;
    return { fields, records: t.rows.map((r) => Object.fromEntries(fields.map((f) => [f.key, f.key === gk ? r.group : r.data?.[f.key]]))) };
  }
  const cells = t.config.free?.cells || {}, data = t.rows[0]?.data || {}, byRow = {};
  for (const [k, cell] of Object.entries(cells)) { if (cell.input) { const [r, c] = k.split(",").map(Number); (byRow[r] ||= {})[`c${c}`] = data[k]; } }
  return { fields, records: Object.keys(byRow).map(Number).sort((a, b) => a - b).map((r) => byRow[r]) };
}
/** An Insights chart result ({ labels, series }) as a dataset: field "__x" is the category, "s<i>" the series. */
export function datasetOfResult(chart) {
  return { fields: [{ key: "__x", name: "Category" }, ...chart.series.map((s, i) => ({ key: `s${i}`, name: s.name }))],
    records: chart.labels.map((l, i) => ({ __x: l, ...Object.fromEntries(chart.series.map((s, k) => [`s${k}`, s.values[i]])) })) };
}

// ---- configs
export const defaultConfig = (patch = {}) => ({ name: "", kind: "bar", view: "2d", table_id: null, x_key: "", y_keys: [], title: "", x_label: "", y_label: "", legend: true, grid: true, colors: [], height: 340, ...patch });
/** A saved plot (API shape) as a config; plots saved before chart settings existed use the defaults. */
export function configOfPlot(p) {
  const s = p.settings || {};
  return defaultConfig({ ...s, kind: p.kind, table_id: p.table_id, x_key: p.x_key, y_keys: s.y_keys?.length ? s.y_keys : [p.y_key] });
}
// ---- board: where each saved chart sits. Positions are in units of 1/1000 of the board width (x, y, w, h), so a layout looks the same at any screen width and in the PDF and Excel exports.
export const BOARD = { W: 1000, HEAD: 30, PAD: 8, MIN_W: 200, MIN_H: 180, MAX_H: 600, GAP: 20, SNAP: 10 };
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
/** Box height in units for a chart area of this many pixels (about 1.2 px per unit). */
export const unitsOfHeight = (px) => clamp(Math.round((Number(px) || 340) / 1.2) + BOARD.HEAD + BOARD.PAD, BOARD.MIN_H, BOARD.MAX_H);
export function validPos(p) {
  if (!p || typeof p !== "object") return null;
  const [x, y, w, h] = ["x", "y", "w", "h"].map((k) => Math.round(Number(p[k])));
  if ([x, y, w, h].some((v) => !Number.isFinite(v))) return null;
  const ww = clamp(w, BOARD.MIN_W, BOARD.W);
  return { x: clamp(x, 0, BOARD.W - ww), y: clamp(y, 0, 20000), w: ww, h: clamp(h, BOARD.MIN_H, BOARD.MAX_H) };
}
export const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
export const boardBottom = (list) => list.reduce((m, p) => Math.max(m, p.y + p.h), 0);
/** { [plot id]: pos } for saved plots (API shape). A plot without a saved position is flowed into two columns below the positioned ones (the server does the same for the exports). */
export function boardLayout(plots) {
  const out = {}, loose = [];
  for (const p of plots) { const v = validPos(p.settings?.pos); if (v) out[p.id] = v; else loose.push(p); }
  const y0 = Object.keys(out).length ? boardBottom(Object.values(out)) + BOARD.GAP : 0, cols = [y0, y0], half = (BOARD.W - BOARD.GAP) / 2;
  for (const p of loose) {
    const c = cols[1] < cols[0] ? 1 : 0, h = unitsOfHeight(p.settings?.height);
    out[p.id] = { x: c ? half + BOARD.GAP : 0, y: cols[c], w: half, h }; cols[c] += h + BOARD.GAP;
  }
  return out;
}
/** Position for a new chart: left column, under everything. */
export const nextPos = (layout, height) => ({ x: 0, y: Object.keys(layout).length ? boardBottom(Object.values(layout)) + BOARD.GAP : 0, w: (BOARD.W - BOARD.GAP) / 2, h: unitsOfHeight(height) });

export const plotBody = (c) => ({ table_id: c.table_id, x_key: kindOf(c.kind)?.noX ? "" : c.x_key, y_key: c.y_keys[0], kind: c.kind,
  settings: { name: c.name, y_keys: c.y_keys, title: c.title, x_label: c.x_label, y_label: c.y_label, legend: c.legend, grid: c.grid, colors: c.colors, height: c.height, view: c.view, ...(c.pos ? { pos: c.pos } : {}) } });
export const chartName = (c, ds) => c.name || `${c.y_keys.map((k) => ds.fields.find((f) => f.key === k)?.name ?? "?").join(", ")}${kindOf(c.kind)?.noX ? "" : ` by ${ds.fields.find((f) => f.key === c.x_key)?.name ?? "?"}`}`;

// ---- figure
const sumBy = (pts) => { const m = new Map(); for (const [x, y] of pts) m.set(x, (m.get(x) || 0) + y); return m; };

/** { data, layout } for a config over a dataset, or { error } / { empty } when it cannot be drawn. */
export function buildFigure(cfg, ds) {
  const def = kindOf(cfg.kind), ys = (cfg.y_keys || []).filter(Boolean), xk = cfg.x_key, name = (k) => ds.fields.find((f) => f.key === k)?.name ?? k;
  if (!def) return { error: "Choose a chart type." };
  if (!ys.length) return { error: "Choose a Y-axis field." };
  if (!def.noX && !xk) return { error: "Choose an X-axis field." };
  if (xk && ys.includes(xk)) return { error: "X and Y must be different fields." };
  if (!ds.fields.some((f) => f.key === ys[0]) || (!def.noX && !ds.fields.some((f) => f.key === xk))) return { error: "A selected field is no longer in the data." };
  if (cfg.kind === "bubble" && ys.length < 2) return { error: "A bubble chart needs two Y fields: the height and the bubble size." };
  const color = (i) => cfg.colors?.[i] || PALETTE[i % PALETTE.length], xs = (r) => String(r[xk] ?? "").trim();
  const pts = (y) => ds.records.map((r) => [xs(r), num(r[y]), r]).filter(([x, v]) => (def.noX || x) && v != null);
  const three = cfg.view === "3d" && can3d(cfg.kind, ys.length);
  const xLabel = cfg.x_label || (def.noX ? ys.map(name).join(", ") : name(xk)), yLabel = cfg.y_label || (cfg.kind === "histogram" ? "Count" : ys.map(name).join(", "));
  const grid = cfg.grid !== false, ax = (title, extra = {}) => ({ title: { text: title }, showgrid: grid, gridcolor: "#e2e8f0", automargin: true, ...extra });
  let data = [], axes = {};
  const cats = (list) => [...new Set(list.flatMap((p) => p.map((q) => q[0])))];

  if (three && cfg.kind !== "heatmap") {
    const p = ds.records.map((r) => [xs(r), num(r[ys[0]]), num(r[ys[1]]), ys[2] ? num(r[ys[2]]) : 6]).filter((q) => q[0] && q[1] != null && q[2] != null && q[3] != null);
    const sz = p.map((q) => q[3]), mx = Math.max(1, ...sz.map(Math.abs));
    data = [{ type: "scatter3d", mode: cfg.kind === "line" ? "lines+markers" : "markers", x: p.map((q) => q[0]), y: p.map((q) => q[1]), z: p.map((q) => q[2]), name: name(ys[0]),
      marker: { color: color(0), size: cfg.kind === "bubble" ? sz.map((v) => 4 + (Math.abs(v) / mx) * 20) : 4 }, line: { color: color(0) },
      hovertemplate: `${name(xk)}: %{x}<br>${name(ys[0])}: %{y}<br>${name(ys[1])}: %{z}<extra></extra>` }];
    axes = { scene: { aspectmode: "cube", xaxis: { ...ax(xLabel), type: "category" }, yaxis: ax(cfg.y_label || name(ys[0])), zaxis: ax(name(ys[1])) } };
  } else if (cfg.kind === "heatmap") {
    const per = ys.map(pts), cs = cats(per), maps = per.map((p) => sumBy(p.map((q) => [q[0], q[1]])));
    const z = maps.map((m) => cs.map((c) => (m.has(c) ? m.get(c) : null)));
    data = [three ? { type: "surface", x: cs, y: ys.map(name), z } : { type: "heatmap", x: cs, y: ys.map(name), z, colorscale: "Blues", hoverongaps: false }];
    axes = three ? { scene: { aspectmode: "cube", xaxis: { ...ax(xLabel), type: "category" }, yaxis: ax(cfg.y_label || "Field"), zaxis: ax("Sum") } } : { xaxis: ax(xLabel, { type: "category" }), yaxis: ax(cfg.y_label || "", { type: "category" }) };
  } else if (cfg.kind === "pie") {
    const e = [...sumBy(pts(ys[0]).map((q) => [q[0], q[1]]))].filter(([, v]) => v > 0);
    data = [{ type: "pie", labels: e.map((p) => p[0]), values: e.map((p) => p[1]), name: name(ys[0]), sort: false, marker: { colors: e.map((_, i) => color(i)) }, textinfo: "percent", hoverinfo: "label+value+percent" }];
  } else if (cfg.kind === "histogram") {
    data = ys.map((y, i) => ({ type: "histogram", x: ds.records.map((r) => num(r[y])).filter((v) => v != null), name: name(y), marker: { color: color(i) }, opacity: ys.length > 1 ? 0.7 : 1 }));
    axes = { xaxis: ax(xLabel), yaxis: ax(yLabel), barmode: "overlay" };
  } else if (cfg.kind === "box") {
    data = ys.map((y, i) => { const p = pts(y); return { type: "box", x: p.map((q) => q[0]), y: p.map((q) => q[1]), name: name(y), marker: { color: color(i) } }; });
    axes = { xaxis: ax(xLabel, { type: "category" }), yaxis: ax(yLabel), boxmode: "group" };
  } else if (cfg.kind === "bubble") {
    const p = ds.records.map((r) => [xs(r), num(r[ys[0]]), num(r[ys[1]])]).filter((q) => q[0] && q[1] != null && q[2] != null), mx = Math.max(1, ...p.map((q) => Math.abs(q[2])));
    data = [{ type: "scatter", mode: "markers", x: p.map((q) => q[0]), y: p.map((q) => q[1]), name: name(ys[0]), text: p.map((q) => `${name(ys[1])}: ${q[2]}`),
      marker: { color: color(0), opacity: 0.7, size: p.map((q) => Math.abs(q[2])), sizemode: "area", sizeref: (2 * mx) / 40 ** 2, sizemin: 4 }, hovertemplate: `${name(xk)}: %{x}<br>${name(ys[0])}: %{y}<br>%{text}<extra></extra>` }];
    axes = { xaxis: ax(xLabel, { type: "category" }), yaxis: ax(cfg.y_label || name(ys[0])) };
  } else if (cfg.kind === "bar" || cfg.kind === "stacked_bar") {
    const per = ys.map(pts), cs = cats(per), maps = per.map((p) => sumBy(p.map((q) => [q[0], q[1]])));
    data = ys.map((y, i) => ({ type: "bar", x: cs, y: cs.map((c) => (maps[i].has(c) ? maps[i].get(c) : null)), name: name(y), marker: { color: color(i) } }));
    axes = { xaxis: ax(xLabel, { type: "category", tickangle: -35 }), yaxis: ax(yLabel), barmode: cfg.kind === "stacked_bar" ? "stack" : "group" };
  } else {   // line, area, scatter: row order, one trace per Y field
    const per = ys.map(pts), numericX = cfg.kind === "scatter" && per.every((p) => p.every((q) => num(q[0]) != null));
    data = ys.map((y, i) => ({ type: "scatter", mode: cfg.kind === "scatter" ? "markers" : cfg.kind === "area" ? "lines" : "lines+markers", x: per[i].map((q) => (numericX ? num(q[0]) : q[0])), y: per[i].map((q) => q[1]),
      name: name(y), connectgaps: false, marker: { color: color(i) }, line: { color: color(i), width: 2 }, ...(cfg.kind === "area" ? { fill: "tozeroy" } : {}) }));
    axes = { xaxis: ax(xLabel, numericX ? {} : { type: "category", tickangle: -35 }), yaxis: ax(yLabel) };
  }
  const has = (t) => (t.type === "pie" ? t.values.length : t.type === "heatmap" || t.type === "surface" ? t.z.some((r) => r.some((v) => v != null)) : (t.y || t.x || []).length);
  if (!data.some(has)) return { empty: true };
  const layout = { font: FONT, height: Math.max(three ? 420 : 200, Math.min(900, Number(cfg.height) || 340)), autosize: true, margin: three ? { l: 0, r: 0, t: cfg.title ? 44 : 10, b: 0 } : { l: 60, r: 20, t: cfg.title ? 44 : 20, b: 60 }, paper_bgcolor: "rgba(0,0,0,0)", plot_bgcolor: "rgba(0,0,0,0)",
    title: cfg.title ? { text: cfg.title, font: { ...FONT, size: 14 } } : undefined, showlegend: cfg.legend !== false && cfg.kind !== "heatmap" && !three, legend: { orientation: "h", y: -0.3 }, hovermode: "closest", dragmode: three ? "turntable" : "zoom", ...axes };
  return { data, layout };
}
