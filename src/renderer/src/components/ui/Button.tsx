import React from 'react'
import { Icon } from './Icon'

type Variant = 'filled' | 'tonal' | 'outlined' | 'text' | 'elevated' | 'danger'
type Size = 'sm' | 'md' | 'lg'

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant
  size?: Size
  icon?: string
  trailingIcon?: string
  loading?: boolean
  fullWidth?: boolean
}

const VARIANT: Record<Variant, string> = {
  filled:
    'bg-primary text-on-primary hover:brightness-110 active:brightness-95 shadow-sm hover:shadow-md hover:shadow-primary/25',
  tonal:
    'bg-secondary-container text-on-secondary-container hover:brightness-105 active:brightness-95',
  outlined:
    'border border-outline text-primary hover:bg-primary/10 active:bg-primary/15',
  text: 'text-primary hover:bg-primary/10 active:bg-primary/15',
  elevated:
    'bg-surface-container-high text-primary shadow-md hover:shadow-lg hover:bg-surface-container-highest',
  danger:
    'bg-error-container text-on-error-container hover:brightness-110 active:brightness-95'
}

const SIZE: Record<Size, string> = {
  sm: 'h-8 px-3 text-xs gap-1.5 rounded-m3-full',
  md: 'h-10 px-5 text-sm gap-2 rounded-m3-full',
  lg: 'h-12 px-7 text-base gap-2.5 rounded-m3-full'
}

export function Button({
  variant = 'filled',
  size = 'md',
  icon,
  trailingIcon,
  loading,
  fullWidth,
  className = '',
  children,
  disabled,
  ...rest
}: ButtonProps): JSX.Element {
  return (
    <button
      {...rest}
      disabled={disabled || loading}
      className={`m3-focus relative inline-flex items-center justify-center font-medium transition-all duration-200 ease-m3-standard disabled:cursor-not-allowed disabled:opacity-40 ${VARIANT[variant]} ${SIZE[size]} ${
        fullWidth ? 'w-full' : ''
      } ${className}`}
    >
      {loading ? (
        <Icon name="progress_activity" className="animate-spin text-[18px]" />
      ) : (
        icon && <Icon name={icon} className={size === 'sm' ? 'text-[16px]' : 'text-[18px]'} />
      )}
      {children && <span className="truncate">{children}</span>}
      {trailingIcon && <Icon name={trailingIcon} className={size === 'sm' ? 'text-[16px]' : 'text-[18px]'} />}
    </button>
  )
}

interface IconButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  icon: string
  variant?: 'standard' | 'filled' | 'tonal' | 'outlined'
  size?: 'sm' | 'md' | 'lg'
  filled?: boolean
  label?: string
}

const ICON_VARIANT: Record<NonNullable<IconButtonProps['variant']>, string> = {
  standard: 'text-on-surface-variant hover:bg-on-surface/10 hover:text-on-surface',
  filled: 'bg-primary text-on-primary hover:brightness-110',
  tonal: 'bg-secondary-container text-on-secondary-container hover:brightness-105',
  outlined: 'border border-outline text-on-surface-variant hover:bg-on-surface/10'
}

const ICON_SIZE = { sm: 'h-8 w-8 text-[18px]', md: 'h-10 w-10 text-[20px]', lg: 'h-12 w-12 text-[24px]' }

export function IconButton({
  icon,
  variant = 'standard',
  size = 'md',
  filled,
  label,
  className = '',
  ...rest
}: IconButtonProps): JSX.Element {
  return (
    <button
      {...rest}
      title={label}
      aria-label={label}
      className={`m3-focus inline-flex shrink-0 items-center justify-center rounded-m3-full transition-all duration-200 ease-m3-standard disabled:opacity-40 ${ICON_VARIANT[variant]} ${ICON_SIZE[size]} ${className}`}
    >
      <Icon name={icon} filled={filled ?? true} />
    </button>
  )
}
