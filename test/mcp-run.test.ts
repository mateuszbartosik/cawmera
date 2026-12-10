import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { McpHost, Outcome, OutputTarget, ToolResult } from '../src/shared/mcp'
import { captureScreenshot, listCaptureSourcesTool } from '../src/renderer/src/mcp/capture'
import { frameImage } from '../src/renderer/src/mcp/frame'
import { runTool } from '../src/renderer/src/mcp/run'
import { ToolError } from '../src/renderer/src/mcp/tool-error'

vi.mock('../src/renderer/src/mcp/frame', () => ({ frameImage: vi.fn() }))
vi.mock('../src/renderer/src/mcp/capture', () => ({ captureScreenshot: vi.fn(), listCaptureSourcesTool: vi.fn() }))

const { framedResult } = await vi.importActual<typeof import('../src/renderer/src/mcp/frame')>('../src/renderer/src/mcp/frame')

const host: McpHost = {
  readImage: vi.fn(),
  readStyle: vi.fn(),
  resolveOutputs: vi.fn(),
  writeImage: vi.fn(),
  mainDisplayScaling: vi.fn(),
  listSources: vi.fn(),
  prepareCapture: vi.fn(),
  showCountdown: vi.fn(),
  tickCountdown: vi.fn(),
  hideCountdown: vi.fn(),
  onCancel: vi.fn(() => () => {})
}

const toolError = (text: unknown) => ({ content: [{ type: 'text', text }], isError: true })
const hostServicesBesidesWriting = () => expect.objectContaining(Object.fromEntries(Object.entries(host).filter(([name]) => name !== 'writeImage')))

describe('runTool', () => {
  beforeEach(() => vi.clearAllMocks())

  it('answers an unknown tool with a tool error', async () => {
    expect(await runTool('draw_cat', {}, host)).toEqual(toolError(expect.stringMatching(/draw_cat/)))
  })

  it('passes a ToolError’s sentence to the agent as is', async () => {
    vi.mocked(frameImage).mockRejectedValueOnce(new ToolError('There’s no image at C:\\a.png.'))
    expect(await runTool('frame_image', { image: 'C:\\a.png' }, host)).toEqual(toolError('There’s no image at C:\\a.png.'))
  })

  it('wraps any other failure, naming the tool', async () => {
    vi.mocked(frameImage).mockRejectedValueOnce(new Error('boom'))
    expect(await runTool('frame_image', { image: 'C:\\a.png' }, host)).toEqual(toolError(expect.stringMatching(/Cawmera couldn’t run frame_image: boom/)))

    vi.mocked(frameImage).mockRejectedValueOnce(new Error('boom'))
    expect(await runTool('frame_image', { image: 'C:\\a.png' }, host)).toEqual(toolError('Cawmera couldn’t run frame_image: boom.'))
    vi.mocked(frameImage).mockRejectedValueOnce(new Error('The canvas went away.'))
    expect(await runTool('frame_image', { image: 'C:\\a.png' }, host)).toEqual(toolError('Cawmera couldn’t run frame_image: The canvas went away.'))
  })

  it('refuses bad arguments before any work', async () => {
    expect(await runTool('frame_image', { image: 'C:\\a.png', zoom: 3 }, host)).toEqual(toolError(expect.stringMatching(/zoom/)))
    expect(frameImage).not.toHaveBeenCalled()
  })

  it('refuses a "__proto__" key as an unknown input, like any other', async () => {
    const args = JSON.parse('{"image":"C:\\\\a.png","__proto__":{"zoom":2}}')
    expect(await runTool('frame_image', args, host)).toEqual(toolError(expect.stringMatching(/^Unknown input: __proto__\./)))
    expect(frameImage).not.toHaveBeenCalled()
  })

  it('frames the checked request and returns what frameImage gives', async () => {
    const framed: ToolResult = { content: [{ type: 'text', text: 'Wrote C:\\a-framed.webp' }] }
    vi.mocked(frameImage).mockResolvedValueOnce(framed)
    expect(await runTool('frame_image', { image: 'C:\\a.png', capturedAt: 2, size: 'Article (OG)' }, host)).toBe(framed)
    expect(frameImage).toHaveBeenCalledWith(
      {
        image: 'C:\\a.png',
        capturedAt: 2,
        framing: { output: null, size: { width: 1200, height: 630 }, zoom: 1, crop: null, edge: null, angle: 315, style: null }
      },
      hostServicesBesidesWriting()
    )
  })

  it('lists capture sources, and captures with the checked request', async () => {
    const listed: ToolResult = { content: [{ type: 'text', text: '[]' }] }
    vi.mocked(listCaptureSourcesTool).mockResolvedValueOnce(listed)
    expect(await runTool('list_capture_sources', {}, host)).toBe(listed)
    expect(listCaptureSourcesTool).toHaveBeenCalledExactlyOnceWith(hostServicesBesidesWriting())

    const captured: ToolResult = { content: [{ type: 'text', text: 'Wrote D:\\shots\\notes.webp' }] }
    vi.mocked(captureScreenshot).mockResolvedValueOnce(captured)
    expect(await runTool('capture_screenshot', { source: 'Notes', delay: 5, original: 'D:\\shots\\notes.png' }, host)).toBe(captured)
    expect(captureScreenshot).toHaveBeenCalledWith(
      {
        source: 'Notes',
        delay: 5,
        original: 'D:\\shots\\notes.png',
        framing: { output: null, size: { width: 1600, height: 1000 }, zoom: 1, crop: null, edge: null, angle: 315, style: null }
      },
      hostServicesBesidesWriting()
    )
  })

  it('refuses inputs to list_capture_sources, which takes none', async () => {
    expect(await runTool('list_capture_sources', { all: true }, host)).toEqual(
      toolError('Unknown input: all. list_capture_sources takes no inputs.')
    )
    expect(listCaptureSourcesTool).not.toHaveBeenCalled()
  })

  it('refuses bad capture arguments before any capture starts', async () => {
    expect(await runTool('capture_screenshot', { source: 'Notes', delay: 4 }, host)).toEqual(toolError(expect.stringMatching(/delay/)))
    expect(captureScreenshot).not.toHaveBeenCalled()
  })

  it.each([
    ['frame_image', { image: 'C:\\a.png' }, frameImage],
    ['capture_screenshot', { source: 'Notes' }, captureScreenshot]
  ] as const)('lets %s write until a cancel arrives, and nothing after', async (name, args, tool) => {
    let cancel = () => {}
    const stopListening = vi.fn()
    vi.mocked(host.onCancel).mockImplementationOnce((listener) => {
      cancel = listener
      return stopListening
    })
    vi.mocked(host.writeImage).mockImplementation(async (target) => ({ ok: true, value: target.kind === 'given' ? target.path : '' }))
    const target: OutputTarget = { kind: 'given', path: 'C:\\out\\a.webp', role: 'output' }
    const writes: Outcome<string>[] = []
    vi.mocked(tool).mockImplementationOnce(async (_request: unknown, writer: McpHost): Promise<ToolResult> => {
      writes.push(await writer.writeImage(target, new Uint8Array([1])))
      cancel()
      writes.push(await writer.writeImage(target, new Uint8Array([2])))
      return { content: [] }
    })

    await runTool(name, args, host)
    expect(host.writeImage).toHaveBeenCalledOnce()
    expect(writes).toEqual([
      { ok: true, value: 'C:\\out\\a.webp' },
      { ok: false, message: 'The call was cancelled, so Cawmera didn’t write C:\\out\\a.webp.' }
    ])
    expect(stopListening).toHaveBeenCalledOnce()
  })
})

describe('framedResult', () => {
  it('says what it wrote, at which size and scaling', () => {
    expect(framedResult({ path: 'C:\\out\\a.webp', size: { width: 1600, height: 1000 }, format: 'webp', capturedAt: 1.5, preview: 'AAAA' }, 'C:\\out\\a.png'))
      .toEqual({ content: [
        { type: 'text', text: 'Wrote C:\\out\\a.webp: 1600 × 1000 WebP, captured at 1.5×. The unframed capture is at C:\\out\\a.png.' },
        { type: 'image', data: 'AAAA', mimeType: 'image/jpeg' }] })
  })
})
