import { barcodeSymbol } from '../lib/barcodeSymbol.js';

/** A barcode drawn as SVG, with a quiet zone of 10 modules each side and the code in text below. */
export function BarcodeSvg({ value, height = 40 }: { value: string; height?: number }) {
  const { modules, type } = barcodeSymbol(value);
  const quiet = 10;
  const width = modules.length + quiet * 2;
  const bars: { x: number; w: number }[] = [];
  modules.forEach((bar, i) => {
    if (!bar) return;
    const last = bars.at(-1);
    if (last && last.x + last.w === i + quiet) last.w += 1;
    else bars.push({ x: i + quiet, w: 1 });
  });
  return (
    <svg
      className="barcode"
      viewBox={`0 0 ${width} ${height + 12}`}
      role="img"
      aria-label={`${type} ${value}`}
      shapeRendering="crispEdges"
    >
      <rect width={width} height={height + 12} fill="#fff" />
      {bars.map((bar) => (
        <rect key={bar.x} x={bar.x} y={0} width={bar.w} height={height} fill="#000" />
      ))}
      <text x={width / 2} y={height + 10} textAnchor="middle" fontSize="10" fontFamily="monospace">
        {value}
      </text>
    </svg>
  );
}
