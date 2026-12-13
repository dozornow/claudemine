import React from 'react'

/** Stylised Claude-style starburst mark (coral petals). */
export function ClaudeMark({ className = '' }: { className?: string }): JSX.Element {
  const spokes = Array.from({ length: 9 }, (_, i) => i * 40)
  return (
    <svg viewBox="0 0 100 100" className={className} aria-hidden="true">
      {spokes.map((a) => (
        <g key={a} transform={`rotate(${a} 50 50)`}>
          <rect x="46.2" y="9" width="7.6" height="37" rx="3.8" fill="currentColor" />
        </g>
      ))}
      <circle cx="50" cy="50" r="7.5" fill="currentColor" />
    </svg>
  )
}