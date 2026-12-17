import { useMemo } from "react";
import { Button, Popconfirm, Space, Tag } from "antd";
import { CopyOutlined, DeleteOutlined, EditOutlined } from "@ant-design/icons";
import Chart from "./Chart.jsx";
import { buildFigure, chartName, kindOf } from "./chartModel.js";

/** One saved chart as a widget. Click it to select: its details and the Edit, Duplicate and Remove buttons appear. */
export default function ChartWidget({ config, dataset, subtitle, selected, onSelect, canEdit, onEdit, onDuplicate, onRemove, board }) {
  const built = useMemo(() => buildFigure(config, dataset), [config, dataset]);
  const name = chartName(config, dataset), f = (k) => dataset.fields.find((x) => x.key === k)?.name ?? "(removed field)";
  const chartH = board ? Math.max(40, Math.round(board.bodyH)) : 0;
  const figure = useMemo(() => (board && built.data ? { ...built, layout: { ...built.layout, height: chartH } } : built), [built, board, chartH]);
  if (board) {   // a box on the Plots board: header = drag handle, corner = resize handle; the box size decides the chart size
    const detail = `${subtitle ? subtitle + " · " : ""}${kindOf(config.kind)?.noX ? "" : `X: ${f(config.x_key)} · `}Y: ${config.y_keys.map(f).join(", ")}`;
    const stop = (e) => e.stopPropagation();
    return (
      <div className={`bg-white border rounded-xl overflow-hidden relative h-full w-full ${selected ? "border-brand-500 shadow-card ring-2 ring-brand-100" : "border-rule"}`} onClick={onSelect} aria-pressed={selected}>
        <div className="flex items-center justify-between gap-2 px-2 select-none" style={{ height: board.head, cursor: board.canMove ? "grab" : "pointer", touchAction: "none" }} title={detail} onPointerDown={board.onMoveStart}>
          <strong className="truncate text-[13px]">{name}</strong>
          {selected && canEdit
            ? <Space size={2} onPointerDown={stop} onClick={stop}>
                <Button size="small" type="text" aria-label="Edit" title="Edit" icon={<EditOutlined />} onClick={onEdit} />
                <Button size="small" type="text" aria-label="Duplicate" title="Duplicate" icon={<CopyOutlined />} onClick={onDuplicate} />
                <Popconfirm title="Remove this chart?" description="Only this saved chart is deleted." okText="Remove" okButtonProps={{ danger: true }} onConfirm={onRemove}><Button size="small" type="text" danger aria-label="Remove" title="Remove" icon={<DeleteOutlined />} /></Popconfirm>
              </Space>
            : <Tag className="m-0">{kindOf(config.kind)?.label}{config.view === "3d" ? " 3D" : ""}</Tag>}
        </div>
        <div style={{ height: chartH, margin: `0 ${board.pad}px` }} onClick={stop}><Chart figure={figure} filename={name} /></div>
        {board.canMove && <div aria-label="Resize" title="Drag to resize" className="absolute right-0 bottom-0 w-4 h-4" style={{ cursor: "nwse-resize", touchAction: "none", background: "linear-gradient(135deg, transparent 50%, #94a3b8 50%)" }} onPointerDown={board.onResizeStart} onClick={stop} />}
      </div>
    );
  }
  return (
    <div className={`bg-white border rounded-xl p-3 cursor-pointer transition ${selected ? "border-brand-500 shadow-card ring-2 ring-brand-100" : "border-rule"}`} onClick={onSelect} aria-pressed={selected}>
      <div className="flex justify-between items-start gap-2">
        <strong className="truncate">{name}</strong>
        <Tag className="m-0">{kindOf(config.kind)?.label}{config.view === "3d" ? " 3D" : ""}</Tag>
      </div>
      {subtitle && <div className="text-xs text-slate-500">{subtitle}</div>}
      <div onClick={(e) => e.stopPropagation()}><Chart figure={figure} filename={name} /></div>
      {selected && (
        <div className="mt-2 pt-2 border-t border-rule text-sm" onClick={(e) => e.stopPropagation()}>
          {!kindOf(config.kind)?.noX && <div><span className="text-slate-500">X-axis:</span> {f(config.x_key)}</div>}
          <div><span className="text-slate-500">Y-axis:</span> {config.y_keys.map(f).join(", ")}</div>
          {canEdit && (
            <Space className="mt-2" wrap>
              <Button size="small" icon={<EditOutlined />} onClick={onEdit}>Edit</Button>
              <Button size="small" icon={<CopyOutlined />} onClick={onDuplicate}>Duplicate</Button>
              <Popconfirm title="Remove this chart?" description="Only this saved chart is deleted." okText="Remove" okButtonProps={{ danger: true }} onConfirm={onRemove}><Button size="small" danger icon={<DeleteOutlined />}>Remove</Button></Popconfirm>
            </Space>
          )}
        </div>
      )}
    </div>
  );
}
