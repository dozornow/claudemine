import React from 'react'
import { NavLink } from 'react-router-dom'
import { Icon } from '../ui/Icon'
import { PlayerHead } from '../ui/Avatar'
import { useApp } from '../../state/store'

interface NavItem {
  to: string
  label: string
  icon: string
}

const MAIN: NavItem[] = [
  { to: '/dashboard', label: 'Главная', icon: 'home' },
  { to: '/install', label: 'Установка', icon: 'download' },
  { to: '/builds', label: 'Мои сборки', icon: 'deployed_code' },
  { to: '/mods', label: 'Моды и сборки', icon: 'extension' }
]

const TOOLS: NavItem[] = [
  { to: '/lan', label: 'Совместная игра', icon: 'wifi_tethering' },
  { to: '/optimizer', label: 'Оптимизация ПК', icon: 'speed' },
  { to: '/logs', label: 'Логи и вылеты', icon: 'terminal' },
  { to: '/screenshots', label: 'Скриншоты', icon: 'photo_library' }
]

function Item({ item }: { item: NavItem }): JSX.Element {
  return (
    <NavLink
      to={item.to}
      className={({ isActive }) =>
        `m3-focus group relative flex h-12 items-center gap-3.5 rounded-m3-full px-4 transition-all duration-200 ease-m3-standard ${
          isActive
            ? 'bg-secondary-container text-on-secondary-container'
            : 'text-on-surface-variant hover:bg-on-surface/8 hover:text-on-surface'
        }`
      }
    >
      {({ isActive }) => (
        <>
          <Icon name={item.icon} className="text-[21px]" filled={isActive} />
          <span className="text-sm font-medium">{item.label}</span>
        </>
      )}
    </NavLink>
  )
}

export function Sidebar(): JSX.Element {
  const defaultAccount = useApp((s) => s.defaultAccount)
  const instances = useApp((s) => s.instances)
  const installs = useApp((s) => s.installs)
  const activeInstalls = Object.values(installs).filter((i) => i.phase !== 'done' && i.phase !== 'error' && i.phase !== 'cancelled')

  return (
    <aside className="flex w-[248px] shrink-0 flex-col gap-2 border-r border-outline-variant/30 bg-surface-container-low/60 px-3 py-4 backdrop-blur-xl">
      <nav className="flex flex-col gap-1">
        <div className="px-4 pb-1 pt-1 m3-label">Лаунчер</div>
        {MAIN.map((i) => (
          <Item key={i.to} item={i} />
        ))}
      </nav>

      <div className="my-1 h-px bg-outline-variant/30" />

      <nav className="flex flex-col gap-1">
        <div className="px-4 pb-1 pt-1 m3-label">Инструменты</div>
        {TOOLS.map((i) => (
          <Item key={i.to} item={i} />
        ))}
      </nav>

      <div className="flex-1" />

      {activeInstalls.length > 0 && (
        <NavLink
          to="/install"
          className="m3-glass flex items-center gap-3 rounded-m3-lg p-3 text-xs text-on-surface transition hover:border-primary/40"
        >
          <Icon name="progress_activity" className="animate-spin text-[18px] text-primary" />
          <div className="min-w-0">
            <div className="font-medium">Идёт установка</div>
            <div className="truncate text-on-surface-variant">{activeInstalls[0].message}</div>
          </div>
        </NavLink>
      )}

      <div className="flex items-center gap-2">
        <NavLink
          to="/profile"
          className={({ isActive }) =>
            `m3-focus flex flex-1 items-center gap-3 rounded-m3-full p-2 transition ${
              isActive ? 'bg-secondary-container' : 'hover:bg-on-surface/8'
            }`
          }
        >
          <PlayerHead account={defaultAccount} size={36} />
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-medium text-on-surface">
              {defaultAccount?.username ?? 'Гость'}
            </div>
            <div className="truncate text-[11px] text-on-surface-variant">
              {defaultAccount ? (defaultAccount.kind === 'microsoft' ? 'Microsoft' : 'Локальный') : 'Нет профиля'}
            </div>
          </div>
          {instances.length > 0 && (
            <span className="rounded-m3-full bg-surface-container-high px-2 py-0.5 text-[10px] text-on-surface-variant">
              {instances.length}
            </span>
          )}
        </NavLink>
        <NavLink
          to="/settings"
          className={({ isActive }) =>
            `m3-focus flex h-11 w-11 items-center justify-center rounded-m3-full transition ${
              isActive ? 'bg-secondary-container text-on-secondary-container' : 'text-on-surface-variant hover:bg-on-surface/8'
            }`
          }
          title="Настройки"
        >
          <Icon name="settings" className="text-[21px]" />
        </NavLink>
      </div>
    </aside>
  )
}
