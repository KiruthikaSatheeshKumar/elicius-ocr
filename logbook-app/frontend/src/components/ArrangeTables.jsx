import { Fragment } from "react";
import { Button, Card, Checkbox, Segmented, Select, Space } from "antd";
import { ArrowDownOutlined, ArrowUpOutlined } from "@ant-design/icons";
import { layoutOf } from "./TableBlock.jsx";

const WIDTHS = [25, 33, 50, 66, 75, 100].map((v) => ({ value: v, label: `${v}%` }));

/** Arrange the tables of a logbook: order, width, position in the row, and where a new row starts. `status` is the auto-save message. */
export default function ArrangeTables({ tables, onChange, status = "" }) {
  const patch = (i, p) => onChange(tables.map((t, j) => (j === i ? { ...t, config: { ...t.config, layout: { ...layoutOf(t), ...p } } } : t)));
  const move = (i, d) => { const a = [...tables]; [a[i], a[i + d]] = [a[i + d], a[i]]; onChange(a); };
  return (
    <Card className="mb-5" title="Arrange tables" extra={<span className="text-sm text-slate-500">{status}</span>}>
      <p className="text-sm text-slate-500 mt-0">Tables sit side by side while their widths fit in one row, and wrap to the next row otherwise. Excel and PDF files follow the same rows. Changes are saved automatically.</p>
      <Space direction="vertical" className="w-full">
        {tables.map((t, i) => {
          const l = layoutOf(t);
          return (
            <div key={t.id} className="flex gap-2 items-center flex-wrap">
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
        {tables.map((t) => {
          const l = layoutOf(t);
          return (
            <Fragment key={t.id}>
              {l.new_row && <div className="basis-full h-0" />}
              <div className="bg-brand-50 border border-rule rounded px-2 py-3 text-sm truncate" style={{ width: `calc(${l.width_pct}% - ${(8 * (1 - l.width_pct / 100)).toFixed(1)}px)`, marginLeft: l.align !== "left" ? "auto" : 0, marginRight: l.align === "center" ? "auto" : 0 }}>{t.name}</div>
            </Fragment>
          );
        })}
      </div>
    </Card>
  );
}
