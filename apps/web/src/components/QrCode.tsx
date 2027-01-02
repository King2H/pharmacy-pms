import qrcode from 'qrcode-generator';

/**
 * A QR code drawn as SVG, with the quiet zone of 4 modules the standard asks for. Error correction M: the codes
 * here are read off a screen, close up. The text is never shown in it; say what it is with `label`.
 */
export function QrCode({ value, label, size = 200 }: { value: string; label: string; size?: number }) {
  const code = qrcode(0, 'M');
  code.addData(value);
  code.make();
  const count = code.getModuleCount();
  const quiet = 4;
  const side = count + quiet * 2;
  let path = '';
  for (let row = 0; row < count; row++) {
    for (let col = 0; col < count; col++) {
      if (code.isDark(row, col)) path += `M${col + quiet} ${row + quiet}h1v1h-1z`;
    }
  }
  return (
    <svg
      className="my-2 block rounded-sm border border-border"
      viewBox={`0 0 ${side} ${side}`}
      width={size}
      height={size}
      role="img"
      aria-label={label}
      shapeRendering="crispEdges"
    >
      <rect width={side} height={side} fill="#fff" />
      <path d={path} fill="#000" />
    </svg>
  );
}
