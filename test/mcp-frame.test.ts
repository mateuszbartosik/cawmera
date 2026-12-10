import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { McpHost } from '../src/shared/mcp'
import type { FrameImageRequest } from '../src/renderer/src/mcp/arguments'
import { frameImage } from '../src/renderer/src/mcp/frame'
import { ToolError } from '../src/renderer/src/mcp/tool-error'

const createImageBitmap = vi.fn()
vi.stubGlobal('createImageBitmap', createImageBitmap)

const IMAGE = 'C:\\shots\\huge.png'
const request: FrameImageRequest = {
  image: IMAGE,
  capturedAt: 1,
  framing: { output: null, size: { width: 1600, height: 1000 }, zoom: 1, crop: null, edge: null, angle: 315, style: null }
}

const PNG_SIGNATURE_AND_IHDR = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]

function pngHeader(width: number, height: number): Uint8Array {
  const header = new Uint8Array(33)
  header.set(PNG_SIGNATURE_AND_IHDR)
  const view = new DataView(header.buffer)
  view.setUint32(16, width)
  view.setUint32(20, height)
  return header
}

function hostReading(bytes: Uint8Array): McpHost {
  return {
    readImage: vi.fn(async () => ({ ok: true as const, value: bytes })),
    readStyle: vi.fn(),
    resolveOutputs: vi.fn(async () => ({ ok: true as const, value: ['C:\\shots\\huge-framed.webp'] })),
    writeImage: vi.fn(),
    mainDisplayScaling: vi.fn(async () => 1),
    listSources: vi.fn(),
    prepareCapture: vi.fn(),
    showCountdown: vi.fn(),
    tickCountdown: vi.fn(),
    hideCountdown: vi.fn(),
    onCancel: vi.fn(() => () => {})
  }
}

describe('frame_image’s size limit', () => {
  beforeEach(() => {
    createImageBitmap.mockReset()
    createImageBitmap.mockImplementation(async () => ({ width: 10_000, height: 10_000, close: () => {} }))
  })

  it('refuses an image over 60 megapixels by its header, before decoding it', async () => {
    await expect(frameImage(request, hostReading(pngHeader(10_000, 10_000)))).rejects.toStrictEqual(
      new ToolError(`${IMAGE} is 10000 × 10000 pixels, over Cawmera’s limit of 60 megapixels.`)
    )
    expect(createImageBitmap).not.toHaveBeenCalled()
  })

  it('refuses a file whose header gives no size, before decoding it', async () => {
    await expect(frameImage(request, hostReading(new Uint8Array([1, 2, 3])))).rejects.toStrictEqual(
      new ToolError(`${IMAGE} couldn’t be read as an image.`)
    )
    expect(createImageBitmap).not.toHaveBeenCalled()
  })

  it('still refuses an image that decodes to over 60 megapixels when its header said less', async () => {
    await expect(frameImage(request, hostReading(pngHeader(100, 100)))).rejects.toStrictEqual(
      new ToolError(`${IMAGE} is 10000 × 10000 pixels, over Cawmera’s limit of 60 megapixels.`)
    )
    expect(createImageBitmap).toHaveBeenCalledOnce()
  })

  it('decodes an image of exactly 60 megapixels', async () => {
    createImageBitmap.mockRejectedValueOnce(new DOMException('The source image could not be decoded.', 'InvalidStateError'))
    await expect(frameImage(request, hostReading(pngHeader(7500, 8000)))).rejects.toStrictEqual(
      new ToolError(`${IMAGE} couldn’t be read as an image.`)
    )
    expect(createImageBitmap).toHaveBeenCalledOnce()
  })
})
