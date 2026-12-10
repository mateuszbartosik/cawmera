import { describe, expect, it } from 'vitest'
import { findSource, sourcesText } from '@/mcp/sources'
import type { CaptureSource } from '@shared/types'

const source = (id: string, name: string, kind: CaptureSource['kind'], scaleFactor = 1): CaptureSource => ({
  id,
  name,
  kind,
  thumbnail: 'data:image/png;base64,AAAA',
  appIcon: null,
  scaleFactor,
  displayId: kind === 'screen' ? '1' : null
})

const sources = [
  source('screen:1:0', 'Screen 1', 'screen', 1.5),
  source('window:42:0', 'Notes', 'window'),
  source('window:43:0', 'Twin', 'window'),
  source('window:44:0', 'Twin', 'window')
]

describe('findSource', () => {
  it('finds a source by its id, or by a name only one has', () => {
    expect(findSource(sources, 'window:42:0')).toEqual({ ok: true, value: sources[1] })
    expect(findSource(sources, 'Notes')).toEqual({ ok: true, value: sources[1] })
  })

  it('says when nothing matches, or how many share the name', () => {
    expect(findSource(sources, 'Missing')).toEqual({ ok: false, message: expect.stringMatching(/list_capture_sources/) })
    expect(findSource(sources, 'Twin')).toEqual({ ok: false, message: expect.stringMatching(/2 .* named/) })
  })
})

describe('sourcesText', () => {
  it('lists id, name and kind, with scaling for screens only and no thumbnails', () => {
    expect(JSON.parse(sourcesText(sources.slice(0, 2)))).toEqual([
      { id: 'screen:1:0', name: 'Screen 1', kind: 'screen', scaling: 1.5 },
      { id: 'window:42:0', name: 'Notes', kind: 'window' }
    ])
  })
})
