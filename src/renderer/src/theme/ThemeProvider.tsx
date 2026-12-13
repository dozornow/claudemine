import React, { createContext, useContext, useEffect, useState } from 'react'

export type ThemeMode = 'dark' | 'light' | 'system' | 'gray'

export const ACCENTS: { id: string; name: string; hue: number }[] = [
  { id: 'violet', name: 'Фиолетовый', hue: 265 },
  { id: 'indigo', name: 'Индиго', hue: 245 },
  { id: 'blue', name: 'Синий', hue: 220 },
  { id: 'cyan', name: 'Голубой', hue: 195 },
  { id: 'teal', name: 'Бирюзовый', hue: 172 },
  { id: 'green', name: 'Зелёный', hue: 145 },
  { id: 'pink', name: 'Розовый', hue: 330 },
  { id: 'orange', name: 'Оранжевый', hue: 28 }
]

interface ThemeCtx {
  mode: ThemeMode
  accent: string
  setMode(mode: ThemeMode): void
  setAccent(accent: string): void
}

const Ctx = createContext<ThemeCtx>({
  mode: 'dark',
  accent: 'violet',
  setMode: () => {},
  setAccent: () => {}
})

export function ThemeProvider({ children }: { children: React.ReactNode }): JSX.Element {
  const [mode, setMode] = useState<ThemeMode>('dark')
  const [accent, setAccent] = useState('violet')

  useEffect(() => {
    window.claudemine.settings
      .get()
      .then((s) => {
        setMode(s.theme)
        setAccent(s.accent)
      })
      .catch(() => {})
  }, [])

  useEffect(() => {
    const root = document.documentElement
    const apply = (): void => {
      const effective =
        mode === 'system'
          ? window.matchMedia('(prefers-color-scheme: light)').matches
            ? 'light'
            : 'dark'
          : mode
      root.classList.toggle('dark', effective === 'dark')
      root.classList.toggle('light', effective === 'light')
      root.classList.toggle('gray', effective === 'gray')
    }
    apply()
    const mq = window.matchMedia('(prefers-color-scheme: light)')
    mq.addEventListener('change', apply)
    return () => mq.removeEventListener('change', apply)
  }, [mode])

  useEffect(() => {
    const found = ACCENTS.find((a) => a.id === accent)
    if (found) document.documentElement.style.setProperty('--accent-h', String(found.hue))
  }, [accent])

  const updateMode = (m: ThemeMode): void => {
    setMode(m)
    void window.claudemine.settings.set({ theme: m })
  }
  const updateAccent = (a: string): void => {
    setAccent(a)
    void window.claudemine.settings.set({ accent: a })
  }

  return (
    <Ctx.Provider value={{ mode, accent, setMode: updateMode, setAccent: updateAccent }}>
      {children}
    </Ctx.Provider>
  )
}

export const useTheme = (): ThemeCtx => useContext(Ctx)
