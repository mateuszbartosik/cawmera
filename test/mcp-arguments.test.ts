import { describe, expect, it } from 'vitest'
import { checkCapture, checkFrameImage, docFor, settledCrop, type Framing } from '@/mcp/arguments'
import { DEFAULT_DOC } from '@/app/doc'

const framingOf = (args: Record<string, unknown>) => {
  const outcome = checkFrameImage({ image: 'C:\\a.png', ...args })
  if (!outcome.ok) throw new Error(outcome.message)
  return outcome.value.framing
}

describe('checkFrameImage', () => {
  it('frames with the app’s defaults when given only an image', () => {
    expect(checkFrameImage({ image: 'C:\\shots\\a.png' })).toEqual({
      ok: true,
      value: {
        image: 'C:\\shots\\a.png',
        capturedAt: null,
        framing: { output: null, size: { width: 1600, height: 1000 }, zoom: 1, crop: null, edge: null, angle: 315, style: null }
      }
    })
  })

  it('reads every framing input', () => {
    expect(framingOf({ size: 'Article (OG)' }).size).toEqual({ width: 1200, height: 630 })
    expect(framingOf({ size: { width: 800, height: 600 } }).size).toEqual({ width: 800, height: 600 })
    expect(framingOf({ zoom: 0.8 }).zoom).toBe(0.8)
    expect(framingOf({ crop: { x: 10, y: 20, width: 300, height: 200 } }).crop).toEqual({ x: 10, y: 20, w: 300, h: 200 })
    expect(framingOf({ edge: 'b' }).edge).toBe('b')
    expect(framingOf({ light: 405 }).angle).toBe(45)
    expect(framingOf({ output: 'D:\\out\\x.PNG' }).output).toEqual({ path: 'D:\\out\\x.PNG', format: 'png' })
    expect(framingOf({ style: 'D:\\brand.json' }).style).toBe('D:\\brand.json')
    expect(checkFrameImage({ image: 'C:\\a.png', capturedAt: 1.25 })).toMatchObject({ ok: true, value: { capturedAt: 1.25 } })
  })

  it.each([
    [{ size: { width: 399, height: 600 } }, /size/],
    [{ size: 'Huge' }, /size/],
    [{ zoom: 0.5 }, /zoom/],
    [{ edge: 'top' }, /edge/],
    [{ capturedAt: 3 }, /capturedAt/],
    [{ light: 'left' }, /light/],
    [{ output: 'D:\\x.jpg' }, /\.webp or \.png/],
    [{ crop: { x: -1, y: 0, width: 10, height: 10 } }, /crop/],
    [{ crop: { x: 0, y: 0, width: 10.5, height: 10 } }, /crop/],
    [{ style: 'D:\\s.txt' }, /style/]
  ])('refuses %j', (extra, message) => {
    expect(checkFrameImage({ image: 'C:\\a.png', ...extra })).toEqual({ ok: false, message: expect.stringMatching(message) })
  })

  it('refuses inputs it doesn’t know, naming them', () => {
    expect(checkFrameImage({ image: 'C:\\a.png', angle: 90 })).toEqual({ ok: false, message: expect.stringMatching(/Unknown input: angle/) })
  })

  it('refuses keys it doesn’t know inside size and crop, naming them', () => {
    expect(checkFrameImage({ image: 'C:\\a.png', size: { width: 800, height: 600, depth: 2 } })).toEqual({
      ok: false,
      message:
        'Unknown input: size.depth. size takes a preset name (Default 16:10, Article (OG), Wide 16:9, Square, Portrait 4:5) or { width, height } as whole pixels from 400 to 4000.'
    })
    expect(checkFrameImage({ image: 'C:\\a.png', crop: { x: 0, y: 0, w: 10, h: 10 } })).toEqual({
      ok: false,
      message: 'Unknown input: crop.w, crop.h. crop takes whole pixels: x and y from 0, width and height from 1.'
    })
  })

  it('needs an image to frame and a source to capture', () => {
    expect(checkFrameImage({})).toEqual({ ok: false, message: expect.stringMatching(/image/) })
    expect(checkFrameImage({ image: '' })).toEqual({ ok: false, message: expect.stringMatching(/image/) })
    expect(checkCapture({})).toEqual({ ok: false, message: expect.stringMatching(/source/) })
  })
})

describe('checkCapture', () => {
  it('captures after 3 s unless asked to wait 5 or 10', () => {
    expect(checkCapture({ source: 'Notes' })).toMatchObject({ ok: true, value: { source: 'Notes', delay: 3, original: null } })
    expect(checkCapture({ source: 'Notes', delay: 10 })).toMatchObject({ ok: true, value: { delay: 10 } })
    expect(checkCapture({ source: 'Notes', delay: 0 })).toEqual({ ok: false, message: expect.stringMatching(/delay/) })
    expect(checkCapture({ source: 'Notes', original: 'x.webp' })).toEqual({ ok: false, message: expect.stringMatching(/\.png/) })
    expect(checkCapture({ source: 'Notes', original: 'D:\\raw.png' })).toMatchObject({ ok: true, value: { original: 'D:\\raw.png' } })
  })

  it('refuses an input it doesn’t take, naming the tool', () => {
    expect(checkCapture({ source: 'Notes', image: 'C:\\a.png' })).toEqual({
      ok: false,
      message: expect.stringMatching(/Unknown input: image\. capture_screenshot takes source/)
    })
  })
})

describe('settledCrop', () => {
  const picture = { width: 2000, height: 1000 }

  it('keeps a crop inside the picture, and drops one of the whole picture', () => {
    expect(settledCrop({ x: 10, y: 20, w: 300, h: 200 }, picture)).toEqual({ ok: true, value: { x: 10, y: 20, w: 300, h: 200 } })
    expect(settledCrop({ x: 0, y: 0, w: 2000, h: 1000 }, picture)).toEqual({ ok: true, value: null })
    expect(settledCrop(null, picture)).toEqual({ ok: true, value: null })
  })

  it('refuses a crop outside the picture, giving the picture’s size', () => {
    expect(settledCrop({ x: 1900, y: 0, w: 200, h: 100 }, picture)).toEqual({ ok: false, message: expect.stringMatching(/2000 × 1000/) })
  })
})

describe('docFor', () => {
  it('builds the shot from DEFAULT_DOC and the inputs only', () => {
    const framing: Framing = { output: null, size: { width: 1200, height: 630 }, zoom: 0.8, crop: null, edge: 'b', angle: 45, style: null }
    const crop = { x: 1, y: 2, w: 30, h: 40 }
    expect(docFor(framing, 1.5, crop)).toEqual({ ...DEFAULT_DOC, size: framing.size, capturedAt: 1.5, zoom: 0.8, crop, edge: 'b', angle: 45 })
  })
})
