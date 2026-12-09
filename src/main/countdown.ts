import { app, BrowserWindow, ipcMain, screen } from 'electron'
import { join } from 'node:path'
import type { CountdownRequest } from '../shared/types'

export interface Countdown {
  show(request: CountdownRequest): Promise<boolean>
  tick(remaining: number): void
  hide(): Promise<void>
  close(): void
}

// A small always-on-top bubble in the middle of the screen being captured (or the one under the
// pointer, for window captures). It never takes focus, so a menu opened during the delay stays
// open, and it is closed before the frame is read. Deliberately an ordinary small window: no
// full-screen click-through overlay and no capture exclusion, which security tools associate
// with screen-hiding malware.

const COUNTDOWN_SIZE = { width: 220, height: 230 }

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

function overlayDisplay(displayId: string | null): Electron.Display {
  const match = displayId ? screen.getAllDisplays().find((display) => String(display.id) === displayId) : undefined
  return match ?? screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
}

export function createCountdown(onCancel: () => void): Countdown {
  let overlay: BrowserWindow | null = null

  const close = () => {
    const current = overlay
    overlay = null
    if (current && !current.isDestroyed()) current.destroy()
  }

  ipcMain.on('overlay:cancel', (event) => {
    if (!overlay || event.sender !== overlay.webContents) return
    close()
    onCancel()
  })

  const show = async (request: CountdownRequest) => {
    close()
    const { bounds } = overlayDisplay(request.displayId)
    const seconds = Math.max(1, Math.min(60, Math.round(request.seconds)))
    const next = new BrowserWindow({
      x: Math.round(bounds.x + (bounds.width - COUNTDOWN_SIZE.width) / 2),
      y: Math.round(bounds.y + (bounds.height - COUNTDOWN_SIZE.height) / 2),
      ...COUNTDOWN_SIZE,
      show: false,
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      focusable: false,
      hasShadow: false,
      alwaysOnTop: true,
      title: 'Cawmera countdown',
      webPreferences: {
        preload: join(__dirname, '../preload/overlay.js'),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        spellcheck: false
      }
    })
    overlay = next
    next.setAlwaysOnTop(true, 'screen-saver')
    next.webContents.on('will-navigate', (event) => event.preventDefault())
    const color = typeof request.color === 'string' && /^#[0-9a-f]{6}$/i.test(request.color) ? request.color : '#FFFFFF'
    const query = { seconds: String(seconds), color }
    const devUrl = process.env['ELECTRON_RENDERER_URL']
    let loaded = true
    try {
      if (!app.isPackaged && devUrl) await next.loadURL(`${devUrl}/overlay.html?${new URLSearchParams(query)}`)
      else await next.loadFile(join(__dirname, '../renderer/overlay.html'), { query })
    } catch {
      loaded = false
    }
    const stillWanted = overlay === next && !next.isDestroyed()
    if (stillWanted) next.showInactive()
    return loaded && stillWanted && next.isVisible()
  }

  const tick = (remaining: number) => {
    if (overlay && !overlay.isDestroyed()) overlay.webContents.send('countdown:tick', remaining)
  }

  const hide = async () => {
    const shown = overlay !== null
    close()
    // Let the compositor drop it before any frame is read.
    if (shown) await wait(180)
  }

  return { show, tick, hide, close }
}
