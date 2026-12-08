import { describe, expect, it } from 'vitest'
import { TOOLS } from '@/mcp/tools'
import { CAPTURE_DELAYS } from '@/app/limits'
import { DENSITIES, EDGES, UI_ZOOMS } from '@/app/doc'
import { SIZE_PRESETS } from '@/app/size'

const tool = (name: string) => TOOLS.find((candidate) => candidate.name === name)!
const property = (name: string, input: string) => tool(name).inputSchema.properties[input] as Record<string, any>

describe('TOOLS', () => {
  it('offers the three tools, none reaching outside the computer or overwriting', () => {
    expect(TOOLS.map((candidate) => candidate.name)).toEqual(['list_capture_sources', 'capture_screenshot', 'frame_image'])
    for (const candidate of TOOLS) {
      expect(candidate.annotations.openWorldHint).toBe(false)
      expect(candidate.annotations.destructiveHint).toBe(false)
    }
    expect(TOOLS.map((candidate) => candidate.annotations.readOnlyHint)).toEqual([true, false, false])
  })

  it('takes the app’s sizes, zooms, edges, scalings and delays', () => {
    expect(property('frame_image', 'size').anyOf[0].enum).toEqual(SIZE_PRESETS.map((preset) => preset.name))
    expect(property('frame_image', 'zoom').enum).toEqual(UI_ZOOMS)
    expect(property('frame_image', 'edge').enum).toEqual(EDGES)
    expect(property('frame_image', 'capturedAt').enum).toEqual(DENSITIES)
    expect(property('capture_screenshot', 'delay').enum).toEqual(CAPTURE_DELAYS)
  })

  it('describes the tools in the spec’s words', () => {
    expect(tool('frame_image').description.startsWith('Puts a screenshot into a frame: Cawmera’s background, light, frame and shadow')).toBe(true)
    expect(tool('capture_screenshot').inputSchema.required).toEqual(['source'])
    expect(tool('frame_image').inputSchema.required).toEqual(['image'])
    expect(tool('list_capture_sources').inputSchema.properties).toEqual({})
  })
})
