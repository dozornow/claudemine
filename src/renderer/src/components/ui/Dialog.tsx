import React, { useEffect } from 'react'
import { createPortal } from 'react-dom'
import { Icon } from './Icon'
import { IconButton } from './Button'

interface DialogProps {
  open: boolean
  onClose(): void
  title?: string
  icon?: string
  children: React.ReactNode
  actions?: React.ReactNode
  width?: string
  dismissible?: boolean
}

export function Dialog({
  open,
  onClose,
  title,
  icon,
  children,
  actions,
  width = 'max-w-lg',
  dismissible = true
}: DialogProps): JSX.Element | null {
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && dismissible) onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, dismissible, onClose])

  if (!open) return null

  return createPortal(
    <div className="fixed inset-0 z-[90] flex items-center justify-center p-6">
      <div
        className="absolute inset-0 animate-m3-fade-in bg-black/50 backdrop-blur-sm"
        onClick={() => dismissible && onClose()}
      />
      <div
        className={`m3-glass-strong relative z-10 w-full ${width} animate-m3-scale-in overflow-hidden rounded-m3-xl border border-outline-variant/40 shadow-2xl`}
      >
        {(title || icon) && (
          <div className="flex items-center justify-between gap-3 px-6 pb-2 pt-6">
            <div className="flex items-center gap-3">
              {icon && (
                <span className="flex h-10 w-10 items-center justify-center rounded-m3-md bg-primary/15 text-primary">
                  <Icon name={icon} className="text-[22px]" />
                </span>
              )}
              <h3 className="m3-title-md text-on-surface">{title}</h3>
            </div>
            {dismissible && <IconButton icon="close" size="sm" onClick={onClose} label="Закрыть" />}
          </div>
        )}
        <div className="m3-scroll max-h-[70vh] px-6 py-4 text-sm text-on-surface">{children}</div>
        {actions && <div className="flex justify-end gap-2 px-6 pb-6 pt-2">{actions}</div>}
      </div>
    </div>,
    document.body
  )
}
