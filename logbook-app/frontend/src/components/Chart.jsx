import { useEffect, useRef } from "react";
import Plotly from "plotly.js-dist-min";   // the one chart library of the app

/** Draws a figure from chartModel.buildFigure with Plotly: hover values, zoom and pan, legend toggling, PNG export from the toolbar, resizes with its container. */
export default function Chart({ figure, filename = "chart" }) {
  const el = useRef(null), ok = !!figure?.data;
  useEffect(() => {
    const node = el.current; if (!node || !ok) return;
    Plotly.react(node, figure.data, figure.layout, { responsive: true, displaylogo: false, scrollZoom: true, toImageButtonOptions: { format: "png", filename: String(filename).replace(/[^\w\- ]+/g, "").slice(0, 60) || "chart", scale: 2 } });
  }, [figure, filename, ok]);
  useEffect(() => {   // a chart drawn while its modal or card is still animating needs a resize once the box has its real width
    const node = el.current; if (!node || !ok || !window.ResizeObserver) return;
    const ro = new ResizeObserver(() => { if (node.offsetWidth) Plotly.Plots.resize(node); }); ro.observe(node);
    return () => ro.disconnect();
  }, [ok]);
  useEffect(() => { const node = el.current; return () => { if (node) Plotly.purge(node); }; }, [ok]);
  if (figure?.error) return <p className="text-slate-500">{figure.error}</p>;
  if (!ok) return <p className="text-slate-500">No numeric values to chart.</p>;
  return <div ref={el} role="img" aria-label="Chart" style={{ width: "100%" }} />;
}
