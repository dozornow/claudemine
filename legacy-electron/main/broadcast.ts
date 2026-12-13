import { BrowserWindow } from 'electron'
import { EV } from '../shared/ipc'

export function broadcast(channel: string, payload: unknown): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send(channel, payload)
  }
}

export { EV }
