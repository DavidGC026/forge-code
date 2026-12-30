const RADIUS = 118;
const ticks = Array.from({ length: 72 }, (_, index) => index);
const cardinals = [0, 90, 180, 270];

/** A point on the dial, clockwise from twelve o'clock. */
function arc(radius: number, from: number, to: number): string {
  const at = (degrees: number) => {
    const angle = (degrees - 90) * Math.PI / 180;
    return `${(radius * Math.cos(angle)).toFixed(2)} ${(radius * Math.sin(angle)).toFixed(2)}`;
  };
  return `M${at(from)}A${radius} ${radius} 0 0 1 ${at(to)}`;
}

/**
 * Home emblem: the dial of the Xiuhcóatl desktop around the three Forge bars,
 * read as the equalizer and orbit of Disaylix. It settles once when the home
 * screen opens and then stays still, so an idle editor does not keep painting.
 */
export default function ForgeInstrument() {
  return (
    <svg className="forge-instrument" viewBox="-140 -140 280 280" aria-hidden="true" focusable="false">
      <defs>
        <radialGradient id="forge-instrument-core">
          <stop offset="0" stopColor="#3A101A" />
          <stop offset=".72" stopColor="#1C0C12" />
          <stop offset="1" stopColor="#0F090D" />
        </radialGradient>
        <linearGradient id="forge-instrument-orbit">
          <stop offset="0" stopColor="#EE2347" />
          <stop offset="1" stopColor="#FFD881" />
        </linearGradient>
      </defs>
      <circle r="94" fill="url(#forge-instrument-core)" stroke="#E7C66A" strokeOpacity=".5" />
      <g className="forge-instrument-dial">
        <circle r={RADIUS} fill="none" stroke="#E7C66A" strokeOpacity=".28" />
        {ticks.map(tick => (
          <line key={tick} y1={-RADIUS + 1} y2={-RADIUS + (tick % 6 ? 5 : 11)} transform={`rotate(${tick * 5})`}
            stroke="#E7C66A" strokeOpacity={tick % 6 ? .38 : .95} strokeWidth={tick % 6 ? 1 : 1.6} />
        ))}
        {cardinals.map(angle => (
          <g key={angle}>
            <path d={arc(126, angle + 9, angle + 24)} className="forge-instrument-ember" />
            <path d={arc(126, angle - 24, angle - 9)} className="forge-instrument-ember" />
            <path d={arc(103, angle + 28, angle + 62)} fill="none" stroke="#E7C66A" strokeOpacity=".6" strokeWidth="1.6" />
            <path d="M0-134L5-126L0-118L-5-126Z" fill="#FFE3A3" transform={`rotate(${angle})`} />
          </g>
        ))}
      </g>
      <g transform="rotate(-18)" fill="none" stroke="url(#forge-instrument-orbit)" strokeWidth="2.4" strokeLinecap="round">
        <path d="M-82 0A82 25 0 0 1 82 0" strokeOpacity=".35" />
      </g>
      <g transform="skewX(-15)">
        <rect className="forge-instrument-bar" x="-35" y="-16" width="16" height="37" rx="3" fill="#FFD881" />
        <rect className="forge-instrument-bar" x="-8" y="-43" width="16" height="86" rx="3" fill="#FFD881" />
        <rect className="forge-instrument-bar" x="19" y="-25" width="16" height="52" rx="3" fill="#EE2347" />
      </g>
      <g transform="rotate(-18)" fill="none" stroke="url(#forge-instrument-orbit)" strokeWidth="2.4" strokeLinecap="round">
        <path className="forge-instrument-orbit" pathLength="1" d="M-82 0A82 25 0 0 0 82 0" />
        <circle className="forge-instrument-node" cx="58" cy="17.7" r="4.5" fill="#FFF5E6" stroke="none" />
      </g>
    </svg>
  );
}
