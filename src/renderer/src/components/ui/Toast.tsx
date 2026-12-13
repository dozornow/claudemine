import React, { createContext, useCallback, useContext, useEffect, useState } from 'react'
import { Icon } from './Icon'
import type { NotificationPayload } from '@shared/types'

export interface ToastItem {
  id: string
  kind: 'success' | 'error' | 'info' | 'warning' | 'lan'
  title: string
  message: string
  actionLabel?: string
  action?: () => void
}

interface ToastCtx {
  push(t: Omit<ToastItem, 'id'>): void
  dismiss(id: string): void
}

const Ctx = createContext<ToastCtx>({ push: () => {}, dismiss: () => {} })

const KIND_META: Record<
  ToastItem['kind'],
  { icon: string; tone: string; ring: string }
> = {
  success: { icon: 'check_circle', tone: 'text-primary', ring: 'ring-primary/40' },
  error: { icon: 'error', tone: 'text-error', ring: 'ring-error/40' },
  warning: { icon: 'warning', tone: 'text-tertiary', ring: 'ring-tertiary/40' },
  info: { icon: 'info', tone: 'text-secondary', ring: 'ring-secondary/40' },
  lan: { icon: 'wifi_tethering', tone: 'text-secondary', ring: 'ring-secondary/40' }
}

let counter = 0

export function ToastProvider({ children }: { children: React.ReactNode }): JSX.Element {
  const [items, setItems] = useState<ToastItem[]>([])

  const dismiss = useCallback((id: string) => {
    setItems((prev) => prev.filter((t) => t.id !== id))
  }, [])

  const push = useCallback(
    (t: Omit<ToastItem, 'id'>) => {
      const id = `t${Date.now()}-${counter++}`
      setItems((prev) => [...prev.slice(-4), { ...t, id }])
      setTimeout(() => dismiss(id), 6500)
    },
    [dismiss]
  )

  useEffect(() => {
    const unsub = window.claudemine.on.notification((n: NotificationPayload) => {
      push({ kind: n.kind, title: n.title, message: n.message })
    })
    return unsub
  }, [push])

  return (
    <Ctx.Provider value={{ push, dismiss }}>
      {children}
      <div className="pointer-events-none fixed bottom-6 right-6 z-[100] flex w-[380px] flex-col gap-3">
        {items.map((t) => {
          const meta = KIND_META[t.kind]
          return (
            <div
              key={t.id}
              className={`m3-glass-strong pointer-events-auto flex animate-m3-slide-up items-start gap-3 rounded-m3-lg p-4 shadow-2xl ring-1 ${meta.ring}`}
            >
              <Icon name={meta.icon} className={`mt-0.5 text-[22px] ${meta.tone}`} />
              <div className="min-w-0 flex-1">
                <div className="text-sm font-semibold text-on-surface">{t.title}</div>
                <div className="mt-0.5 text-xs leading-relaxed text-on-surface-variant">{t.message}</div>
              </div>
              <button
                className="m3-focus rounded-m3-full p-1 text-on-surface-variant transition hover:bg-on-surface/10"
                onClick={() => dismiss(t.id)}
              >
                <Icon name="close" className="text-[18px]" />
              </button>
            </div>
          )
        })}
      </div>
    </Ctx.Provider>
  )
}

export const useToast = (): ToastCtx => useContext(Ctx)
