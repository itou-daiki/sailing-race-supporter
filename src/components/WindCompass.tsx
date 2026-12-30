import { formatTrueBearing } from '../../shared/trueBearing'

// The dial is north-up like the chart. The arrow starts on the side
// the wind comes from, and points downwind.
export function WindCompass({ degrees, knots }: { degrees: number; knots: number }) {
  return (
    <div className="wind-compass">
      <svg viewBox="-62 -62 124 124" aria-hidden="true">
        <circle r="53" fill="white" stroke="currentColor" strokeWidth="1.5" />
        {Array.from({ length: 72 }, (_, i) => (
          <path key={i} transform={`rotate(${i * 5})`} d={`M0 -52v${i % 6 === 0 ? 8 : 3}`}
            stroke="currentColor" strokeWidth={i % 6 === 0 ? 2 : 0.8} />
        ))}
        <g fill="currentColor" fontSize="13" fontWeight="700" textAnchor="middle">
          <text y="-30">N</text><text y="39">S</text>
          <text x="-34" y="5">W</text><text x="34" y="5">E</text>
        </g>
        <g transform={`rotate(${degrees})`} fill="#075bb8">
          <path d="M-6 -59H6L0 -47Z" fill="#ae4309" />
          <path d="M-3 -22H3V4H11L0 25L-11 4H-3Z" />
        </g>
      </svg>
      <span>風向 <b>{formatTrueBearing(degrees, { padInteger: 3 })}</b></span>
      <span>{knots.toFixed(1)} kt</span>
    </div>
  )
}
