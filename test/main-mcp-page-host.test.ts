import { runInNewContext } from 'node:vm'
import { describe, expect, it, vi } from 'vitest'

const executeJavaScript = vi.hoisted(() => vi.fn(async (_code: string, _userGesture?: boolean) => ({ content: [] })))

vi.mock('electron', () => ({
  app: { isPackaged: true },
  BrowserWindow: class {
    webContents = { on: vi.fn(), setWindowOpenHandler: vi.fn(), executeJavaScript, send: vi.fn() }
    getMediaSourceId = () => 'window:1:0'
    loadFile = async () => {}
  }
}))

const { openMcpPage } = await import('../src/main/mcp/page-host')

const pageReceiving = (script: string) =>
  runInNewContext(script, { window: { mcpPage: { callTool: (_name: string, args: Record<string, unknown>) => args } } })

describe('the drawing page host', () => {
  it('hands the page the client’s own keys, so a "__proto__" key stays a key', async () => {
    const page = await openMcpPage()
    await page.callTool('frame_image', JSON.parse('{"image":"C:\\\\a.png","__proto__":{"zoom":2}}'))

    const [script, userGesture] = executeJavaScript.mock.lastCall!
    const received = pageReceiving(script)
    expect(Object.keys(received)).toEqual(['image', '__proto__'])
    expect(received.zoom).toBeUndefined()
    expect(userGesture).toBe(true)
  })
})
