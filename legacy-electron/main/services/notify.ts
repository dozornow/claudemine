import { BrowserWindow } from 'electron'
import crypto from 'node:crypto'
import { EV } from '../../shared/ipc'
import type { NotificationPayload } from '../../shared/types'
import { getSettings } from '../core/store'

export function notify(payload: Omit<NotificationPayload, 'id' | 'at'>): void {
  const full: NotificationPayload = { id: crypto.randomUUID(), at: Date.now(), ...payload }
  for (const win of BrowserWindow.getAllWindows()) {
    win.webContents.send(EV.notification, full)
  }
}

export function notifyAll(
  cb: (settings: ReturnType<typeof getSettings>, payload: NotificationPayload) => boolean,
  payload: Omit<NotificationPayload, 'id' | 'at'>
): void {
  const settings = getSettings()
  const full: NotificationPayload = { id: crypto.randomUUID(), at: Date.now(), ...payload }
  if (cb(settings, full)) {
    for (const win of BrowserWindow.getAllWindows()) {
      win.webContents.send(EV.notification, full)
    }
  }
}
