import type { EventEmitter } from 'node:events'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  temp: '',
  handlers: new Map<string, (event: unknown, ...args: unknown[]) => unknown>(),
  stdin: null as EventEmitter | null,
  requestDisplayMedia: null as ((request: unknown, grant: (streams: unknown) => void) => void) | null,
  writeStarted: () => {},
  writeMayFinish: Promise.resolve()
}))

const electron = vi.hoisted(() => ({
  exit: vi.fn(),
  getSources: vi.fn(async ({ types }: { types: string[] }) =>
    types.includes('window') ? [{ id: 'window:42:0', name: 'Notes', display_id: '', thumbnail: { isEmpty: () => true }, appIcon: null }] : []
  ),
  page: {
    webContents: { send: () => {} },
    mediaSourceId: 'window:1:0',
    onGone: vi.fn(),
    listTools: vi.fn(async (): Promise<{ name: string }[]> => []),
    callTool: vi.fn(async (): Promise<unknown> => ({ content: [] })),
    cancelRunningCall: () => {}
  }
}))

vi.mock('electron', () => ({
  app: {
    isPackaged: true,
    getPath: () => state.temp,
    setPath: () => {},
    whenReady: () => Promise.resolve(),
    getVersion: () => '0.8.0',
    exit: electron.exit
  },
  BrowserWindow: class {},
  desktopCapturer: { getSources: electron.getSources },
  ipcMain: {
    handle: (channel: string, handler: (event: unknown, ...args: unknown[]) => unknown) => state.handlers.set(channel, handler),
    on: () => {}
  },
  nativeTheme: {},
  screen: { getPrimaryDisplay: () => ({ scaleFactor: 1 }), getAllDisplays: () => [] },
  session: {
    defaultSession: {
      setDisplayMediaRequestHandler: (handler: typeof state.requestDisplayMedia) => (state.requestDisplayMedia = handler)
    }
  }
}))

vi.mock('node:net', async () => {
  const { EventEmitter } = await import('node:events')
  return {
    Socket: class extends EventEmitter {
      constructor() {
        super()
        state.stdin = this
      }
    }
  }
})

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>()
  return {
    ...actual,
    open: async (path: string, flags: string) => {
      const file = await actual.open(path, flags)
      return {
        writeFile: async (data: Uint8Array) => {
          state.writeStarted()
          await state.writeMayFinish
          return file.writeFile(data)
        },
        close: () => file.close()
      }
    }
  }
})

vi.mock('../src/main/mcp/page-host', () => ({ openMcpPage: async () => electron.page }))

const { startMcpMode } = await import('../src/main/mcp/mode')

const nextTurn = () => new Promise((resolve) => setImmediate(resolve))
const askAsPage = (channel: string, ...args: unknown[]) => state.handlers.get(channel)!({ sender: electron.page.webContents }, ...args)

const consoleOutputs = { log: console.log, info: console.info, debug: console.debug }
const listenersMcpModeAdds: [NodeJS.EventEmitter, string][] = [
  [process, 'uncaughtException'],
  [process, 'unhandledRejection'],
  [process.stdout, 'error']
]
let listenersBefore: Function[][] = []

async function startServer() {
  startMcpMode()
  await nextTurn()
}

function writeHeldOpen() {
  let finishWrite = () => {}
  state.writeMayFinish = new Promise<void>((resolve) => (finishWrite = resolve))
  const started = new Promise<void>((resolve) => (state.writeStarted = resolve))
  return { started, finishWrite }
}

function askToWrite(name: string, bytes = new Uint8Array([1, 2, 3])) {
  const output = join(state.temp, name)
  const writing = askAsPage('mcp:write-image', { kind: 'given', path: output, role: 'output' }, bytes) as Promise<unknown>
  return { output, writing }
}

beforeAll(async () => {
  state.temp = await mkdtemp(join(tmpdir(), 'cawmera-mode-'))
})
afterAll(() => rm(state.temp, { recursive: true, force: true }))

beforeEach(() => {
  vi.clearAllMocks()
  state.writeStarted = () => {}
  state.writeMayFinish = Promise.resolve()
  listenersBefore = listenersMcpModeAdds.map(([emitter, event]) => emitter.listeners(event))
})

afterEach(() => {
  vi.restoreAllMocks()
  Object.assign(console, consoleOutputs)
  listenersMcpModeAdds.forEach(([emitter, event], index) => {
    for (const listener of emitter.listeners(event)) {
      if (!listenersBefore[index].includes(listener)) emitter.removeListener(event, listener as (...args: unknown[]) => void)
    }
  })
})

describe('leaving MCP mode', () => {
  it('lets a file being written finish before it exits when its input closes', async () => {
    await startServer()
    const { started, finishWrite } = writeHeldOpen()
    const { output, writing } = askToWrite('framed.webp')
    await started

    state.stdin!.emit('end')
    await nextTurn()
    await nextTurn()
    expect(electron.exit).not.toHaveBeenCalled()

    finishWrite()
    expect(await writing).toEqual({ ok: true, value: output })
    await nextTurn()
    expect(electron.exit).toHaveBeenCalledExactlyOnceWith(0)
    expect([...(await readFile(output))]).toEqual([1, 2, 3])
  })

  it('lets a file being written finish before it exits when its drawing page stops', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await startServer()
    const { started, finishWrite } = writeHeldOpen()
    const { writing } = askToWrite('original.png')
    await started

    const pageStopped = vi.mocked(electron.page.onGone).mock.calls[0][0]
    pageStopped('crashed')
    await nextTurn()
    await nextTurn()
    expect(electron.exit).not.toHaveBeenCalled()

    finishWrite()
    await writing
    await nextTurn()
    expect(electron.exit).toHaveBeenCalledExactlyOnceWith(1)
  })

  it('answers a call in flight with an error when its input closes, and exits once that answer is out', async () => {
    const answers: string[] = []
    const answersFlushed: (() => void)[] = []
    vi.spyOn(process.stdout, 'write').mockImplementation(((answer: string, flushed: () => void) => {
      answers.push(answer)
      answersFlushed.push(flushed)
      return true
    }) as typeof process.stdout.write)
    electron.page.listTools.mockResolvedValueOnce([{ name: 'frame_image' }])
    electron.page.callTool.mockReturnValueOnce(new Promise(() => {}))
    await startServer()
    state.stdin!.emit('data', Buffer.from(JSON.stringify({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'frame_image' } }) + '\n'))
    await vi.waitFor(() => expect(electron.page.callTool).toHaveBeenCalledOnce())

    state.stdin!.emit('end')
    await nextTurn()
    expect(answers.map((answer) => JSON.parse(answer))).toEqual([
      { jsonrpc: '2.0', id: 7, result: { content: [{ type: 'text', text: 'Cawmera is quitting, so it stopped frame_image.' }], isError: true } }
    ])
    expect(electron.exit).not.toHaveBeenCalled()

    answersFlushed.forEach((flushed) => flushed())
    await nextTurn()
    expect(electron.exit).toHaveBeenCalledExactlyOnceWith(0)
  })

  it('refuses a write asked for after its input closed, and writes nothing', async () => {
    await startServer()
    state.stdin!.emit('end')

    const { output, writing } = askToWrite('late.webp')
    expect(await writing).toEqual({ ok: false, message: `Cawmera is quitting, so it didn’t write ${output}.` })
    expect(existsSync(output)).toBe(false)
  })
})

describe('capturing in MCP mode', () => {
  it('hands Chromium the window the page listed, without listing windows again', async () => {
    await startServer()
    expect(await askAsPage('mcp:list-sources')).toMatchObject([{ id: 'window:42:0', name: 'Notes' }])
    expect(await askAsPage('mcp:prepare-capture', 'window:42:0')).toBe(true)
    const listingsBeforeCapture = electron.getSources.mock.calls.length

    const granted = await new Promise((grant) => state.requestDisplayMedia!({}, grant))
    expect(granted).toEqual({ video: { id: 'window:42:0', name: 'Notes' } })
    expect(electron.getSources).toHaveBeenCalledTimes(listingsBeforeCapture)
  })
})
