import React from 'react'
import { Icon } from './Icon'

/* ------------------------------- Switch -------------------------------- */
export function Switch({
  checked,
  onChange,
  disabled
}: {
  checked: boolean
  onChange(v: boolean): void
  disabled?: boolean
}): JSX.Element {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`m3-focus relative h-8 w-[52px] shrink-0 rounded-m3-full border-2 transition-colors duration-300 ease-m3-standard disabled:opacity-40 ${
        checked ? 'border-primary bg-primary' : 'border-outline bg-surface-container-highest'
      }`}
    >
      <span
        className={`absolute top-1/2 flex -translate-y-1/2 items-center justify-center rounded-m3-full transition-all duration-300 ease-m3-emphasized ${
          checked
            ? 'left-[24px] h-6 w-6 bg-on-primary'
            : 'left-[6px] h-4 w-4 bg-outline'
        }`}
      >
        {checked && <Icon name="check" className="text-[16px] text-primary" />}
      </span>
    </button>
  )
}

/* ------------------------------- Slider -------------------------------- */
export function Slider({
  value,
  min,
  max,
  step = 1,
  onChange,
  label,
  format
}: {
  value: number
  min: number
  max: number
  step?: number
  onChange(v: number): void
  label?: string
  format?: (v: number) => string
}): JSX.Element {
  const pct = ((value - min) / (max - min)) * 100
  return (
    <div className="w-full">
      {label && (
        <div className="mb-1.5 flex items-center justify-between text-xs text-on-surface-variant">
          <span>{label}</span>
          <span className="font-mono text-on-surface">{format ? format(value) : value}</span>
        </div>
      )}
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="m3-slider w-full"
        style={{ ['--pct' as any]: `${pct}%` }}
      />
      <style>{`
        .m3-slider { -webkit-appearance: none; height: 20px; background: transparent; cursor: pointer; }
        .m3-slider::-webkit-slider-runnable-track {
          height: 6px; border-radius: 9999px;
          background: linear-gradient(to right, hsl(var(--md-primary)) 0%, hsl(var(--md-primary)) var(--pct), hsl(var(--md-surface-container-highest)) var(--pct), hsl(var(--md-surface-container-highest)) 100%);
        }
        .m3-slider::-webkit-slider-thumb {
          -webkit-appearance: none; margin-top: -6px; height: 18px; width: 18px; border-radius: 9999px;
          background: hsl(var(--md-primary)); border: 2px solid hsl(var(--md-surface));
          box-shadow: 0 0 0 0 hsl(var(--md-primary) / 0.3); transition: box-shadow .2s, transform .2s;
        }
        .m3-slider:hover::-webkit-slider-thumb { box-shadow: 0 0 0 8px hsl(var(--md-primary) / 0.18); }
        .m3-slider:active::-webkit-slider-thumb { transform: scale(1.1); box-shadow: 0 0 0 10px hsl(var(--md-primary) / 0.22); }
      `}</style>
    </div>
  )
}

/* ------------------------------- Select -------------------------------- */
export function Select({
  value,
  onChange,
  options,
  label,
  className = ''
}: {
  value: string
  onChange(v: string): void
  options: { value: string; label: string; disabled?: boolean }[]
  label?: string
  className?: string
}): JSX.Element {
  return (
    <label className={`relative block ${className}`}>
      {label && <span className="mb-1.5 block text-xs text-on-surface-variant">{label}</span>}
      <div className="relative">
        <select
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className="m3-focus h-11 w-full appearance-none rounded-m3-sm border border-outline-variant bg-surface-container-high px-4 pr-10 text-sm text-on-surface transition hover:border-outline"
        >
          {options.map((o) => (
            <option key={o.value} value={o.value} disabled={o.disabled} className="bg-surface-container-high">
              {o.label}
            </option>
          ))}
        </select>
        <Icon name="expand_more" className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[20px] text-on-surface-variant" />
      </div>
    </label>
  )
}

/* ------------------------------ TextField ------------------------------ */
interface TextFieldProps extends React.InputHTMLAttributes<HTMLInputElement> {
  label?: string
  icon?: string
  hint?: string
  error?: string
}

export function TextField({ label, icon, hint, error, className = '', ...rest }: TextFieldProps): JSX.Element {
  return (
    <label className={`block ${className}`}>
      {label && <span className="mb-1.5 block text-xs text-on-surface-variant">{label}</span>}
      <div
        className={`flex h-11 items-center gap-2 rounded-m3-sm border bg-surface-container-high px-3 transition ${
          error ? 'border-error' : 'border-outline-variant focus-within:border-primary'
        }`}
      >
        {icon && <Icon name={icon} className="text-[20px] text-on-surface-variant" />}
        <input
          {...rest}
          className="h-full w-full bg-transparent text-sm text-on-surface placeholder:text-on-surface-variant/60 focus:outline-none"
        />
      </div>
      {error ? (
        <span className="mt-1 block text-xs text-error">{error}</span>
      ) : hint ? (
        <span className="mt-1 block text-xs text-on-surface-variant">{hint}</span>
      ) : null}
    </label>
  )
}

/* ----------------------------- Segmented ------------------------------- */
export function Segmented({
  value,
  onChange,
  options,
  className = ''
}: {
  value: string
  onChange(v: string): void
  options: { value: string; label: string; icon?: string }[]
  className?: string
}): JSX.Element {
  return (
    <div className={`inline-flex rounded-m3-full border border-outline-variant bg-surface-container p-1 ${className}`}>
      {options.map((o) => (
        <button
          key={o.value}
          onClick={() => onChange(o.value)}
          className={`m3-focus flex items-center gap-1.5 rounded-m3-full px-4 py-1.5 text-xs font-medium transition-all duration-200 ${
            value === o.value
              ? 'bg-secondary-container text-on-secondary-container shadow-sm'
              : 'text-on-surface-variant hover:text-on-surface'
          }`}
        >
          {o.icon && <Icon name={o.icon} className="text-[16px]" />}
          {o.label}
        </button>
      ))}
    </div>
  )
}
