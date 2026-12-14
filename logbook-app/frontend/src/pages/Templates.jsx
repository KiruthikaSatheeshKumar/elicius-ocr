import { Fragment, useEffect, useState } from "react";
import { Button, Card, Checkbox, Input, InputNumber, Segmented, Select, Space, Table } from "antd";
import { ArrowDownOutlined, ArrowLeftOutlined, ArrowRightOutlined, ArrowUpOutlined, CopyOutlined, DeleteOutlined, PlusOutlined } from "@ant-design/icons";
import { api } from "../api";
import FreeCanvas from "../components/FreeCanvas.jsx";
import FreeSheet from "../components/FreeSheet.jsx";
import SheetCanvas from "../components/SheetCanvas.jsx";
import { deleteCol, emptyFree, freeInputs, freeOf, insertCol, regionOf } from "../components/sheetModel.js";
import Sheet, { groupSpecs, initialRows, withGroups } from "../components/Sheet.jsx";
import { ColorField, ErrorAlert, Loading, useConfirm } from "../ui";
import { Alert } from "antd";

const uid = () => Math.random().toString(36).slice(2, 10);
// New tables are free-cell spreadsheets. Fixed-column tables only exist in templates made earlier, and keep their own editor.
const newSheet = () => ({ name: "New sheet", config: { kind: "free", font: { name: "Calibri", size: 11 }, free: emptyFree() } });
const Num = ({ label, ...p }) => <span className="inline-flex items-center gap-2 text-sm">{label}<InputNumber className="w-24" {...p} /></span>;
const TYPES = [{ value: "text", label: "Text" }, { value: "dropdown", label: "Dropdown" }, { value: "checkbox", label: "Checkbox" }];
const ALIGN = ["center", "left", "right"].map((value) => ({ value }));

// Keeps the raw text while typing so a trailing comma isn't swallowed; the parsed list is reported on every change.
function LabelsInput({ value, onChange }) {
  const [text, setText] = useState(value.join(", "));
  return <Input className="flex-1 min-w-[200px]" aria-label="Group labels" placeholder="Group labels, comma separated" value={text}
    onChange={(e) => { setText(e.target.value); onChange(e.target.value.split(",").map((x) => x.trim()).filter(Boolean)); }} />;
}

const WIDTHS = [25, 33, 50, 66, 75, 100].map((v) => ({ value: v, label: `${v}%` }));
const layoutDefaults = (t) => ({ align: "left", width_pct: 100, new_row: false, ...(t.config.layout || {}) });

// A column inserted at `at` shifts merged headers that start at or after it, and widens one that spans across it.
function shiftGroups(groups, at, by) {
  return groups.map((g) => (g.start >= at ? { ...g, start: g.start + by } : g.start < at && at < g.start + g.span ? { ...g, span: g.span + by } : g));
}

// Removing column `at` narrows a merged header that covered it, drops one left empty, and shifts later ones left.
function dropGroupCol(groups, at) {
  return groups.map((g) => (g.start > at ? { ...g, start: g.start - 1 } : at < g.start + g.span ? { ...g, span: g.span - 1 } : g)).filter((g) => g.span > 0);
}

function TableEditor({ t, onChange, onRemove, canRemove }) {
  const c = t.config; const [fmtKey, setFmtKey] = useState(null);
  const cfg = (patch) => onChange({ ...t, config: { ...c, ...patch } });
  const nested = (k, patch) => cfg({ [k]: { ...c[k], ...patch } });
  const col = (i, patch) => cfg({ columns: c.columns.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
  const move = (i, d) => { const a = [...c.columns]; [a[i], a[i + d]] = [a[i + d], a[i]]; cfg({ columns: a }); };
  const specs = groupSpecs(c).filter((g) => c.columns.some((x) => x.key === g.key && (x.type || "text") === "text"));
  const setSpecs = (next) => cfg(withGroups(c, next));
  const setSpec = (key, patch) => setSpecs(specs.map((g) => (g.key === key ? { ...g, ...patch } : g)));
  // The free-form cells line up with the data columns, so adding or removing a column adds or removes the same column there.
  const sheetCols = (fn) => ({ sheet: { top: fn(regionOf(c, "top")), bottom: fn(regionOf(c, "bottom")) } });
  const dup = (i) => { const x = c.columns[i]; const copy = { ...structuredClone(x), key: uid(), name: `${x.name} copy` }; cfg({ columns: [...c.columns.slice(0, i + 1), copy, ...c.columns.slice(i + 1)], header_groups: shiftGroups(c.header_groups || [], i + 1, 1), ...sheetCols((r) => insertCol(r, i + 1)) }); };
  const fmtCol = c.columns.find((x) => x.key === fmtKey) || c.columns[0]; const fmtIdx = c.columns.indexOf(fmtCol);
  const style = (patch) => col(fmtIdx, { style: Object.fromEntries(Object.entries({ ...(fmtCol.style || {}), ...patch }).filter(([, v]) => v !== undefined && v !== "" && v !== false)) });
  const groups = c.header_groups || [];
  const setGroup = (gi, patch) => cfg({ header_groups: groups.map((g, k) => (k === gi ? { ...g, ...patch } : g)) });
  const nextFree = groups.reduce((m, g) => Math.max(m, g.start + g.span), 0);
  const rowH = c.row_heights || {};
  const setRows = (n, heights = rowH) => cfg({ initial: { ...c.initial, rows: Math.max(1, n) }, row_heights: Object.fromEntries(Object.entries(heights).filter(([k]) => Number(k) < Math.max(1, n))) });
  const design = { colWidth: (key, w) => cfg({ columns: c.columns.map((x) => (x.key === key ? { ...x, width: w } : x)) }), rowHeight: (i, h) => cfg({ row_heights: { ...rowH, [i]: h } }) };
  const pal = (i, patch) => cfg({ groups: c.groups.map((g, j) => (j === i ? { ...g, ...patch } : g)) });
  return (
    <Card className="mb-5" title={<Input aria-label="Table name" value={t.name} onChange={(e) => onChange({ ...t, name: e.target.value })} />} extra={canRemove && <Button danger onClick={onRemove}>Remove table</Button>}>
      <h2>Columns (fixed for members)</h2>
      <Space direction="vertical" className="w-full">
        {c.columns.map((x, i) => (
          <div className="flex gap-2 items-center flex-wrap" key={x.key}>
            <Input className="flex-1 min-w-[160px]" aria-label="Column name" value={x.name} onChange={(e) => col(i, { name: e.target.value })} />
            <Select className="w-32" aria-label="Column type" value={x.type || "text"} options={TYPES} onChange={(type) => cfg({ columns: c.columns.map((y, j) => (j === i ? { ...y, type, options: type === "dropdown" ? y.options || [] : undefined } : y)), ...(type === "text" ? {} : withGroups(c, specs.filter((g) => g.key !== x.key))) })} />
            {x.type === "dropdown" && <Select mode="tags" className="flex-1 min-w-[200px]" aria-label="Dropdown options" placeholder="Type an option and press Enter" tokenSeparators={[","]} open={false} value={x.options || []} onChange={(options) => col(i, { options })} />}
            <InputNumber className="w-24" min={60} aria-label="Width in pixels" value={x.width} onChange={(v) => col(i, { width: v ?? 60 })} />
            <Button icon={<CopyOutlined />} onClick={() => dup(i)} aria-label="Duplicate column">Duplicate</Button>
            <Button icon={<ArrowLeftOutlined />} disabled={i === 0} onClick={() => move(i, -1)} aria-label="Move left" />
            <Button icon={<ArrowRightOutlined />} disabled={i === c.columns.length - 1} onClick={() => move(i, 1)} aria-label="Move right" />
            <Button danger icon={<DeleteOutlined />} disabled={c.columns.length === 1} onClick={() => cfg({ columns: c.columns.filter((_, j) => j !== i), header_groups: dropGroupCol(groups, i), ...sheetCols((r) => deleteCol(r, i)), ...withGroups({ ...c, columns: c.columns.filter((_, j) => j !== i) }, specs.filter((g) => g.key !== x.key)) })}>Remove</Button>
          </div>
        ))}
        <Button icon={<PlusOutlined />} onClick={() => cfg({ columns: [...c.columns, { key: uid(), name: `Column ${c.columns.length + 1}`, width: 160 }] })}>Add column</Button>
      </Space>
      <h2>Header and merged cells</h2>
      <div className="flex gap-3 items-center flex-wrap mb-2">
        <Input className="flex-1 min-w-[220px]" aria-label="Title banner" placeholder="Title banner across the top (optional)" value={c.title?.text || ""} onChange={(e) => nested("title", { text: e.target.value })} />
        <ColorField label="Banner" value={c.title?.bg || "#1F3864"} onChange={(v) => nested("title", { bg: v })} /><ColorField label="Text" value={c.title?.color || "#FFFFFF"} onChange={(v) => nested("title", { color: v })} />
        <Num label="Height" min={20} value={c.title?.height || 40} onChange={(v) => nested("title", { height: v || 40 })} />
      </div>
      <Space direction="vertical" className="w-full">
        {groups.map((g, k) => (
          <div className="flex gap-2 items-center flex-wrap" key={k}>
            <Input className="flex-1 min-w-[160px]" aria-label="Merged header label" placeholder="Merged header label" value={g.label} onChange={(e) => setGroup(k, { label: e.target.value })} />
            <span className="text-sm">from</span>
            <Select className="w-36" aria-label="From column" value={g.start} options={c.columns.map((x, j) => ({ value: j, label: x.name, disabled: groups.some((o, m) => m !== k && j >= o.start && j < o.start + o.span) }))} onChange={(v) => setGroup(k, { start: v, span: Math.min(g.span, c.columns.length - v) })} />
            <span className="text-sm">to</span>
            <Select className="w-36" aria-label="To column" value={g.start + g.span - 1} options={c.columns.map((x, j) => ({ value: j, label: x.name, disabled: j < g.start || groups.some((o, m) => m !== k && o.start > g.start && j >= o.start) }))} onChange={(v) => setGroup(k, { span: v - g.start + 1 })} />
            <Button danger icon={<DeleteOutlined />} aria-label="Remove merged header" onClick={() => cfg({ header_groups: groups.filter((_, m) => m !== k) })} />
          </div>
        ))}
        <Button icon={<PlusOutlined />} disabled={nextFree >= c.columns.length} onClick={() => cfg({ header_groups: [...groups, { label: "Group", start: nextFree, span: Math.min(2, c.columns.length - nextFree) }] })}>Add merged header</Button>
      </Space>
      <h2>Free-form cells</h2>
      <p className="text-sm text-slate-500 mt-0">Design the area above and below the data table like a spreadsheet: titles, labels, notes, signature lines. Click or drag to select, type to edit, then merge and format. These cells are fixed text; the data table in the middle is what members fill in.</p>
      <SheetCanvas cfg={c} onChange={cfg} />
      <h2>Rows</h2>
      <div className="flex gap-3 items-center flex-wrap">
        <span className="inline-flex items-center gap-2 text-sm">Merged group columns
          <Select mode="multiple" className="min-w-[220px]" aria-label="Merged group columns" placeholder="None" allowClear maxTagCount="responsive" value={specs.map((g) => g.key)}
            options={c.columns.filter((x) => (x.type || "text") === "text").map((x) => ({ value: x.key, label: x.name }))}
            onChange={(keys) => setSpecs(keys.map((k) => specs.find((g) => g.key === k) || { key: k, groups: [], rows_per_group: 4 }))} /></span>
        {!specs.length && <>
          <Num label="Starting rows" min={1} value={c.initial.rows} onChange={(v) => setRows(v || 1)} />
          <Button icon={<PlusOutlined />} onClick={() => setRows(c.initial.rows + 1)}>Add row</Button>
          <Button icon={<CopyOutlined />} onClick={() => { const n = c.initial.rows; setRows(n + 1, rowH[n - 1] ? { ...rowH, [n]: rowH[n - 1] } : rowH); }}>Duplicate last row</Button>
          <Button danger disabled={c.initial.rows <= 1} onClick={() => setRows(c.initial.rows - 1)}>Remove last row</Button>
        </>}
      </div>
      {specs.map((g) => (
        <div key={g.key} className="flex gap-3 items-center flex-wrap mt-2">
          <strong className="w-32 truncate">{c.columns.find((x) => x.key === g.key)?.name}</strong>
          <LabelsInput value={g.groups} onChange={(groups) => setSpec(g.key, { groups })} />
          <Num label="Rows per group" min={1} value={g.rows_per_group} onChange={(v) => setSpec(g.key, { rows_per_group: Math.max(1, v || 1) })} />
        </div>
      ))}
      <h2>Column format</h2>
      <div className="flex gap-4 items-center flex-wrap mb-3">
        <Select className="w-44" aria-label="Column to format" value={fmtCol.key} options={c.columns.map((x) => ({ value: x.key, label: x.name }))} onChange={setFmtKey} />
        <ColorField label="Cell fill" value={fmtCol.style?.bg || "#FFFFFF"} onChange={(v) => style({ bg: v })} />
        <ColorField label="Text" value={fmtCol.style?.color || "#000000"} onChange={(v) => style({ color: v })} />
        <Checkbox checked={!!fmtCol.style?.bold} onChange={(e) => style({ bold: e.target.checked })}>Bold</Checkbox>
        <Select className="w-28" aria-label="Cell alignment" allowClear placeholder="Align" value={fmtCol.style?.align} options={ALIGN} onChange={(v) => style({ align: v })} />
        <ColorField label="Header fill" value={fmtCol.style?.hbg || c.header.bg} onChange={(v) => style({ hbg: v })} />
        <ColorField label="Header text" value={fmtCol.style?.hcolor || c.header.color} onChange={(v) => style({ hcolor: v })} />
        <Button disabled={!fmtCol.style} onClick={() => col(fmtIdx, { style: undefined })}>Reset</Button>
      </div>
      <h2>Formatting</h2>
      <div className="flex gap-4 items-center flex-wrap mb-3">
        <ColorField label="Header" value={c.header.bg} onChange={(v) => nested("header", { bg: v })} /><ColorField label="Header text" value={c.header.color} onChange={(v) => nested("header", { color: v })} />
        {!specs.length && <><ColorField label="Row colour 1" value={c.body.band[0]} onChange={(v) => nested("body", { band: [v, c.body.band[1]] })} /><ColorField label="Row colour 2" value={c.body.band[1]} onChange={(v) => nested("body", { band: [c.body.band[0], v] })} /></>}
        {specs.length > 0 && c.groups.map((g, i) => <span key={i} className="inline-flex gap-3"><ColorField label={`Group ${i + 1} label`} value={g.label} onChange={(v) => pal(i, { label: v })} /><ColorField label="rows" value={g.band} onChange={(v) => pal(i, { band: v })} /></span>)}
      </div>
      <div className="flex gap-4 items-center flex-wrap">
        <Num label="Header height" value={c.header.height} onChange={(v) => nested("header", { height: v || 0 })} />
        <Num label="Row height" value={c.body.height} onChange={(v) => nested("body", { height: v || 0 })} />
        <Num label="Font size" value={c.font.size} onChange={(v) => nested("font", { size: v || 0 })} />
        <span className="inline-flex items-center gap-2 text-sm">Align <Select className="w-28" value={c.align} options={ALIGN} onChange={(v) => cfg({ align: v })} /></span>
      </div>
      <h2>Preview</h2>
      <p className="text-sm text-slate-500">Drag a column's right edge or a row's bottom edge to resize it.</p>
      <Sheet cfg={c} rows={initialRows(c).slice(0, 12)} onChange={null} onDesign={design} />
    </Card>
  );
}

/** A free-cell spreadsheet: click any cell, type, merge, format, add/duplicate/delete rows and columns, resize them. */
function SheetEditor({ t, onChange, onRemove, canRemove }) {
  const c = t.config; const [mode, setMode] = useState("design"); const [sample, setSample] = useState({});
  const font = c.font || { name: "Calibri", size: 11 };
  const reg = freeOf(c), fills = Object.keys(freeInputs(reg)).length;
  return (
    <Card className="mb-5" title={<Input aria-label="Sheet name" value={t.name} onChange={(e) => onChange({ ...t, name: e.target.value })} />}
      extra={<Space><Segmented value={mode} onChange={setMode} options={[{ value: "design", label: "Design" }, { value: "preview", label: "Preview" }]} />{canRemove && <Button danger onClick={onRemove}>Remove sheet</Button>}</Space>}>
      {mode === "design" ? (
        <>
          <p className="text-sm text-slate-500 mt-0">Click any cell and type. Drag to select several cells, then merge, format, or add, duplicate and delete rows and columns. Drag a row or column header edge to resize it.
            Set a cell to <strong>Fill-in</strong> where members should enter data when they use this template; everything else stays fixed.</p>
          <FreeCanvas value={reg} font={font} onChange={(free) => onChange({ ...t, config: { ...c, free } })} />
          <div className="flex gap-4 items-center flex-wrap mt-3">
            <Num label="Default font size" min={6} max={32} value={font.size} onChange={(v) => onChange({ ...t, config: { ...c, font: { ...font, size: v || 11 } } })} />
            {fills === 0 && <span className="text-sm text-amber-700">No fill-in cells yet. Members will only see fixed text.</span>}
          </div>
        </>
      ) : (
        <>
          <p className="text-sm text-slate-500 mt-0">This is how members see the sheet. You can try the fill-in cells here; nothing is saved.</p>
          <div className="overflow-auto"><FreeSheet cfg={{ ...c, font }} values={sample} onChange={setSample} /></div>
        </>
      )}
    </Card>
  );
}

/** Arrange the tables of a template: order, width, position in the row, and where a new row starts. New logbooks start with this layout. */
function SectionLayout({ tables, onChange }) {
  const patch = (i, p) => onChange(tables.map((t, j) => (j === i ? { ...t, config: { ...t.config, layout: { ...layoutDefaults(t), ...p } } } : t)));
  const move = (i, d) => { const a = [...tables]; [a[i], a[i + d]] = [a[i + d], a[i]]; onChange(a); };
  return (
    <Card className="mb-5" title="Arrange tables">
      <p className="text-sm text-slate-500 mt-0">Tables sit side by side while their widths fit in one row, and wrap to the next row otherwise. Excel and PDF files follow the same rows. Members can still rearrange their own logbook.</p>
      <Space direction="vertical" className="w-full">
        {tables.map((t, i) => {
          const l = layoutDefaults(t);
          return (
            <div key={i} className="flex gap-2 items-center flex-wrap">
              <strong className="w-40 truncate">{t.name}</strong>
              <Select className="w-24" aria-label="Width" value={l.width_pct} options={WIDTHS} onChange={(v) => patch(i, { width_pct: v })} />
              <Segmented value={l.align} onChange={(v) => patch(i, { align: v })} options={["left", "center", "right"]} />
              <Checkbox checked={l.new_row} onChange={(e) => patch(i, { new_row: e.target.checked })}>Start on a new row</Checkbox>
              <Button icon={<ArrowUpOutlined />} disabled={i === 0} onClick={() => move(i, -1)} aria-label="Move up" />
              <Button icon={<ArrowDownOutlined />} disabled={i === tables.length - 1} onClick={() => move(i, 1)} aria-label="Move down" />
            </div>
          );
        })}
      </Space>
      <div className="flex flex-wrap gap-2 mt-4 p-2 border border-dashed border-rule rounded-lg" aria-label="Layout preview">
        {tables.map((t, i) => {
          const l = layoutDefaults(t);
          return (
            <Fragment key={i}>
              {l.new_row && <div className="basis-full h-0" />}
              <div className="bg-brand-50 border border-rule rounded px-2 py-3 text-sm truncate" style={{ width: `calc(${l.width_pct}% - ${(8 * (1 - l.width_pct / 100)).toFixed(1)}px)`, marginLeft: l.align !== "left" ? "auto" : 0, marginRight: l.align === "center" ? "auto" : 0 }}>{t.name}</div>
            </Fragment>
          );
        })}
      </div>
    </Card>
  );
}

export default function Templates() {
  const [list, setList] = useState(null); const [ed, setEd] = useState(null); const [err, setErr] = useState(""); const [msg, setMsg] = useState("");
  const confirm = useConfirm();
  const load = () => api("/templates").then(setList).catch((e) => setErr(e.message));
  useEffect(() => { load(); }, []);
  const save = async () => {
    setErr(""); setMsg("");
    try {
      const body = { name: ed.name, tables: ed.tables.map(({ name, config }) => ({ name, config })) };
      await api(ed.id ? `/templates/${ed.id}` : "/templates", { method: ed.id ? "PUT" : "POST", body });
      setEd(null); setMsg("Template saved. It applies to new logbooks only."); load();
    } catch (x) { setErr(x.message); }
  };
  const remove = async (t) => { if (await confirm(`Delete template "${t.name}"? Existing logbooks are not affected.`)) { await api(`/templates/${t.id}`, { method: "DELETE" }); load(); } };

  if (ed) return (
    <>
      <h1>{ed.id ? "Edit template" : "New template"}</h1>
      <label>Template name</label><Input size="large" className="mb-4" value={ed.name} onChange={(e) => setEd({ ...ed, name: e.target.value })} />
      {ed.tables.map((t, i) => {
        const Editor = t.config?.kind === "free" ? SheetEditor : TableEditor;
        return <Editor key={i} t={t} canRemove={ed.tables.length > 1} onRemove={() => setEd({ ...ed, tables: ed.tables.filter((_, j) => j !== i) })} onChange={(n) => setEd({ ...ed, tables: ed.tables.map((x, j) => (j === i ? n : x)) })} />;
      })}
      <Button icon={<PlusOutlined />} className="mb-4" onClick={() => setEd({ ...ed, tables: [...ed.tables, newSheet()] })}>Add sheet</Button>
      {ed.tables.length > 1 && <SectionLayout tables={ed.tables} onChange={(tables) => setEd({ ...ed, tables })} />}
      <ErrorAlert error={err} />
      <Space><Button type="primary" onClick={save}>Save template</Button><Button onClick={() => { setEd(null); setErr(""); }}>Cancel</Button></Space>
    </>
  );
  return (
    <>
      <h1>Templates</h1>
      <Button type="primary" icon={<PlusOutlined />} className="mb-4" onClick={() => setEd({ id: null, name: "", tables: [newSheet()] })}>Create template</Button>
      <ErrorAlert error={err} />{msg && <Alert type="success" showIcon message={msg} className="mb-4" />}
      {!list ? <Loading /> : (
        <div className="panel !p-0 overflow-hidden">
          <Table rowKey="id" showHeader={false} dataSource={list} pagination={false} locale={{ emptyText: "No templates yet. Create one so your team can use it in Excel Entry." }}
            columns={[{ dataIndex: "name" }, { render: (_, t) => `${t.tables.length} table${t.tables.length > 1 ? "s" : ""}` },
              { align: "right", render: (_, t) => <Space><Button onClick={() => setEd(structuredClone(t))}>Edit</Button><Button danger onClick={() => remove(t)}>Delete</Button></Space> }]} />
        </div>
      )}
    </>
  );
}
