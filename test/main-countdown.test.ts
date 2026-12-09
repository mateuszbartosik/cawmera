import { beforeEach, describe, expect, it, vi } from 'vitest'

const windows = vi.hoisted(() => ({ hiddenByWindows: false }))

vi.mock('electron', () => ({
  app: { isPackaged: true },
  ipcMain: { on: vi.fn() },
  screen: {
    getAllDisplays: () => [],
    getCursorScreenPoint: () => ({ x: 0, y: 0 }),
    getDisplayNearestPoint: () => ({ bounds: { x: 0, y: 0, width: 1920, height: 1080 } })
  },
  BrowserWindow: class {
    private visible = false
    private destroyed = false
    webContents = { on: vi.fn(), send: vi.fn() }
    setAlwaysOnTop = vi.fn()
    loadFile = async () => {}
    showInactive = () => {
      this.visible = !windows.hiddenByWindows
    }
    isVisible = () => this.visible
    isDestroyed = () => this.destroyed
    destroy = () => {
      this.destroyed = true
    }
  }
}))

const { createCountdown } = await import('../src/main/countdown')

describe('the countdown bubble', () => {
  beforeEach(() => {
    windows.hiddenByWindows = false
  })

  it('counts as shown once it’s on screen', async () => {
    expect(await createCountdown(() => {}).show({ displayId: null, seconds: 3 })).toBe(true)
  })

  it('doesn’t count as shown when Windows keeps it hidden', async () => {
    windows.hiddenByWindows = true
    expect(await createCountdown(() => {}).show({ displayId: null, seconds: 3 })).toBe(false)
  })
})
