import React from 'react'
import { Icon } from './Icon'

interface CardProps extends React.HTMLAttributes<HTMLDivElement> {
  elevated?: boolean
  glass?: boolean
  interactive?: boolean
}

export function Card({ elevated, glass, interactive, className = '', children, ...rest }: CardProps): JSX.Element {
  return (
    <div
      {...rest}
      className={`${
        glass ? 'm3-glass' : elevated ? 'm3-card-elevated' : 'm3-card'
      } rounded-m3-lg ${interactive ? 'cursor-pointer hover:border-primary/40 hover:-translate-y-0.5' : ''} ${className}`}
    >
      {children}
    </div>
  )
}

export function SectionTitle({
  icon,
  title,
  subtitle,
  action
}: {
  icon?: string
  title: string
  subtitle?: string
  action?: React.ReactNode
}): JSX.Element {
  return (
    <div className="mb-4 flex items-end justify-between gap-4">
      <div className="flex items-center gap-3">
        {icon && (
          <span className="flex h-9 w-9 items-center justify-center rounded-m3-md bg-primary/15 text-primary">
            <Icon name={icon} className="text-[20px]" />
          </span>
        )}
        <div>
          <h2 className="m3-title-md text-on-surface">{title}</h2>
          {subtitle && <p className="text-xs text-on-surface-variant">{subtitle}</p>}
        </div>
      </div>
      {action}
    </div>
  )
}

export function PageHeader({
  title,
  subtitle,
  icon,
  children
}: {
  title: string
  subtitle?: string
  icon?: string
  children?: React.ReactNode
}): JSX.Element {
  return (
    <div className="mb-6 flex items-center justify-between gap-6">
      <div className="flex items-center gap-4">
        {icon && (
          <span className="flex h-12 w-12 items-center justify-center rounded-m3-lg bg-gradient-to-br from-primary/25 to-secondary/20 text-primary">
            <Icon name={icon} className="text-[26px]" />
          </span>
        )}
        <div>
          <h1 className="m3-title-lg text-on-surface">{title}</h1>
          {subtitle && <p className="text-sm text-on-surface-variant">{subtitle}</p>}
        </div>
      </div>
      {children && <div className="flex items-center gap-2">{children}</div>}
    </div>
  )
}
