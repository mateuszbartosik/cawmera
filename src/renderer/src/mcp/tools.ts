import type { ToolDefinition } from '@shared/mcp'
import { DENSITIES, EDGES, UI_ZOOMS } from '../app/doc'
import { CAPTURE_DELAYS } from '../app/limits'
import { MAX_SIDE, MIN_SIDE, SIZE_PRESETS } from '../app/size'

const NOTHING_SENT = 'Cawmera itself sends nothing anywhere.'

const side = { type: 'integer', minimum: MIN_SIDE, maximum: MAX_SIDE }
const pixel = { type: 'integer', minimum: 0 }
const length = { type: 'integer', minimum: 1 }

const outputProperty = (defaultPlace: string) => ({
  type: 'string',
  description: `Absolute path ending in .webp or .png; the extension sets the format, and WebP is lossless. It must not exist yet: Cawmera never overwrites a file. Default: ${defaultPlace}`
})

const framingProperties = (defaultOutput: string) => ({
  output: outputProperty(defaultOutput),
  size: {
    description: 'A preset name, or { width, height } from 400 to 4000 px. Default: Default 16:10 (1600 × 1000).',
    anyOf: [
      { type: 'string', enum: SIZE_PRESETS.map((preset) => preset.name) },
      { type: 'object', properties: { width: side, height: side }, required: ['width', 'height'], additionalProperties: false }
    ]
  },
  zoom: {
    type: 'number',
    enum: UI_ZOOMS,
    description: 'UI zoom: 1, 0.8 or 0.6; a smaller zoom shows more of the UI, smaller. Default 1.'
  },
  crop: {
    type: 'object',
    description: 'The part of the picture to frame, in its pixels. Default: the whole picture.',
    properties: { x: pixel, y: pixel, width: length, height: length },
    required: ['x', 'y', 'width', 'height'],
    additionalProperties: false
  },
  edge: {
    type: 'string',
    enum: EDGES,
    description: 'The edge the screenshot comes in from, as in Cawmera’s Edge control: tl, t, tr, l, c (inside), r, bl, b, br. Default: automatic.'
  },
  light: {
    type: 'number',
    description: 'Where the light comes from, in degrees clockwise from the top. Default 315 (top left). For a set of images, keep neighbours at least 60° apart.'
  },
  style: {
    type: 'string',
    description: 'Absolute path to a house style .json from Cawmera’s Export style. Default: Cawmera’s default style.'
  }
})

const annotations = (title: string, reads: boolean) => ({
  title,
  readOnlyHint: reads,
  destructiveHint: false,
  idempotentHint: reads,
  openWorldHint: false
})

export const TOOLS: ToolDefinition[] = [
  {
    name: 'list_capture_sources',
    title: 'List windows and screens',
    description: `Lists the windows and screens Cawmera can capture: an id, the name, the kind, and each screen’s scaling. No thumbnails. Window names go to you and your model; ${NOTHING_SENT}`,
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: annotations('List windows and screens', true)
  },
  {
    name: 'capture_screenshot',
    title: 'Capture and frame a screenshot',
    description: `Takes a screenshot of a window or screen after Cawmera’s countdown and puts it into a frame. Writes a WebP or PNG and returns a preview. The countdown shows on screen with a Cancel button; if the person at the computer cancels, don’t capture again unless they ask. The preview and the file’s path go to you and your model; ${NOTHING_SENT}`,
    inputSchema: {
      type: 'object',
      properties: {
        source: { type: 'string', description: 'An id from list_capture_sources, or a name that matches exactly one window or screen.' },
        delay: { type: 'number', enum: CAPTURE_DELAYS, description: 'Seconds of countdown before the capture: 3, 5 or 10. Default 3.' },
        original: {
          type: 'string',
          description: 'Absolute path ending in .png. Also writes the unframed capture there, so you can frame it again with frame_image instead of capturing again.'
        },
        ...framingProperties('a new file in the Pictures folder.')
      },
      required: ['source'],
      additionalProperties: false
    },
    annotations: annotations('Capture and frame a screenshot', false)
  },
  {
    name: 'frame_image',
    title: 'Frame an image',
    description: `Puts a screenshot into a frame: Cawmera’s background, light, frame and shadow, with the UI at one scale. Writes a WebP or PNG and returns a preview. The preview and the file’s path go to you and your model; ${NOTHING_SENT}`,
    inputSchema: {
      type: 'object',
      properties: {
        image: { type: 'string', description: 'Absolute path to a PNG, JPEG, WebP, GIF or BMP, up to 60 megapixels.' },
        capturedAt: {
          type: 'number',
          enum: DENSITIES,
          description: 'The display scaling the screenshot was taken at: 1, 1.25, 1.5 or 2. Pass it when you know it. Default: this computer’s main display scaling.'
        },
        ...framingProperties('beside the image, as <name>-framed.webp.')
      },
      required: ['image'],
      additionalProperties: false
    },
    annotations: annotations('Frame an image', false)
  }
]
