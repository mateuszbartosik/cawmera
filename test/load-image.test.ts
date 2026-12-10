import { beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'

vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }))
vi.mock('../src/renderer/src/platform/bridge', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/renderer/src/platform/bridge')>()),
  displayDensity: () => 1
}))

const createImageBitmap = vi.fn<(image: Blob) => Promise<ImageBitmap>>()
vi.stubGlobal('createImageBitmap', createImageBitmap)

let sizeTheBrowserReads: { width: number; height: number } | null = null

class FakeImage {
  onload: (() => void) | null = null
  onerror: (() => void) | null = null
  naturalWidth = 0
  naturalHeight = 0
  set src(_url: string) {
    queueMicrotask(() => {
      if (!sizeTheBrowserReads) return this.onerror?.()
      this.naturalWidth = sizeTheBrowserReads.width
      this.naturalHeight = sizeTheBrowserReads.height
      this.onload?.()
    })
  }
}
vi.stubGlobal('Image', FakeImage)

const { clearSource, loadBlob } = await import('../src/renderer/src/app/actions')
const { getSource, store } = await import('../src/renderer/src/app/store')

const ascii = (text: string) => [...text].map((char) => char.charCodeAt(0))
const u16be = (value: number) => [(value >>> 8) & 0xff, value & 0xff]
const u32be = (value: number) => [(value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff]

const png = (width: number, height: number) =>
  new File(
    [new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...u32be(13), ...ascii('IHDR'), ...u32be(width), ...u32be(height), 8, 6, 0, 0, 0])],
    'shot.png',
    { type: 'image/png' }
  )

const jpegSegment = (marker: number, payload: number[]) => new Uint8Array([0xff, marker, ...u16be(payload.length + 2), ...payload])
const ICC_PROFILE_PART = jpegSegment(0xe2, new Array<number>(65_533).fill(0))
const jpegAfter320KbOfMetadata = (width: number, height: number) =>
  new File(
    [
      new Uint8Array([0xff, 0xd8]),
      ...Array.from({ length: 5 }, () => ICC_PROFILE_PART),
      jpegSegment(0xc0, [8, ...u16be(height), ...u16be(width), 1, 1, 0x11, 0]),
      new Uint8Array([0xff, 0xd9])
    ],
    'shot.jpg',
    { type: 'image/jpeg' }
  )

const avif = () => new File([new Uint8Array([...u32be(28), ...ascii('ftypavif'), ...new Array<number>(40).fill(0)])], 'shot.avif', { type: 'image/avif' })

class UnreadableFile extends File {
  override arrayBuffer(): Promise<ArrayBuffer> {
    return Promise.reject(new DOMException('The file changed after it was picked.', 'NotReadableError'))
  }
}

function decodesTo(width: number, height: number) {
  const bitmap = { width, height, close: vi.fn() }
  createImageBitmap.mockResolvedValue(bitmap as unknown as ImageBitmap)
  return bitmap
}

beforeEach(() => {
  createImageBitmap.mockReset()
  sizeTheBrowserReads = null
  vi.mocked(toast.error).mockClear()
  clearSource()
})

describe('an image opened, dropped or pasted', () => {
  it('is refused before decoding when its header says it’s over 60 megapixels', async () => {
    decodesTo(10_000, 6_001)
    await loadBlob(png(10_000, 6_001), 'shot.png', 'drop')
    expect(toast.error).toHaveBeenCalledWith('That image is too large', { description: 'Use a screenshot under 60 megapixels.' })
    expect(createImageBitmap).not.toHaveBeenCalled()
    expect(store.get().doc.sourceId).toBeNull()
  })

  it('is refused before decoding when a JPEG’s frame comes after 320 KB of metadata', async () => {
    decodesTo(10_000, 6_001)
    await loadBlob(jpegAfter320KbOfMetadata(10_000, 6_001), 'shot.jpg', 'paste')
    expect(toast.error).toHaveBeenCalledWith('That image is too large', { description: 'Use a screenshot under 60 megapixels.' })
    expect(createImageBitmap).not.toHaveBeenCalled()
  })

  it('is decoded and loaded when its header says it fits, up to 60 megapixels', async () => {
    decodesTo(10_000, 6_000)
    await loadBlob(png(10_000, 6_000), 'shot.png', 'file')
    expect(createImageBitmap).toHaveBeenCalledOnce()
    expect(getSource(store.get().doc.sourceId)).toMatchObject({ width: 10_000, height: 6_000 })
  })

  it('is refused before decoding when its header gives no size and the browser reads one over 60 megapixels', async () => {
    sizeTheBrowserReads = { width: 9000, height: 7000 }
    decodesTo(9000, 7000)
    await loadBlob(avif(), 'shot.avif', 'drop')
    expect(toast.error).toHaveBeenCalledWith('That image is too large', { description: 'Use a screenshot under 60 megapixels.' })
    expect(createImageBitmap).not.toHaveBeenCalled()
  })

  it('is decoded when its header gives no size and the browser reads one that fits', async () => {
    sizeTheBrowserReads = { width: 1200, height: 800 }
    decodesTo(1200, 800)
    await loadBlob(avif(), 'shot.avif', 'drop')
    expect(getSource(store.get().doc.sourceId)).toMatchObject({ width: 1200, height: 800 })
  })

  it('can’t be read when neither its header nor the browser gives a size, and isn’t decoded', async () => {
    decodesTo(1200, 800)
    await loadBlob(avif(), 'shot.avif', 'drop')
    expect(toast.error).toHaveBeenCalledWith('Could not read shot.avif')
    expect(createImageBitmap).not.toHaveBeenCalled()
  })

  it('goes by its header’s size, not a smaller one the browser reads', async () => {
    sizeTheBrowserReads = { width: 1200, height: 800 }
    decodesTo(10_000, 6_001)
    await loadBlob(png(10_000, 6_001), 'shot.png', 'drop')
    expect(toast.error).toHaveBeenCalledWith('That image is too large', { description: 'Use a screenshot under 60 megapixels.' })
    expect(createImageBitmap).not.toHaveBeenCalled()
  })

  it('can’t be read when its header fits but it won’t decode', async () => {
    createImageBitmap.mockRejectedValue(new DOMException('The source image could not be decoded.', 'InvalidStateError'))
    await loadBlob(png(1200, 800), 'shot.png', 'drop')
    expect(toast.error).toHaveBeenCalledWith('Could not read shot.png')
    expect(store.get().doc.sourceId).toBeNull()
  })

  it('is still refused when it decodes over 60 megapixels though its header says less, and its bitmap is closed', async () => {
    const bitmap = decodesTo(10_000, 6_001)
    await loadBlob(png(1200, 800), 'shot.png', 'drop')
    expect(toast.error).toHaveBeenCalledWith('That image is too large', { description: 'Use a screenshot under 60 megapixels.' })
    expect(bitmap.close).toHaveBeenCalled()
    expect(store.get().doc.sourceId).toBeNull()
  })

  it('can’t be read when its bytes can’t, and isn’t decoded', async () => {
    await loadBlob(new UnreadableFile([], 'shot.png', { type: 'image/png' }), 'shot.png', 'file')
    expect(toast.error).toHaveBeenCalledWith('Could not read shot.png')
    expect(createImageBitmap).not.toHaveBeenCalled()
  })
})
