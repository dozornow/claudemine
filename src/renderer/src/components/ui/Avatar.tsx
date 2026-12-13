import React, { useState } from 'react'
import { Icon } from './Icon'
import type { Account } from '@shared/types'

/** Minecraft player head rendered from the account skin, with a graceful fallback. */
export function PlayerHead({
  account,
  size = 56,
  className = ''
}: {
  account?: Account | null
  size?: number
  className?: string
}): JSX.Element {
  const [failed, setFailed] = useState(false)
  const uuid = account?.uuid?.replace(/-/g, '')
  const src = uuid ? `https://crafatar.com/avatars/${uuid}?size=${Math.min(128, size * 2)}&overlay` : ''

  if (!uuid || failed) {
    return (
      <span
        className={`flex shrink-0 items-center justify-center rounded-m3-md bg-gradient-to-br from-primary/30 to-secondary/25 font-semibold text-primary ${className}`}
        style={{ width: size, height: size, fontSize: size * 0.4 }}
      >
        {account?.username?.[0]?.toUpperCase() ?? <Icon name="person" style={{ fontSize: size * 0.5 }} />}
      </span>
    )
  }

  return (
    <img
      src={src}
      onError={() => setFailed(true)}
      width={size}
      height={size}
      alt={account?.username ?? 'player'}
      className={`shrink-0 rounded-m3-md bg-surface-container-high object-cover ${className}`}
      style={{ width: size, height: size, imageRendering: 'pixelated' }}
    />
  )
}

/** Full-body render used on the profile page. */
export function PlayerBody({ account, height = 200 }: { account?: Account | null; height?: number }): JSX.Element {
  const [failed, setFailed] = useState(false)
  const uuid = account?.uuid?.replace(/-/g, '')
  if (!uuid || failed) {
    return (
      <div className="flex items-center justify-center" style={{ height }}>
        <PlayerHead account={account} size={96} />
      </div>
    )
  }
  return (
    <img
      src={`https://crafatar.com/renders/body/${uuid}?size=256&overlay`}
      onError={() => setFailed(true)}
      alt={account?.username ?? 'player'}
      style={{ height, imageRendering: 'pixelated' }}
      className="drop-shadow-2xl"
    />
  )
}
