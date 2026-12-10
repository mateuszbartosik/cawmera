import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { McpHost, Outcome, OutputTarget, ToolResult } from '../src/shared/mcp'
import type { CaptureSource, CountdownRequest } from '../src/shared/types'
import { DEFAULT_HOUSE_STYLE } from '../src/renderer/src/app/house-style'
import type { CaptureRequest, Framing } from '../src/renderer/src/mcp/arguments'
import { captureScreenshot, listCaptureSourcesTool } from '../src/renderer/src/mcp/capture'
import { checkPixels, frameAndWrite, framedResult, loadStyle, pngBytes, type FramedImage } from '../src/renderer/src/mcp/frame'
import { ToolError } from '../src/renderer/src/mcp/tool-error'
import { grabFrame, SOURCE_CAPTURE_CONSTRAINTS, stopStream } from '../src/renderer/src/platform/bridge'

declare const process: {
  on(event: 'unhandledRejection', listener: (reason: unknown) => void): void
  off(event: 'unhandledRejection', listener: (reason: unknown) => void): void
}

vi.mock('../src/renderer/src/platform/bridge', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/renderer/src/platform/bridge')>()),
  grabFrame: vi.fn(),
  stopStream: vi.fn()
}))
vi.mock('../src/renderer/src/mcp/frame', () => ({
  checkPixels: vi.fn(),
  frameAndWrite: vi.fn(),
  framedResult: vi.fn(),
  loadStyle: vi.fn(),
  pngBytes: vi.fn()
}))

const getDisplayMedia = vi.fn()
vi.stubGlobal('navigator', { mediaDevices: { getDisplayMedia } })

const calls: string[] = []
const stream = { id: 'notes-stream' } as unknown as MediaStream
const picture = { width: 800, height: 600, close: vi.fn() } as unknown as ImageBitmap
const style = { ...DEFAULT_HOUSE_STYLE, glow: '#7FD3FF' }
const originalBytes = new Uint8Array([137, 80, 78, 71])
const framed: FramedImage = { path: 'D:\\shots\\notes.webp', size: { width: 1600, height: 1000 }, format: 'webp', capturedAt: 1, preview: 'AAAA' }
const framedAnswer: ToolResult = { content: [{ type: 'text', text: 'Wrote D:\\shots\\notes.webp' }] }

const notes: CaptureSource = { id: 'window:42:0', name: 'Notes', kind: 'window', thumbnail: '', appIcon: null, scaleFactor: 1, displayId: null }
const framing: Framing = { output: null, size: { width: 1600, height: 1000 }, zoom: 1, crop: null, edge: null, angle: 315, style: null }
const request = (changes: Partial<CaptureRequest> = {}): CaptureRequest => ({ source: 'Notes', delay: 3, original: null, framing, ...changes })

const CANCELLED = 'The capture was cancelled at the computer. Don’t capture again unless the person asks.'
const ok = <T>(value: T): Outcome<T> => ({ ok: true, value })
const pathOf = (target: OutputTarget) => (target.kind === 'given' ? target.path : `C:\\Pictures\\shot.${target.format}`)
const countedDown = ['resolveOutputs', 'listSources', 'prepareCapture', 'getDisplayMedia', 'showCountdown 3', 'tick 3', 'tick 2', 'tick 1', 'hideCountdown']

function fakeHost({ sources = [notes], armed = true, countdownShows = true } = {}) {
  let pressCancel = () => {}
  const stopListening = vi.fn()
  const host: McpHost = {
    readImage: vi.fn(),
    readStyle: vi.fn(),
    mainDisplayScaling: vi.fn(),
    resolveOutputs: vi.fn(async (targets: OutputTarget[]) => {
      calls.push('resolveOutputs')
      return ok(targets.map(pathOf))
    }),
    writeImage: vi.fn(async (target: OutputTarget) => {
      calls.push('writeImage')
      return ok(pathOf(target))
    }),
    listSources: vi.fn(async () => {
      calls.push('listSources')
      return sources
    }),
    prepareCapture: vi.fn(async () => {
      calls.push('prepareCapture')
      return armed
    }),
    showCountdown: vi.fn(async ({ seconds }: CountdownRequest) => {
      calls.push(`showCountdown ${seconds}`)
      return countdownShows
    }),
    tickCountdown: vi.fn((remaining: number) => void calls.push(`tick ${remaining}`)),
    hideCountdown: vi.fn(async () => void calls.push('hideCountdown')),
    onCancel: vi.fn((listener: () => void) => {
      pressCancel = listener
      return stopListening
    })
  }
  return { host, pressCancel: () => pressCancel(), stopListening }
}

beforeEach(() => {
  vi.resetAllMocks()
  calls.length = 0
  getDisplayMedia.mockImplementation(async () => {
    calls.push('getDisplayMedia')
    return stream
  })
  vi.mocked(grabFrame).mockImplementation(async () => {
    calls.push('grabFrame')
    return picture
  })
  vi.mocked(loadStyle).mockResolvedValue(style)
  vi.mocked(pngBytes).mockResolvedValue(originalBytes)
  vi.mocked(frameAndWrite).mockImplementation(async () => {
    calls.push('frameAndWrite')
    return framed
  })
  vi.mocked(framedResult).mockReturnValue(framedAnswer)
})

describe('capture_screenshot', () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance', 'Date'] }))
  afterEach(() => vi.useRealTimers())

  it('checks the outputs before anything shows on screen', async () => {
    const { host } = fakeHost()
    const taken = 'D:\\shots\\notes.webp already exists. Cawmera never overwrites a file; pick another output.'
    vi.mocked(host.resolveOutputs).mockResolvedValueOnce({ ok: false, message: taken })
    const asked = request({ original: 'D:\\shots\\notes.png', framing: { ...framing, output: { path: 'D:\\shots\\notes.webp', format: 'webp' } } })

    await expect(captureScreenshot(asked, host)).rejects.toStrictEqual(new ToolError(taken))
    expect(host.resolveOutputs).toHaveBeenCalledWith([
      { kind: 'given', path: 'D:\\shots\\notes.webp', role: 'output' },
      { kind: 'given', path: 'D:\\shots\\notes.png', role: 'original' }
    ])
    expect(host.listSources).not.toHaveBeenCalled()
    expect(host.prepareCapture).not.toHaveBeenCalled()
    expect(getDisplayMedia).not.toHaveBeenCalled()
    expect(host.showCountdown).not.toHaveBeenCalled()
  })

  it('shows the countdown for the whole delay before it grabs a frame', async () => {
    const { host } = fakeHost()
    const capturing = captureScreenshot(request(), host)
    await vi.advanceTimersByTimeAsync(2999)
    expect(grabFrame).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)

    expect(await capturing).toBe(framedAnswer)
    expect(calls).toEqual([...countedDown, 'grabFrame', 'frameAndWrite'])
    expect(host.prepareCapture).toHaveBeenCalledWith('window:42:0')
    expect(getDisplayMedia.mock.calls[0][0]).toBe(SOURCE_CAPTURE_CONSTRAINTS)
    expect(host.showCountdown).toHaveBeenCalledWith({ displayId: null, seconds: 3, color: '#7FD3FF' })
    const [framedTarget] = vi.mocked(host.resolveOutputs).mock.calls[0][0]
    expect(framedTarget).toEqual({ kind: 'pictures', stem: expect.stringMatching(/^[a-z]+-[a-z]+-[a-z]+$/), format: 'webp' })
    expect(frameAndWrite).toHaveBeenCalledWith(picture, framing, 1, style, framedTarget, host)
    expect(picture.close).toHaveBeenCalledOnce()
  })

  it('stops without grabbing when Cancel is pressed, and says not to try again unasked', async () => {
    const { host, pressCancel, stopListening } = fakeHost()
    const capturing = captureScreenshot(request(), host)
    const refused = expect(capturing).rejects.toStrictEqual(
      new ToolError(CANCELLED)
    )
    await vi.advanceTimersByTimeAsync(1500)
    pressCancel()
    await vi.advanceTimersByTimeAsync(1500)
    await refused

    expect(calls).toEqual(['resolveOutputs', 'listSources', 'prepareCapture', 'getDisplayMedia', 'showCountdown 3', 'tick 3', 'tick 2', 'hideCountdown'])
    expect(grabFrame).not.toHaveBeenCalled()
    expect(host.writeImage).not.toHaveBeenCalled()
    expect(frameAndWrite).not.toHaveBeenCalled()
    expect(stopStream).toHaveBeenCalledWith(stream)
    expect(stopListening).toHaveBeenCalledOnce()
  })

  it('writes nothing when Cancel arrives while the frame is being grabbed', async () => {
    const { host, pressCancel, stopListening } = fakeHost()
    vi.mocked(grabFrame).mockImplementation(async () => {
      calls.push('grabFrame')
      pressCancel()
      return picture
    })
    const capturing = captureScreenshot(request({ original: 'D:\\shots\\notes.png' }), host)
    const refused = expect(capturing).rejects.toStrictEqual(
      new ToolError(CANCELLED)
    )
    await vi.advanceTimersByTimeAsync(3000)
    await refused

    expect(host.writeImage).not.toHaveBeenCalled()
    expect(frameAndWrite).not.toHaveBeenCalled()
    expect(picture.close).toHaveBeenCalledOnce()
    expect(stopStream).toHaveBeenCalledWith(stream)
    expect(stopListening).toHaveBeenCalledOnce()
  })

  it('refuses the same file for output and original, whatever its case, before anything shows', async () => {
    const { host } = fakeHost()
    const asked = request({
      original: 'D:\\Shots\\Notes.png',
      framing: { ...framing, output: { path: 'd:\\shots\\notes.png', format: 'png' } }
    })

    await expect(captureScreenshot(asked, host)).rejects.toStrictEqual(
      new ToolError('output and original are the same file, d:\\shots\\notes.png. Give the original a path of its own.')
    )
    expect(host.prepareCapture).not.toHaveBeenCalled()
    expect(getDisplayMedia).not.toHaveBeenCalled()
    expect(host.showCountdown).not.toHaveBeenCalled()
  })

  it('names the original when framing fails after it was written', async () => {
    const { host } = fakeHost()
    vi.mocked(frameAndWrite).mockRejectedValueOnce(new ToolError('D:\\shots\\notes.webp already exists. Cawmera never overwrites a file; pick another output.'))
    const capturing = captureScreenshot(request({ original: 'D:\\shots\\notes.png' }), host)
    const refused = expect(capturing).rejects.toStrictEqual(
      new ToolError(
        'D:\\shots\\notes.webp already exists. Cawmera never overwrites a file; pick another output. The original was written to D:\\shots\\notes.png.'
      )
    )
    await vi.advanceTimersByTimeAsync(3000)
    await refused
  })

  it('wraps any other framing failure in the usual sentence and still names the original', async () => {
    const { host } = fakeHost()
    vi.mocked(frameAndWrite).mockRejectedValueOnce(new Error('the page ran out of memory'))
    const capturing = captureScreenshot(request({ original: 'D:\\shots\\notes.png' }), host)
    const refused = expect(capturing).rejects.toStrictEqual(
      new ToolError('Cawmera couldn’t run capture_screenshot: the page ran out of memory. The original was written to D:\\shots\\notes.png.')
    )
    await vi.advanceTimersByTimeAsync(3000)
    await refused
  })

  it('leaves a framing failure alone when no original was asked for', async () => {
    const { host } = fakeHost()
    const failure = new Error('the page ran out of memory')
    vi.mocked(frameAndWrite).mockRejectedValueOnce(failure)
    const capturing = captureScreenshot(request(), host)
    const refused = expect(capturing).rejects.toBe(failure)
    await vi.advanceTimersByTimeAsync(3000)
    await refused
  })

  it('refuses to capture when the countdown can’t be shown', async () => {
    const { host } = fakeHost({ countdownShows: false })

    await expect(captureScreenshot(request(), host)).rejects.toStrictEqual(
      new ToolError('Cawmera couldn’t show its countdown on screen, so it didn’t capture.')
    )
    expect(calls).toEqual(['resolveOutputs', 'listSources', 'prepareCapture', 'getDisplayMedia', 'showCountdown 3', 'hideCountdown'])
    expect(grabFrame).not.toHaveBeenCalled()
    expect(stopStream).toHaveBeenCalledWith(stream)
  })

  it('gives up on a window that sends no picture', async () => {
    vi.mocked(grabFrame).mockImplementation(() => {
      calls.push('grabFrame')
      return new Promise(() => {})
    })
    const { host } = fakeHost()
    let failure: unknown = null
    captureScreenshot(request(), host).catch((caught: unknown) => (failure = caught))
    await vi.advanceTimersByTimeAsync(3000 + 4999)
    expect(failure).toBeNull()
    await vi.advanceTimersByTimeAsync(1)

    expect(failure).toStrictEqual(new ToolError('Windows gave no picture of Notes. It may be minimized; ask the person to restore it.'))
    expect(calls).toEqual([...countedDown, 'grabFrame'])
    expect(stopStream).toHaveBeenCalledWith(stream)
  })

  it('says a window that went away may have closed', async () => {
    getDisplayMedia.mockRejectedValueOnce(new DOMException('Could not start video source', 'NotReadableError'))
    const { host } = fakeHost()

    await expect(captureScreenshot(request(), host)).rejects.toStrictEqual(
      new ToolError('Couldn’t capture Notes: Could not start video source. It may have closed; call list_capture_sources again.')
    )
    expect(host.showCountdown).not.toHaveBeenCalled()
  })

  it('gives up when Windows doesn’t start the capture within 30 s, and stops a stream that comes later', async () => {
    let deliverLate: (late: MediaStream) => void = () => {}
    getDisplayMedia.mockImplementation(() => {
      calls.push('getDisplayMedia')
      return new Promise((resolve) => (deliverLate = resolve))
    })
    const { host } = fakeHost()
    let failure: unknown = null
    captureScreenshot(request(), host).catch((caught: unknown) => (failure = caught))
    await vi.advanceTimersByTimeAsync(29_999)
    expect(failure).toBeNull()
    await vi.advanceTimersByTimeAsync(1)

    expect(failure).toStrictEqual(new ToolError('Windows didn’t start capturing Notes within 30 s. Try again in a moment.'))
    expect(host.showCountdown).not.toHaveBeenCalled()
    expect(stopStream).not.toHaveBeenCalledWith(stream)
    deliverLate(stream)
    await vi.advanceTimersByTimeAsync(0)
    expect(stopStream).toHaveBeenCalledWith(stream)
  })

  it('shows no countdown when a cancel arrives while the capture opens', async () => {
    const { host, pressCancel, stopListening } = fakeHost()
    getDisplayMedia.mockImplementation(async () => {
      calls.push('getDisplayMedia')
      pressCancel()
      return stream
    })

    await expect(captureScreenshot(request(), host)).rejects.toStrictEqual(
      new ToolError(CANCELLED)
    )
    expect(host.showCountdown).not.toHaveBeenCalled()
    expect(stopStream).toHaveBeenCalledWith(stream)
    expect(stopListening).toHaveBeenCalledOnce()
  })

  it('neither arms nor opens the capture when a cancel arrives while it looks for the source', async () => {
    const { host, pressCancel } = fakeHost()
    vi.mocked(host.listSources).mockImplementation(async () => {
      calls.push('listSources')
      pressCancel()
      return [notes]
    })

    await expect(captureScreenshot(request(), host)).rejects.toStrictEqual(new ToolError(CANCELLED))
    expect(host.prepareCapture).not.toHaveBeenCalled()
    expect(getDisplayMedia).not.toHaveBeenCalled()
  })

  it('doesn’t open the capture when a cancel arrives while it’s armed', async () => {
    const { host, pressCancel } = fakeHost()
    vi.mocked(host.prepareCapture).mockImplementation(async () => {
      calls.push('prepareCapture')
      pressCancel()
      return true
    })

    await expect(captureScreenshot(request(), host)).rejects.toStrictEqual(new ToolError(CANCELLED))
    expect(getDisplayMedia).not.toHaveBeenCalled()
  })

  it('stops waiting for the capture to open when a cancel arrives, and stops a stream that comes later', async () => {
    let deliverLate: (late: MediaStream) => void = () => {}
    getDisplayMedia.mockImplementation(() => {
      calls.push('getDisplayMedia')
      return new Promise((resolve) => (deliverLate = resolve))
    })
    const { host, pressCancel, stopListening } = fakeHost()
    let failure: unknown = null
    captureScreenshot(request(), host).catch((caught: unknown) => (failure = caught))
    await vi.advanceTimersByTimeAsync(1000)
    expect(failure).toBeNull()
    pressCancel()
    await vi.advanceTimersByTimeAsync(0)

    expect(failure).toStrictEqual(new ToolError(CANCELLED))
    expect(host.showCountdown).not.toHaveBeenCalled()
    expect(stopListening).toHaveBeenCalledOnce()
    deliverLate(stream)
    await vi.advanceTimersByTimeAsync(0)
    expect(stopStream).toHaveBeenCalledWith(stream)
  })

  it('lets a capture that fails after the 30 s are up go quietly', async () => {
    const unhandled = vi.fn()
    process.on('unhandledRejection', unhandled)
    try {
      let failLate: (reason: unknown) => void = () => {}
      getDisplayMedia.mockImplementation(() => {
        calls.push('getDisplayMedia')
        return new Promise((_, reject) => (failLate = reject))
      })
      const { host } = fakeHost()
      let failure: unknown = null
      captureScreenshot(request(), host).catch((caught: unknown) => (failure = caught))
      await vi.advanceTimersByTimeAsync(30_000)
      expect(failure).toStrictEqual(new ToolError('Windows didn’t start capturing Notes within 30 s. Try again in a moment.'))

      failLate(new DOMException('Could not start video source', 'NotReadableError'))
      vi.useRealTimers()
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(unhandled).not.toHaveBeenCalled()
    } finally {
      process.off('unhandledRejection', unhandled)
    }
  })

  it('says a source Cawmera can’t arm can’t be captured, before opening it', async () => {
    const { host } = fakeHost({ armed: false })

    await expect(captureScreenshot(request(), host)).rejects.toStrictEqual(new ToolError('Notes can’t be captured.'))
    expect(getDisplayMedia).not.toHaveBeenCalled()
    expect(host.showCountdown).not.toHaveBeenCalled()
  })

  it('frames at the source’s scaling and writes the original first', async () => {
    const { host } = fakeHost({ sources: [{ ...notes, scaleFactor: 1.5 }] })
    const capturing = captureScreenshot(request({ original: 'D:\\shots\\notes.png' }), host)
    await vi.advanceTimersByTimeAsync(3000)

    expect(await capturing).toBe(framedAnswer)
    expect(calls.slice(-3)).toEqual(['grabFrame', 'writeImage', 'frameAndWrite'])
    expect(checkPixels).toHaveBeenCalledWith(picture, 'Notes')
    expect(pngBytes).toHaveBeenCalledWith(picture)
    expect(host.writeImage).toHaveBeenCalledWith({ kind: 'given', path: 'D:\\shots\\notes.png', role: 'original' }, originalBytes)
    expect(frameAndWrite).toHaveBeenCalledWith(picture, framing, 1.5, style, expect.objectContaining({ kind: 'pictures' }), host)
    expect(framedResult).toHaveBeenCalledWith(framed, 'D:\\shots\\notes.png')
  })
})

describe('list_capture_sources', () => {
  it('lists sources as text, without thumbnails', async () => {
    const screen: CaptureSource = {
      id: 'screen:1:0',
      name: 'Screen 1',
      kind: 'screen',
      thumbnail: 'data:image/png;base64,AAAA',
      appIcon: null,
      scaleFactor: 1.5,
      displayId: '1'
    }
    const { host } = fakeHost({ sources: [screen, { ...notes, thumbnail: 'data:image/png;base64,BBBB', appIcon: 'data:image/png;base64,CCCC' }] })

    expect(await listCaptureSourcesTool(host)).toEqual({
      content: [
        {
          type: 'text',
          text: JSON.stringify([
            { id: 'screen:1:0', name: 'Screen 1', kind: 'screen', scaling: 1.5 },
            { id: 'window:42:0', name: 'Notes', kind: 'window' }
          ])
        }
      ]
    })
  })
})
