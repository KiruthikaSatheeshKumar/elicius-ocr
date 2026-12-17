import Plotly from "plotly.js-dist-min";
import { api } from "../api";
import { BOARD, boardLayout, buildFigure, configOfPlot, datasetOfTable } from "./chartModel.js";

const PX = 1.1;   // pixels per board unit: a chart is drawn at the size of its box on the Plots board (a 1100 px wide board), so the PDF and Excel show the same proportions as the screen

/** PNG data URLs (by plot id) of every saved chart of a logbook, drawn by Plotly from the same figure the Plots panel shows (all chart types, 3D included).
 *  A chart that cannot be drawn is left out and the server falls back to its own drawing for it. */
export async function renderPlotImages(lbId, tables) {
  const out = {};
  let plots = [];
  try { plots = await api(`/logbooks/${lbId}/plots`); } catch { return out; }
  const lay = boardLayout(plots);
  for (const p of plots) {
    try {
      const t = tables.find((x) => x.id === p.table_id); if (!t) continue;
      const fig = buildFigure(configOfPlot(p), datasetOfTable(t)); if (!fig.data) continue;
      const box = lay[p.id], width = Math.round((box.w - BOARD.PAD) * PX), height = Math.round((box.h - BOARD.HEAD - BOARD.PAD) * PX);
      const layout = { ...fig.layout, width, height, autosize: false, paper_bgcolor: "#ffffff", plot_bgcolor: "#ffffff" };
      out[p.id] = await Plotly.toImage({ data: fig.data, layout }, { format: "png", width, height, scale: 2 });
    } catch { /* this chart is exported without a picture */ }
  }
  return out;
}
