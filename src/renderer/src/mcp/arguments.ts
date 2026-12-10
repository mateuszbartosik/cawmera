import type { Outcome } from '@shared/mcp'
import { DEFAULT_DOC, DENSITIES, EDGES, FORMAT_LABEL, UI_ZOOMS, isEdge, normalizeAngle } from '../app/doc'
import type { Density, Doc, Edge, ExportFormat, UiZoom } from '../app/doc'
import { CAPTURE_DELAYS } from '../app/limits'
import type { CaptureDelay } from '../app/limits'
import { MAX_SIDE, MIN_SIDE, SIZE_PRESETS } from '../app/size'
import type { Rect, Size } from '../render/geometry'
import { settleSelection } from '../render/layout'
import { TOOLS } from './tools'

export interface Framing {
  output: { path: string; format: ExportFormat } | null
  size: Size
  zoom: UiZoom
  crop: Rect | null
  edge: Edge | null
  angle: number
  style: string | null
}

export interface FrameImageRequest {
  image: string
  capturedAt: Density | null
  framing: Framing
}

export interface CaptureRequest {
  source: string
  delay: CaptureDelay
  original: string | null
  framing: Framing
}

type Arguments = Record<string, unknown>

const refuse = (message: string): Outcome<never> => ({ ok: false, message })
const accept = <T>(value: T): Outcome<T> => ({ ok: true, value })

const listed = (values: readonly (string | number)[]) => `${values.slice(0, -1).join(', ')} or ${values[values.length - 1]}`
const isWhole = (value: unknown, minimum: number, maximum = Infinity): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= minimum && value <= maximum
const isObject = (value: unknown): value is Arguments => typeof value === 'object' && value !== null && !Array.isArray(value)
const keysBeyond = (value: Arguments, allowed: readonly string[]) => Object.keys(value).filter((key) => !allowed.includes(key))
const unknownMessage = (names: string[], whatItTakes: string) => `Unknown input: ${names.join(', ')}. ${whatItTakes}`

const FORMATS = Object.keys(FORMAT_LABEL) as ExportFormat[]
const OUTPUT_EXTENSIONS = FORMATS.map((format) => `.${format}`)
const WHAT_SIZE_TAKES = `size takes a preset name (${SIZE_PRESETS.map((candidate) => candidate.name).join(', ')}) or { width, height } as whole pixels from ${MIN_SIDE} to ${MAX_SIDE}.`
const WHAT_CROP_TAKES = 'crop takes whole pixels: x and y from 0, width and height from 1.'

function unknownInputs(tool: string, args: Arguments): Outcome<null> {
  const allowed = Object.keys(TOOLS.find((candidate) => candidate.name === tool)!.inputSchema.properties)
  const unknown = keysBeyond(args, allowed)
  return unknown.length === 0 ? accept(null) : refuse(unknownMessage(unknown, `${tool} takes ${allowed.join(', ') || 'no inputs'}.`))
}

function unknownPartsOf(input: string, value: Arguments, allowed: readonly string[], whatItTakes: string): Outcome<null> {
  const unknown = keysBeyond(value, allowed)
  return unknown.length === 0 ? accept(null) : refuse(unknownMessage(unknown.map((key) => `${input}.${key}`), whatItTakes))
}

function pathEnding(args: Arguments, name: string, extensions: string[]): Outcome<string | null> {
  const value = args[name]
  if (value === undefined) return accept(null)
  if (typeof value === 'string' && extensions.some((extension) => value.toLowerCase().endsWith(extension))) return accept(value)
  return refuse(`${name} takes a path ending in ${listed(extensions)}.`)
}

function requiredText(args: Arguments, name: string): Outcome<string> {
  const value = args[name]
  if (typeof value === 'string' && value.length > 0) return accept(value)
  return refuse(`${name} takes non-empty text and is required.`)
}

function oneOf<T extends number>(args: Arguments, name: string, allowed: readonly T[], fallback: T): Outcome<T>
function oneOf<T extends number>(args: Arguments, name: string, allowed: readonly T[], fallback: null): Outcome<T | null>
function oneOf<T extends number>(args: Arguments, name: string, allowed: readonly T[], fallback: T | null): Outcome<T | null> {
  const value = args[name]
  if (value === undefined) return accept(fallback)
  if (allowed.includes(value as T)) return accept(value as T)
  return refuse(`${name} takes ${listed(allowed)}.`)
}

function sizeFrom(args: Arguments): Outcome<Size> {
  const value = args.size
  if (value === undefined) return accept(DEFAULT_DOC.size)
  const preset = typeof value === 'string' ? SIZE_PRESETS.find((candidate) => candidate.name === value) : undefined
  if (preset) return accept({ width: preset.width, height: preset.height })
  if (isObject(value)) {
    const unknown = unknownPartsOf('size', value, ['width', 'height'], WHAT_SIZE_TAKES)
    if (!unknown.ok) return unknown
    if (isWhole(value.width, MIN_SIDE, MAX_SIDE) && isWhole(value.height, MIN_SIDE, MAX_SIDE)) return accept({ width: value.width, height: value.height })
  }
  return refuse(WHAT_SIZE_TAKES)
}

function cropFrom(args: Arguments): Outcome<Rect | null> {
  const value = args.crop
  if (value === undefined) return accept(null)
  if (isObject(value)) {
    const unknown = unknownPartsOf('crop', value, ['x', 'y', 'width', 'height'], WHAT_CROP_TAKES)
    if (!unknown.ok) return unknown
    if (isWhole(value.x, 0) && isWhole(value.y, 0) && isWhole(value.width, 1) && isWhole(value.height, 1)) {
      return accept({ x: value.x, y: value.y, w: value.width, h: value.height })
    }
  }
  return refuse(WHAT_CROP_TAKES)
}

function edgeFrom(args: Arguments): Outcome<Edge | null> {
  const value = args.edge
  if (value === undefined) return accept(null)
  return isEdge(value) ? accept(value) : refuse(`edge takes ${listed(EDGES)}.`)
}

function angleFrom(args: Arguments): Outcome<number> {
  const value = args.light
  if (value === undefined) return accept(DEFAULT_DOC.angle)
  return typeof value === 'number' && Number.isFinite(value) ? accept(normalizeAngle(value)) : refuse('light takes a number of degrees.')
}

function framingFrom(args: Arguments): Outcome<Framing> {
  const output = pathEnding(args, 'output', OUTPUT_EXTENSIONS)
  if (!output.ok) return output
  const size = sizeFrom(args)
  if (!size.ok) return size
  const zoom = oneOf(args, 'zoom', UI_ZOOMS, DEFAULT_DOC.zoom)
  if (!zoom.ok) return zoom
  const crop = cropFrom(args)
  if (!crop.ok) return crop
  const edge = edgeFrom(args)
  if (!edge.ok) return edge
  const angle = angleFrom(args)
  if (!angle.ok) return angle
  const style = pathEnding(args, 'style', ['.json'])
  if (!style.ok) return style
  const format = output.value && FORMATS.find((candidate) => output.value!.toLowerCase().endsWith(`.${candidate}`))
  return accept({
    output: output.value && format ? { path: output.value, format } : null,
    size: size.value,
    zoom: zoom.value,
    crop: crop.value,
    edge: edge.value,
    angle: angle.value,
    style: style.value
  })
}

export function checkListSources(args: Arguments): Outcome<null> {
  return unknownInputs('list_capture_sources', args)
}

export function checkFrameImage(args: Arguments): Outcome<FrameImageRequest> {
  const unknown = unknownInputs('frame_image', args)
  if (!unknown.ok) return unknown
  const image = requiredText(args, 'image')
  if (!image.ok) return image
  const capturedAt = oneOf(args, 'capturedAt', DENSITIES, null)
  if (!capturedAt.ok) return capturedAt
  const framing = framingFrom(args)
  if (!framing.ok) return framing
  return accept({ image: image.value, capturedAt: capturedAt.value, framing: framing.value })
}

export function checkCapture(args: Arguments): Outcome<CaptureRequest> {
  const unknown = unknownInputs('capture_screenshot', args)
  if (!unknown.ok) return unknown
  const source = requiredText(args, 'source')
  if (!source.ok) return source
  const delay = oneOf(args, 'delay', CAPTURE_DELAYS, CAPTURE_DELAYS[0])
  if (!delay.ok) return delay
  const original = pathEnding(args, 'original', ['.png'])
  if (!original.ok) return original
  const framing = framingFrom(args)
  if (!framing.ok) return framing
  return accept({ source: source.value, delay: delay.value, original: original.value, framing: framing.value })
}

export function settledCrop(crop: Rect | null, picture: Size): Outcome<Rect | null> {
  if (!crop) return accept(null)
  const inside = crop.x + crop.w <= picture.width && crop.y + crop.h <= picture.height
  if (!inside) return refuse(`The crop isn’t inside the picture, which is ${picture.width} × ${picture.height}.`)
  return accept(settleSelection(crop, picture))
}

export function docFor(framing: Framing, capturedAt: Density, crop: Rect | null): Doc {
  return { ...DEFAULT_DOC, size: framing.size, capturedAt, zoom: framing.zoom, crop, edge: framing.edge, angle: framing.angle }
}
