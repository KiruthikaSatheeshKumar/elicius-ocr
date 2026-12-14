import { useRef, useState } from "react";
import { Button, Segmented, Select, Tooltip } from "antd";
import { AlignCenterOutlined, AlignLeftOutlined, AlignRightOutlined, EnterOutlined, HolderOutlined } from "@ant-design/icons";

const GAP = 16; // px, keep in sync with the "gap-4" on the container in ExcelEntry
const MIN_PCT = 15;
const ALIGNS = [
  { value: "left", icon: <AlignLeftOutlined />, tip: "Sit on the left of its row" },
  { value: "center", icon: <AlignCenterOutlined />, tip: "Center in its row" },
  { value: "right", icon: <AlignRightOutlined />, tip: "Sit on the right of its row" },
];
const WIDTHS = [25, 33, 50, 66, 75, 100];
const MARGIN = { left: {}, center: { marginLeft: "auto", marginRight: "auto" }, right: { marginLeft: "auto" } };

/** Normalised layout. Older logbooks stored {align, width(px)}; those map onto the percentage model. */
export const layoutOf = (t) => {
  const l = t.config?.layout || {};
  let pct = l.width_pct;
  if (pct == null) pct = l.align === "full" || !l.width ? 100 : Math.round((l.width / 1100) * 100);
  return {
    align: ["left", "center", "right"].includes(l.align) ? l.align : "left",
    width_pct: Math.min(100, Math.max(MIN_PCT, Math.round(pct))),
    new_row: !!l.new_row,
  };
};

// Width as a share of the row; subtracting the gap share lets e.g. two 50% tables sit side by side without wrapping.
const widthCss = (pct) => `calc(${pct}% - ${(GAP * (1 - pct / 100)).toFixed(2)}px)`;

/** A table card: drag the handle to move it (drop on the left/right half of another table), drag the right edge to resize. */
export default function TableBlock({ title, dirty, layout, editable, containerRef, dragState, onDropOn, onLayout, children }) {
  const { dragId, overId, overAfter, setDragId, setOver, id } = dragState;
  const [live, setLive] = useState(null); // width % while the resize handle is held
  const box = useRef(null);
  const { align, width_pct, new_row } = layout;
  const pct = live ?? width_pct;

  const startResize = (e) => {
    e.preventDefault(); e.stopPropagation();
    const cw = containerRef.current?.clientWidth || 1;
    const left = box.current.getBoundingClientRect().left;
    let last = pct;
    const move = (ev) => {
      // Width follows the pointer; snap to 5% steps and clamp to the container.
      const w = ((ev.clientX - left + GAP * (last / 100)) / (cw + GAP)) * 100;
      last = Math.min(100, Math.max(MIN_PCT, Math.round(w / 5) * 5));
      setLive(last);
    };
    const up = () => {
      window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up);
      setLive(null);
      if (last !== width_pct) onLayout({ width_pct: last });
    };
    window.addEventListener("pointermove", move); window.addEventListener("pointerup", up);
  };

  const isOver = overId === id && dragId !== id;
  return (
    <section ref={box}
      className={`panel !p-0 !mb-0 overflow-hidden min-w-0 relative ${dragId === id ? "opacity-40" : ""}`}
      style={{ width: widthCss(pct), ...MARGIN[align], boxShadow: isOver ? `${overAfter ? "" : "-"}4px 0 0 0 #3b82f6` : undefined }}
      onDragOver={(e) => {
        if (dragId == null || dragId === id) return;
        e.preventDefault();
        const r = e.currentTarget.getBoundingClientRect();
        setOver(id, e.clientX > r.left + r.width / 2);
      }}
      onDrop={(e) => { e.preventDefault(); onDropOn(); }}
    >
      <header className="flex items-center gap-2 px-3 py-2 bg-brand-50 border-b border-rule flex-wrap">
        {editable && (
          <Tooltip title="Drag to move">
            <span className="cursor-grab text-lg text-slate-500 px-1 select-none touch-none" role="button" aria-label="Drag to move" draggable
              onDragStart={(e) => { e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", String(id)); setDragId(id); }}
              onDragEnd={() => { setDragId(null); setOver(null); }}><HolderOutlined /></span>
          </Tooltip>
        )}
        <strong className="flex-1 min-w-[6rem]">{title}{dirty ? " •" : ""}</strong>
        {editable && (
          <>
            <Select size="small" className="w-[72px]" value={WIDTHS.includes(pct) ? pct : undefined} placeholder={`${pct}%`} aria-label="Table width"
              options={WIDTHS.map((w) => ({ value: w, label: `${w}%` }))} onChange={(v) => onLayout({ width_pct: v })} />
            <Segmented size="small" value={align} onChange={(v) => onLayout({ align: v })}
              options={ALIGNS.map((a) => ({ value: a.value, label: <Tooltip title={a.tip}><span aria-label={a.tip}>{a.icon}</span></Tooltip> }))} />
            <Tooltip title="Always start this table on a new row">
              <Button size="small" type={new_row ? "primary" : "text"} icon={<EnterOutlined />} aria-pressed={new_row} aria-label="Start on a new row" onClick={() => onLayout({ new_row: !new_row })} />
            </Tooltip>
          </>
        )}
      </header>
      <div className="p-3 overflow-auto">{children}</div>
      {editable && (
        <div role="separator" aria-label="Drag to resize" onPointerDown={startResize}
          className="absolute top-0 right-0 h-full w-2 cursor-ew-resize touch-none hover:bg-brand-500/30" />
      )}
    </section>
  );
}
