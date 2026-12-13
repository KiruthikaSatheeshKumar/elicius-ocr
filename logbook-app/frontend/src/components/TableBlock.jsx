import { useEffect, useRef } from "react";
import { Button, Segmented, Tooltip } from "antd";
import { AlignCenterOutlined, AlignLeftOutlined, AlignRightOutlined, ArrowDownOutlined, ArrowUpOutlined, ColumnWidthOutlined, HolderOutlined } from "@ant-design/icons";

const ALIGNS = [
  { value: "left", icon: <AlignLeftOutlined />, tip: "Align left" },
  { value: "center", icon: <AlignCenterOutlined />, tip: "Center" },
  { value: "right", icon: <AlignRightOutlined />, tip: "Align right" },
  { value: "full", icon: <ColumnWidthOutlined />, tip: "Full width" },
];
const MARGIN = { left: "mr-auto", center: "mx-auto", right: "ml-auto", full: "" };

export const layoutOf = (t) => ({ align: "full", width: null, ...(t.config?.layout || {}) });

/** A table card that can be dragged to a new position, aligned, and resized. Layout changes are reported through onLayout. */
export default function TableBlock({ title, dirty, layout, editable, first, last, dragState, onMove, onDropOn, onLayout, children }) {
  const box = useRef(null); const grabbed = useRef(false);
  const { align, width } = layout;
  const { armed, setArmed, dragId, overId, setDragId, setOverId, id } = dragState;

  // Resizing uses the browser's own drag handle (CSS resize); the new width is read when the mouse is released.
  useEffect(() => {
    if (!editable) return;
    const done = () => {
      if (!grabbed.current || !box.current) return;
      grabbed.current = false;
      const w = Math.round(box.current.offsetWidth);
      if (Math.abs(w - (width ?? 0)) >= 4) onLayout({ width: Math.max(280, w) });
    };
    window.addEventListener("pointerup", done);
    return () => window.removeEventListener("pointerup", done);
  }, [editable, width, onLayout]);

  const isOver = overId === id && dragId !== id;
  return (
    <section
      className={`panel !p-0 overflow-hidden transition ${dragId === id ? "opacity-40" : ""} ${isOver ? "ring-2 ring-brand-500" : ""}`}
      draggable={editable && armed === id}
      onDragStart={(e) => { e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", String(id)); setDragId(id); }}
      onDragEnd={() => { setDragId(null); setOverId(null); setArmed(null); }}
      onDragOver={(e) => { if (dragId != null) { e.preventDefault(); setOverId(id); } }}
      onDrop={(e) => { e.preventDefault(); onDropOn(); }}
    >
      <header className="flex items-center gap-2 px-4 py-2 bg-brand-50 border-b border-rule flex-wrap">
        {editable && (
          <Tooltip title="Drag to rearrange">
            <span className="cursor-grab text-lg text-slate-500 px-1 select-none" role="button" aria-label="Drag to rearrange"
              onMouseDown={() => setArmed(id)} onMouseUp={() => setArmed(null)} onTouchStart={() => setArmed(id)}><HolderOutlined /></span>
          </Tooltip>
        )}
        <strong className="flex-1">{title}{dirty ? " •" : ""}</strong>
        {editable && (
          <>
            <Button size="small" type="text" icon={<ArrowUpOutlined />} disabled={first} onClick={() => onMove(-1)} aria-label="Move up" />
            <Button size="small" type="text" icon={<ArrowDownOutlined />} disabled={last} onClick={() => onMove(1)} aria-label="Move down" />
            <Segmented size="small" value={align} onChange={(v) => onLayout({ align: v })}
              options={ALIGNS.map((a) => ({ value: a.value, label: <Tooltip title={a.tip}><span aria-label={a.tip}>{a.icon}</span></Tooltip> }))} />
          </>
        )}
      </header>
      <div className="p-4">
        <div ref={box} onPointerDown={(e) => { if (e.target === box.current) grabbed.current = true; }}
          className={`${MARGIN[align]} max-w-full min-w-[280px] ${editable && align !== "full" ? "resize-x overflow-auto" : ""}`}
          style={align === "full" ? { width: "100%" } : { width: width ? `${width}px` : "fit-content" }}>
          {children}
        </div>
        {editable && align !== "full" && <p className="text-xs text-slate-400 mt-1 mb-0">Drag the bottom-right corner of the table to resize it.</p>}
      </div>
    </section>
  );
}
