import type { McpHost, OutputTarget, ToolResult } from '@shared/mcp'
import { FORMAT_LABEL, snapDensity, type Density, type ExportFormat } from '../app/doc'
import { DEFAULT_HOUSE_STYLE, houseStyleFromJson, type HouseStyle } from '../app/house-style'
import { MAX_SOURCE_PIXELS } from '../app/limits'
import { blobBytes } from '../platform/bridge'
import { renderImage } from '../render/compose'
import type { Size } from '../render/geometry'
import { docFor, settledCrop, type FrameImageRequest, type Framing } from './arguments'
import { sizeInHeader } from './image-header'
import { ToolError, unwrap } from './tool-error'

export const PREVIEW_MAX_WIDTH = 800
const PREVIEW_QUALITY = 0.85

export interface FramedImage {
  path: string
  size: Size
  format: ExportFormat
  capturedAt: Density
  preview: string
}

export function checkPixels(picture: Size, label: string): void {
  if (picture.width * picture.height <= MAX_SOURCE_PIXELS) return
  throw new ToolError(
    `${label} is ${picture.width} × ${picture.height} pixels, over Cawmera’s limit of ${MAX_SOURCE_PIXELS / 1_000_000} megapixels.`
  )
}

export async function loadStyle(path: string | null, host: McpHost): Promise<HouseStyle> {
  if (path === null) return DEFAULT_HOUSE_STYLE
  const style = houseStyleFromJson(unwrap(await host.readStyle(path)))
  if (!style) throw new ToolError(`${path} isn’t a house style from Cawmera’s Export style.`)
  return style
}

function canvasWith(picture: ImageBitmap): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = picture.width
  canvas.height = picture.height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('2D canvas is unavailable')
  ctx.drawImage(picture, 0, 0)
  return canvas
}

async function encode(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob> {
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality))
  if (!blob || blob.type !== type) throw new Error(`${type} encoding is not supported here`)
  return blob
}

export async function pngBytes(picture: ImageBitmap): Promise<Uint8Array> {
  return blobBytes(await encode(canvasWith(picture), 'image/png'))
}

function base64Of(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const dataUrl = reader.result as string
      resolve(dataUrl.slice(dataUrl.indexOf(',') + 1))
    }
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(blob)
  })
}

async function previewOf(image: Blob, size: Size): Promise<string> {
  const scale = Math.min(1, PREVIEW_MAX_WIDTH / size.width)
  const preview = await createImageBitmap(image, {
    resizeWidth: Math.round(size.width * scale),
    resizeHeight: Math.round(size.height * scale),
    resizeQuality: 'high'
  })
  try {
    return await base64Of(await encode(canvasWith(preview), 'image/jpeg', PREVIEW_QUALITY))
  } finally {
    preview.close()
  }
}

function formatOf(output: OutputTarget): ExportFormat {
  if (output.kind !== 'given') return output.format
  return output.path.toLowerCase().endsWith('.png') ? 'png' : 'webp'
}

export async function frameAndWrite(
  picture: ImageBitmap,
  framing: Framing,
  capturedAt: Density,
  style: HouseStyle,
  output: OutputTarget,
  host: McpHost
): Promise<FramedImage> {
  const { width, height } = picture
  const doc = docFor(framing, capturedAt, unwrap(settledCrop(framing.crop, { width, height })))
  const format = formatOf(output)
  const image = await renderImage({ source: { image: picture, width, height }, doc, style }, format)
  const preview = await previewOf(image, doc.size)
  const path = unwrap(await host.writeImage(output, await blobBytes(image)))
  return { path, size: doc.size, format, capturedAt, preview }
}

export function framedResult(framed: FramedImage, originalPath?: string): ToolResult {
  const { path, size, format, capturedAt, preview } = framed
  const wrote = `Wrote ${path}: ${size.width} × ${size.height} ${FORMAT_LABEL[format]}, captured at ${capturedAt}×.`
  const text = originalPath ? `${wrote} The unframed capture is at ${originalPath}.` : wrote
  return { content: [{ type: 'text', text }, { type: 'image', data: preview, mimeType: 'image/jpeg' }] }
}

const unreadable = (path: string) => new ToolError(`${path} couldn’t be read as an image.`)

async function decodeImage(path: string, bytes: Uint8Array): Promise<ImageBitmap> {
  const size = sizeInHeader(bytes)
  if (!size) throw unreadable(path)
  checkPixels(size, path)
  try {
    return await createImageBitmap(new Blob([bytes as Uint8Array<ArrayBuffer>]))
  } catch {
    throw unreadable(path)
  }
}

export async function frameImage(request: FrameImageRequest, host: McpHost): Promise<ToolResult> {
  const { image, framing } = request
  const style = await loadStyle(framing.style, host)
  const output: OutputTarget = framing.output
    ? { kind: 'given', path: framing.output.path, role: 'output' }
    : { kind: 'beside-image', image, format: 'webp' }
  unwrap(await host.resolveOutputs([output]))
  const picture = await decodeImage(image, unwrap(await host.readImage(image)))
  try {
    checkPixels(picture, image)
    const capturedAt = request.capturedAt ?? snapDensity(await host.mainDisplayScaling())
    return framedResult(await frameAndWrite(picture, framing, capturedAt, style, output, host))
  } finally {
    picture.close()
  }
}
