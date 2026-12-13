import React from 'react'

interface IconProps {
  name: string
  className?: string
  filled?: boolean
  size?: number
  style?: React.CSSProperties
}

/** Material Symbols rounded icon. */
export function Icon({ name, className = '', filled = true, size, style }: IconProps): JSX.Element {
  return (
    <span
      aria-hidden
      className={`msym ${filled ? '' : 'msym-outline'} select-none ${className}`}
      style={{ fontSize: size, ...style }}
    >
      {name}
    </span>
  )
}
