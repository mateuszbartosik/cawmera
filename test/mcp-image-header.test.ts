import { describe, expect, it } from 'vitest'
import { sizeInHeader } from '../src/renderer/src/mcp/image-header'

const ascii = (text: string) => [...text].map((char) => char.charCodeAt(0))
const u16le = (value: number) => [value & 0xff, (value >>> 8) & 0xff]
const u16be = (value: number) => [(value >>> 8) & 0xff, value & 0xff]
const u24le = (value: number) => [value & 0xff, (value >>> 8) & 0xff, (value >>> 16) & 0xff]
const u32le = (value: number) => [value & 0xff, (value >>> 8) & 0xff, (value >>> 16) & 0xff, (value >>> 24) & 0xff]
const u32be = (value: number) => [(value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff]
const zeros = (count: number) => new Array<number>(count).fill(0)
const bytes = (...parts: number[][]) => new Uint8Array(parts.flat())

const png = (width: number, height: number) =>
  bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], u32be(13), ascii('IHDR'), u32be(width), u32be(height), [8, 6, 0, 0, 0], u32be(0))

const jpegSegment = (marker: number, payload: number[]) => [0xff, marker, ...u16be(payload.length + 2), ...payload]
const jpegFrame = (marker: number, width: number, height: number) => jpegSegment(marker, [8, ...u16be(height), ...u16be(width), 1, 1, 0x11, 0])
const jpeg = (...segments: number[][]) => bytes([0xff, 0xd8], ...segments, [0xff, 0xd9])
const JFIF = jpegSegment(0xe0, [...ascii('JFIF'), 0, 1, 1, 0, 0, 72, 0, 72, 0, 0])
const METADATA_LIKE_A_HUGE_FRAME = jpegSegment(0xe1, [0xff, 0xc0, 0x00, 0x11, 0x08, 0xff, 0xff, 0xff, 0xff])
const QUANTIZATION_TABLE = jpegSegment(0xdb, [0x00, ...new Array<number>(64).fill(0xff)])
const HUFFMAN_TABLE = jpegSegment(0xc4, [0x00, 0xff, 0xff, 0xff, 0xff, ...zeros(12), 0x01])

const webp = (chunk: string, payload: number[]) =>
  bytes(ascii('RIFF'), u32le(12 + payload.length), ascii('WEBP'), ascii(chunk), u32le(payload.length), payload)
const lossyWebp = (width: number, height: number, scaling: number) =>
  webp('VP8 ', [0x50, 0x02, 0x00, 0x9d, 0x01, 0x2a, ...u16le(width | (scaling << 14)), ...u16le(height | (scaling << 14)), 0, 0])
const losslessWebp = (width: number, height: number) => webp('VP8L', [0x2f, ...u32le(((height - 1) << 14) | (width - 1)), 0])
const extendedWebp = (width: number, height: number) => webp('VP8X', [0x10, 0, 0, 0, ...u24le(width - 1), ...u24le(height - 1)])

interface GifFrame {
  left: number
  top: number
  width: number
  height: number
}
const GIF_GRAPHIC_CONTROL = [0x21, 0xf9, 0x04, 0, 0, 0, 0, 0x00]
const GIF_LOOP_FOREVER = [0x21, 0xff, 0x0b, ...ascii('NETSCAPE2.0'), 0x03, 0x01, 0x00, 0x00, 0x00]
const GIF_COMMENT_OF_300_BYTES = [0x21, 0xfe, 0xff, ...new Array<number>(255).fill(0x2c), 0x2d, ...new Array<number>(45).fill(0x21), 0x00]

const gif = (screen: { width: number; height: number }, frame: GifFrame, colourTableEntries = 0, extensions = [GIF_GRAPHIC_CONTROL]) =>
  bytes(
    ascii('GIF89a'),
    u16le(screen.width),
    u16le(screen.height),
    [colourTableEntries > 0 ? 0x80 | (Math.log2(colourTableEntries) - 1) : 0, 0, 0],
    zeros(colourTableEntries * 3),
    ...extensions,
    [0x2c, ...u16le(frame.left), ...u16le(frame.top), ...u16le(frame.width), ...u16le(frame.height), 0],
    [0x02, 0x02, 0x44, 0x01, 0x00, 0x3b]
  )

const bmp = (width: number, height: number) =>
  bytes(ascii('BM'), u32le(58), zeros(4), u32le(54), u32le(40), u32le(width), u32le(height), u16le(1), u16le(24), zeros(24), [0, 0, 255, 0])
const os2Bmp = (width: number, height: number) =>
  bytes(ascii('BM'), u32le(30), zeros(4), u32le(26), u32le(12), u16le(width), u16le(height), u16le(1), u16le(24), [0, 0, 255, 0])

describe('reading an image’s size from its header', () => {
  it.each([
    ['a PNG', png(1200, 800), { width: 1200, height: 800 }],
    ['a PNG far over any limit', png(100_000, 100_000), { width: 100_000, height: 100_000 }],
    ['a baseline JPEG after its JFIF segment', jpeg(JFIF, jpegFrame(0xc0, 800, 600)), { width: 800, height: 600 }],
    ['a progressive JPEG', jpeg(jpegFrame(0xc2, 4000, 3000)), { width: 4000, height: 3000 }],
    ['a JPEG whose metadata holds bytes that look like a frame', jpeg(METADATA_LIKE_A_HUGE_FRAME, jpegFrame(0xc0, 640, 480)), { width: 640, height: 480 }],
    ['a JPEG with its tables before its frame', jpeg(QUANTIZATION_TABLE, HUFFMAN_TABLE, jpegFrame(0xc0, 1024, 768)), { width: 1024, height: 768 }],
    ['a JPEG with fill bytes before its frame', bytes([0xff, 0xd8, 0xff, 0xff], jpegFrame(0xc1, 320, 200)), { width: 320, height: 200 }],
    ['a lossy WebP, leaving out its scaling bits', lossyWebp(800, 600, 1), { width: 800, height: 600 }],
    ['a lossless WebP', losslessWebp(1200, 800), { width: 1200, height: 800 }],
    ['an extended WebP', extendedWebp(16_000, 9_000), { width: 16_000, height: 9_000 }],
    ['a GIF whose first frame fills its screen', gif({ width: 640, height: 400 }, { left: 0, top: 0, width: 640, height: 400 }, 4), { width: 640, height: 400 }],
    [
      'a GIF whose first frame reaches past its screen',
      gif({ width: 100, height: 100 }, { left: 10, top: 20, width: 9000, height: 8000 }),
      { width: 9010, height: 8020 }
    ],
    [
      'an animated GIF with a loop block and a 300-byte comment before its first frame',
      gif({ width: 480, height: 270 }, { left: 0, top: 0, width: 480, height: 270 }, 2, [GIF_LOOP_FOREVER, GIF_COMMENT_OF_300_BYTES, GIF_GRAPHIC_CONTROL]),
      { width: 480, height: 270 }
    ],
    ['a BMP', bmp(640, 480), { width: 640, height: 480 }],
    ['a top-down BMP', bmp(640, -480), { width: 640, height: 480 }],
    ['an OS/2 BMP', os2Bmp(300, 200), { width: 300, height: 200 }]
  ])('reads the size of %s', (_name, file, size) => {
    expect(sizeInHeader(file)).toEqual(size)
  })

  it.each([
    ['nothing', bytes()],
    ['bytes of no image format', bytes(ascii('PK'), [3, 4], zeros(40))],
    ['an AVIF', bytes(u32be(28), ascii('ftypavif'), zeros(40))],
    ['a PNG cut off before its size', png(1200, 800).subarray(0, 20)],
    ['a JPEG that ends before any frame', jpeg(JFIF)],
    ['a JPEG whose segment runs past its end', bytes([0xff, 0xd8, 0xff, 0xe1, 0x40, 0x00, 1, 2, 3])],
    ['a WebP with an unknown first chunk', webp('VP8Z', zeros(10))],
    ['a lossy WebP without its start code', webp('VP8 ', zeros(10))],
    ['a GIF cut off in its header', bytes(ascii('GIF89a'), u16le(100))],
    ['a GIF that ends before its first frame', bytes(ascii('GIF89a'), u16le(100), u16le(100), [0, 0, 0, 0x3b])]
  ])('reads no size from %s', (_name, file) => {
    expect(sizeInHeader(file)).toBeNull()
  })
})
