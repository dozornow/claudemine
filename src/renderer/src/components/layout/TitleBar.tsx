import React from 'react'
import { Icon } from '../ui/Icon'
import { IconButton } from '../ui/Button'
import { ClaudeMark } from '../ui/ClaudeMark'

export function TitleBar(): JSX.Element {
  return (
    <div
      data-tauri-drag-region
      className="drag-region flex h-11 shrink-0 items-center justify-between border-b border-outline-variant/30 bg-surface-container-lowest/70 pl-4 pr-2 backdrop-blur-xl"
    >
      <div className="flex items-center gap-2.5">
        <span className="flex h-6 w-6 items-center justify-center rounded-m3-sm bg-[#F0EEE6] shadow-sm">
          <ClaudeMark className="h-4 w-4 text-[#D97757]" />
        </span>
        <span className="text-sm font-semibold tracking-wide text-on-surface">CLAUDEMINE</span>
        <span className="rounded-m3-full bg-surface-container-high px-2 py-0.5 text-[10px] font-medium text-on-surface-variant">
          Launcher
        </span>
      </div>
      <div className="no-drag flex items-center">
        <IconButton icon="remove" size="sm" label="Свернуть" onClick={() => window.claudemine.app.minimize()} />
        <IconButton icon="crop_square" size="sm" label="Развернуть" onClick={() => window.claudemine.app.maximize()} />
        <IconButton
          icon="close"
          size="sm"
          label="Закрыть"
          className="hover:!bg-error hover:!text-on-error"
          onClick={() => window.claudemine.app.close()}
        />
      </div>
    </div>
  )
}
