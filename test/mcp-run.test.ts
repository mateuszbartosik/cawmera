import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { McpHost, ToolResult } from '../src/shared/mcp'
import { frameImage } from '../src/renderer/src/mcp/frame'
import { runTool } from '../src/renderer/src/mcp/run'
import { ToolError } from '../src/renderer/src/mcp/tool-error'

vi.mock('../src/renderer/src/mcp/frame', () => ({ frameImage: vi.fn() }))

const { framedResult } = await vi.importActual<typeof import('../src/renderer/src/mcp/frame')>('../src/renderer/src/mcp/frame')

const host: McpHost = {
  readImage: vi.fn(),
  readStyle: vi.fn(),
  resolveOutputs: vi.fn(),
  writeImage: vi.fn(),
  mainDisplayScaling: vi.fn()
}

const toolError = (text: unknown) => ({ content: [{ type: 'text', text }], isError: true })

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
      host
    )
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
