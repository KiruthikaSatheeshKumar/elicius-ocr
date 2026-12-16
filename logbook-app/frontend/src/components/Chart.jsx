// Small dependency-free SVG chart: bars for categories, lines for time series.
const COLORS = ["#4472C4", "#B8661B", "#1b6b3a", "#a32626", "#6a4c93"];

export default function Chart({ labels, series, kind = "bar", unit = "", xLabel = "", yLabel = "" }) {
  const W = 760, H = 280, L = yLabel ? 70 : 56, R = 12, T = 12, B = xLabel ? 84 : 70, iw = W - L - R, ih = H - T - B;
  const all = series.flatMap((s) => s.values).filter((v) => v != null);
  if (!all.length) return <p>No numeric values to chart.</p>;
  let lo = Math.min(0, ...all), hi = Math.max(...all); if (hi === lo) hi = lo + 1;
  const y = (v) => T + ih - ((v - lo) / (hi - lo)) * ih;
  const step = iw / Math.max(labels.length, 1), x = (i) => L + step * i + step / 2;
  const every = Math.ceil(labels.length / 14);
  const ticks = Array.from({ length: 5 }, (_, i) => lo + ((hi - lo) * i) / 4);
  const bw = Math.min(40, (step * 0.8) / series.length);
  return (
    <svg className="chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Chart" style={{ width: "100%", maxWidth: W }}>
      {ticks.map((t, i) => <g key={i}><line x1={L} x2={W - R} y1={y(t)} y2={y(t)} stroke="#c5d0ce" /><text x={L - 6} y={y(t) + 4} textAnchor="end">{Number(t.toFixed(2))}{unit}</text></g>)}
      {series.map((s, k) => kind === "bar"
        ? s.values.map((v, i) => v != null && <rect key={`${k}-${i}`} x={x(i) - (bw * series.length) / 2 + k * bw} y={Math.min(y(v), y(0))} width={bw - 2} height={Math.abs(y(v) - y(0))} fill={COLORS[k % 5]}><title>{`${s.name}, ${labels[i]}: ${v}`}</title></rect>)
        : <g key={k}><polyline fill="none" stroke={COLORS[k % 5]} strokeWidth="2" points={s.values.map((v, i) => v != null && `${x(i)},${y(v)}`).filter(Boolean).join(" ")} />
            {s.values.map((v, i) => v != null && <circle key={i} cx={x(i)} cy={y(v)} r="3" fill={COLORS[k % 5]}><title>{`${s.name}, ${labels[i]}: ${v}`}</title></circle>)}</g>)}
      {labels.map((l, i) => i % every === 0 && <text key={i} transform={`translate(${x(i)},${H - B + 14}) rotate(40)`}>{String(l).slice(0, 18)}</text>)}
      {xLabel && <text x={L + iw / 2} y={H - 4} textAnchor="middle" fontWeight="600">{xLabel}</text>}
      {yLabel && <text transform={`translate(12,${T + ih / 2}) rotate(-90)`} textAnchor="middle" fontWeight="600">{yLabel}</text>}
      {series.length > 1 && series.map((s, k) => <g key={k} transform={`translate(${L + k * 150},${H - 8})`}><rect width="10" height="10" fill={COLORS[k % 5]} /><text x="14" y="9">{s.name}</text></g>)}
    </svg>
  );
}
