import * as M from "./sheetModel.js";
import { designStyle } from "./Sheet.jsx";

/**
 * A free-cell sheet as members see it: the designer's cells exactly as laid out (merges, sizes, formatting), with
 * the fill-in cells as inputs. `values` is { "r,c": text }. Pass onChange=null for a read-only view.
 * canOverwrite=false (contributors) lets members fill empty cells but not change what is already entered.
 */
export default function FreeSheet({ cfg, values = {}, onChange, canOverwrite = true }) {
  const reg = M.freeOf(cfg), n = reg.cols, font = cfg.font || { name: "Calibri", size: 11 };
  const total = Array.from({ length: n }, (_, c) => reg.widths[c] ?? M.DEFAULT_COL).reduce((a, b) => a + b, 0);
  const set = (k, v) => { const next = { ...values }; if (v === "") delete next[k]; else next[k] = v; onChange(next); };

  return (
    <table className="border-collapse table-fixed" style={{ width: "100%", minWidth: total, fontFamily: `${font.name}, Calibri, Arial, sans-serif` }}>
      <colgroup>{Array.from({ length: n }, (_, c) => <col key={c} style={{ width: reg.widths[c] ?? M.DEFAULT_COL }} />)}</colgroup>
      <tbody>
        {M.layoutRegion(reg, n).map((row) => (
          <tr key={row.r} style={{ height: row.height }}>
            {row.cells.map(({ c, rowSpan, colSpan, cell }) => {
              const k = M.key(row.r, c), v = values[k] ?? "";
              const off = !onChange || (!canOverwrite && v !== "");
              const style = { ...designStyle(cell, { font }), wordBreak: "break-word" };
              const field = { font: "inherit", color: "inherit", textAlign: cell.align || "left", background: "transparent", border: 0, outline: "none", width: "100%", height: "100%", minHeight: row.height - 2, padding: "0 8px" };
              const label = `${cell.t || "Cell"} (row ${row.r + 1}, column ${c + 1})`;
              return (
                <td key={c} rowSpan={rowSpan} colSpan={colSpan} style={cell.input ? { ...style, padding: 0, backgroundColor: cell.bg || (off ? undefined : "#FFFBE6") } : style}>
                  {!cell.input ? cell.t
                    : cell.input === "dropdown" ? (
                      <select aria-label={label} disabled={off} value={v} onChange={(e) => set(k, e.target.value)} style={field}>
                        <option value="">{cell.t || ""}</option>
                        {(cell.options || []).map((o) => <option key={o} value={o}>{o}</option>)}
                      </select>
                    ) : cell.input === "checkbox" ? (
                      <div className="flex items-center justify-center" style={{ minHeight: row.height - 2 }}>
                        <input type="checkbox" aria-label={label} disabled={off} checked={v === "true"} onChange={(e) => set(k, e.target.checked ? "true" : "")} className="w-4 h-4" />
                      </div>
                    ) : (
                      <input type="text" aria-label={label} placeholder={cell.t || ""} disabled={off} value={v} maxLength={2000} onChange={(e) => set(k, e.target.value)} style={field} />
                    )}
                </td>
              );
            })}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
