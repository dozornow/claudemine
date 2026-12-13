import React from 'react'
import { Icon } from './Icon'

export function Progress({ value, className = '' }: { value: number; className?: string }): JSX.Element {
  return (
    <div className={`h-1.5 w-full overflow-hidden rounded-m3-full bg-surface-container-highest ${className}`}>
      <div
        className="h-full rounded-m3-full bg-gradient-to-r from-primary to-secondary transition-[width] duration-300 ease-m3-standard"
        style={{ width: `${Math.max(0, Math.min(100, value * 100))}%` }}
      />
    </div>
  )
}

export function Spinner({ size = 24, className = '' }: { size?: number; className?: string }): JSX.Element {
  return <Icon name="progress_activity" size={size} className={`animate-spin ${className}`} />
}

export function Skeleton({ className = '' }: { className?: string }): JSX.Element {
  return <div className={`m3-shimmer rounded-m3-md ${className}`} />
}

export function Badge({
  children,
  tone = 'neutral',
  icon,
  className = ''
}: {
  children: React.ReactNode
  tone?: 'neutral' | 'primary' | 'secondary' | 'success' | 'warning' | 'error'
  icon?: string
  className?: string
}): JSX.Element {
  const tones: Record<string, string> = {
    neutral: 'bg-surface-container-highest text-on-surface-variant',
    primary: 'bg-primary/15 text-primary',
    secondary: 'bg-secondary/15 text-secondary',
    success: 'bg-primary/15 text-primary',
    warning: 'bg-tertiary/15 text-tertiary',
    error: 'bg-error/15 text-error'
  }
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-m3-full px-2.5 py-1 text-[11px] font-medium ${tones[tone]} ${className}`}
    >
      {icon && <Icon name={icon} className="text-[14px]" />}
      {children}
    </span>
  )
}

export function EmptyState({
  icon,
  title,
  description,
  action
}: {
  icon: string
  title: string
  description?: string
  action?: React.ReactNode
}): JSX.Element {
  return (
    <div className="flex flex-col items-center justify-center gap-3 rounded-m3-lg border border-dashed border-outline-variant/60 px-6 py-14 text-center">
      <span className="flex h-16 w-16 items-center justify-center rounded-m3-full bg-surface-container-high text-on-surface-variant">
        <Icon name={icon} className="text-[32px]" />
      </span>
      <div className="m3-title-md text-on-surface">{title}</div>
      {description && <p className="max-w-md text-sm text-on-surface-variant">{description}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  )
}

export function Stat({
  icon,
  label,
  value,
  tone = 'primary'
}: {
  icon: string
  label: string
  value: string
  tone?: 'primary' | 'secondary' | 'tertiary'
}): JSX.Element {
  const toneCls = {
    primary: 'text-primary',
    secondary: 'text-secondary',
    tertiary: 'text-tertiary'
  }[tone]
  return (
    <div className="flex items-center gap-3 rounded-m3-md bg-surface-container-high/60 p-3">
      <span className={`flex h-10 w-10 items-center justify-center rounded-m3-md bg-surface-container-highest ${toneCls}`}>
        <Icon name={icon} className="text-[20px]" />
      </span>
      <div className="min-w-0">
        <div className="text-[11px] uppercase tracking-wide text-on-surface-variant">{label}</div>
        <div className="truncate text-sm font-semibold text-on-surface">{value}</div>
      </div>
    </div>
  )
}
