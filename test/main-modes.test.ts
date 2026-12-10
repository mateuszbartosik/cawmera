import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { app } = vi.hoisted(() => ({
  app: {
    commandLine: { appendSwitch: vi.fn() },
    on: vi.fn(),
    requestSingleInstanceLock: vi.fn(() => true),
    quit: vi.fn(),
    whenReady: vi.fn(() => new Promise<void>(() => {}))
  }
}))

vi.mock('electron', () => ({
  app,
  BrowserWindow: class {},
  clipboard: {},
  ClipboardItem: class {},
  desktopCapturer: {},
  dialog: {},
  ipcMain: {},
  Menu: {},
  nativeTheme: {},
  screen: {},
  session: {},
  shell: {}
}))
vi.mock('../src/main/mcp/mode', () => ({ startMcpMode: vi.fn() }))
vi.mock('../src/main/recording', () => ({ cancelWarmTake: vi.fn(), recordingVideoFile: vi.fn(), registerRecording: vi.fn(), stopLiveTake: vi.fn() }))
vi.mock('../src/main/drafts', () => ({ registerDrafts: vi.fn() }))
vi.mock('../src/main/media-protocol', () => ({ registerMediaProtocol: vi.fn(), registerMediaScheme: vi.fn() }))

const originalArgv = process.argv

async function launch(...args: string[]) {
  vi.resetModules()
  process.argv = ['Cawmera.exe', ...args]
  await import('../src/main/index')
  const { startMcpMode } = await import('../src/main/mcp/mode')
  const { registerMediaScheme } = await import('../src/main/media-protocol')
  const { keepSessionOffline } = await import('../src/main/no-network')
  return { startMcpMode, registerMediaScheme, keepSessionOffline }
}

describe('launch modes', () => {
  beforeEach(() => vi.clearAllMocks())
  afterEach(() => {
    process.argv = originalArgv
  })

  it('MCP mode never takes the lock or sets up recording, drafts or the media protocol', async () => {
    const { startMcpMode, registerMediaScheme } = await launch('--mcp')
    expect(startMcpMode).toHaveBeenCalledOnce()
    expect(app.requestSingleInstanceLock).not.toHaveBeenCalled()
    expect(registerMediaScheme).not.toHaveBeenCalled()
    expect(app.whenReady).not.toHaveBeenCalled()
  })

  it('the app takes the lock as before and never starts MCP mode', async () => {
    const { startMcpMode, registerMediaScheme } = await launch()
    expect(app.requestSingleInstanceLock).toHaveBeenCalledOnce()
    expect(registerMediaScheme).toHaveBeenCalledOnce()
    expect(startMcpMode).not.toHaveBeenCalled()
  })

  it.each([[[]], [['--mcp']]])('keeps every session offline in both modes', async (args) => {
    const { keepSessionOffline } = await launch(...args)
    expect(app.commandLine.appendSwitch).toHaveBeenCalledWith('no-proxy-server')
    expect(app.on).toHaveBeenCalledWith('session-created', keepSessionOffline)
  })
})
