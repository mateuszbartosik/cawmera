import type { Size } from '../render/geometry'

type HeaderReader = (bytes: Uint8Array, view: DataView) => Size | null

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
const VP8_START_CODE = [0x9d, 0x01, 0x2a]
const GIF_IMAGE = 0x2c
const GIF_EXTENSION = 0x21
const JPEG_END_OF_IMAGE = 0xd9
const JPEG_START_OF_SCAN = 0xda

const textAt = (bytes: Uint8Array, at: number, length: number) => String.fromCharCode(...bytes.subarray(at, at + length))
const hasBytesAt = (bytes: Uint8Array, at: number, expected: readonly number[]) =>
  bytes.length >= at + expected.length && expected.every((byte, index) => bytes[at + index] === byte)
const uint24At = (bytes: Uint8Array, at: number) => bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16)

const pngSize: HeaderReader = (bytes, view) => {
  if (bytes.length < 24 || !hasBytesAt(bytes, 0, PNG_SIGNATURE) || textAt(bytes, 12, 4) !== 'IHDR') return null
  return { width: view.getUint32(16), height: view.getUint32(20) }
}

const isJpegFrame = (marker: number) => marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc
const hasNoLength = (marker: number) => marker === 0x00 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)

const jpegSize: HeaderReader = (bytes, view) => {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return null
  let at = 2
  for (;;) {
    while (at < bytes.length && bytes[at] !== 0xff) at++
    while (at < bytes.length && bytes[at] === 0xff) at++
    if (at + 3 > bytes.length) return null
    const marker = bytes[at]
    const segment = at + 1
    if (marker === JPEG_END_OF_IMAGE || marker === JPEG_START_OF_SCAN) return null
    if (isJpegFrame(marker)) {
      return segment + 7 <= bytes.length ? { width: view.getUint16(segment + 5), height: view.getUint16(segment + 3) } : null
    }
    at = hasNoLength(marker) ? segment : segment + view.getUint16(segment)
  }
}

const webpSize: HeaderReader = (bytes, view) => {
  if (bytes.length < 16 || textAt(bytes, 0, 4) !== 'RIFF' || textAt(bytes, 8, 4) !== 'WEBP') return null
  switch (textAt(bytes, 12, 4)) {
    case 'VP8 ':
      if (bytes.length < 30 || !hasBytesAt(bytes, 23, VP8_START_CODE)) return null
      return { width: view.getUint16(26, true) & 0x3fff, height: view.getUint16(28, true) & 0x3fff }
    case 'VP8L': {
      if (bytes.length < 25 || bytes[20] !== 0x2f) return null
      const packed = view.getUint32(21, true)
      return { width: (packed & 0x3fff) + 1, height: ((packed >>> 14) & 0x3fff) + 1 }
    }
    case 'VP8X':
      if (bytes.length < 30) return null
      return { width: uint24At(bytes, 24) + 1, height: uint24At(bytes, 27) + 1 }
    default:
      return null
  }
}

const gifSize: HeaderReader = (bytes, view) => {
  const signature = textAt(bytes, 0, 6)
  if (bytes.length < 13 || (signature !== 'GIF87a' && signature !== 'GIF89a')) return null
  const screen = { width: view.getUint16(6, true), height: view.getUint16(8, true) }
  const flags = bytes[10]
  let at = 13 + (flags & 0x80 ? 3 << ((flags & 0x07) + 1) : 0)
  while (at < bytes.length) {
    if (bytes[at] === GIF_IMAGE) {
      if (at + 9 > bytes.length) return null
      const firstFrame = {
        right: view.getUint16(at + 1, true) + view.getUint16(at + 5, true),
        bottom: view.getUint16(at + 3, true) + view.getUint16(at + 7, true)
      }
      return { width: Math.max(screen.width, firstFrame.right), height: Math.max(screen.height, firstFrame.bottom) }
    }
    if (bytes[at] !== GIF_EXTENSION) return null
    at += 2
    while (at < bytes.length && bytes[at] !== 0) at += bytes[at] + 1
    at += 1
  }
  return null
}

const bmpSize: HeaderReader = (bytes, view) => {
  if (bytes.length < 18 || textAt(bytes, 0, 2) !== 'BM') return null
  const headerSize = view.getUint32(14, true)
  if (headerSize === 12) return bytes.length < 22 ? null : { width: view.getUint16(18, true), height: view.getUint16(20, true) }
  if (headerSize < 16 || bytes.length < 26) return null
  return { width: Math.abs(view.getInt32(18, true)), height: Math.abs(view.getInt32(22, true)) }
}

const HEADER_READERS = [pngSize, jpegSize, webpSize, gifSize, bmpSize]

export function sizeInHeader(bytes: Uint8Array): Size | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  for (const read of HEADER_READERS) {
    const size = read(bytes, view)
    if (size) return size
  }
  return null
}
