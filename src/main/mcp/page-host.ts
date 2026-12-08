import { app, BrowserWindow } from 'electron'
import { join } from 'node:path'
import type { ToolDefinition, ToolResult } from '../../shared/mcp'
import type { ToolHost } from './protocol'

export interface McpPageHost extends ToolHost {
  readonly webContents: Electron.WebContents
  readonly mediaSourceId: string
  onGone(listener: (reason: string) => void): void
}

const stopped = (reason: string) => new Error(`Cawmera’s drawing page stopped (${reason}).`)

function createHiddenWindow(): BrowserWindow {
  const window = new BrowserWindow({
    width: 800,
    height: 600,
    show: false,
    skipTaskbar: true,
    focusable: false,
    webPreferences: {
      preload: join(__dirname, '../preload/mcp.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false,
      backgroundThrottling: false
    }
  })
  window.webContents.on('will-navigate', (event) => event.preventDefault())
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  return window
}

function loadPage(window: BrowserWindow): Promise<void> {
  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (!app.isPackaged && devUrl) return window.loadURL(`${devUrl}/mcp.html`)
  return window.loadFile(join(__dirname, '../renderer/mcp.html'))
}

export function openMcpPage(): Promise<McpPageHost> {
  const window = createHiddenWindow()
  const { webContents } = window
  const failRunning = new Set<(failure: Error) => void>()
  const goneListeners: ((reason: string) => void)[] = []
  let goneReason: string | null = null

  webContents.on('render-process-gone', (_event, { reason }) => {
    if (goneReason !== null) return
    goneReason = reason
    for (const fail of failRunning) fail(stopped(reason))
    failRunning.clear()
    for (const listener of goneListeners) listener(reason)
  })

  const runInPage = <T>(code: string, userGesture = false): Promise<T> => {
    if (goneReason !== null) return Promise.reject(stopped(goneReason))
    return new Promise<T>((resolve, reject) => {
      failRunning.add(reject)
      webContents
        .executeJavaScript(code, userGesture)
        .then(resolve, reject)
        .finally(() => failRunning.delete(reject))
    })
  }

  const page: McpPageHost = {
    webContents,
    mediaSourceId: window.getMediaSourceId(),
    onGone: (listener) => void goneListeners.push(listener),
    listTools: () => runInPage<ToolDefinition[]>('window.mcpPage.listTools()'),
    callTool: (name, args) =>
      runInPage<ToolResult>('window.mcpPage.callTool(' + JSON.stringify(name) + ', JSON.parse(' + JSON.stringify(JSON.stringify(args)) + '))', true),
    cancelRunningCall: () => {
      if (goneReason === null) webContents.send('mcp:cancel')
    }
  }

  return new Promise((resolve, reject) => {
    page.onGone((reason) => reject(stopped(reason)))
    loadPage(window).then(() => resolve(page), reject)
  })
}
