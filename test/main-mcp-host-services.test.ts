import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CaptureSource } from '../src/shared/types'

const state = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, ...args: unknown[]) => unknown>(),
  listeners: new Map<string, (event: unknown, ...args: unknown[]) => void>(),
  pictures: ''
}))

vi.mock('electron', () => ({
  app: { getPath: (name: string) => (name === 'pictures' ? state.pictures : '') },
  ipcMain: {
    handle: (channel: string, handler: (event: unknown, ...args: unknown[]) => unknown) => state.handlers.set(channel, handler),
    on: (channel: string, listener: (event: unknown, ...args: unknown[]) => void) => state.listeners.set(channel, listener)
  },
  screen: { getPrimaryDisplay: () => ({ scaleFactor: 1.5 }) }
}))

const { registerCaptureServices, registerFramingServices } = await import('../src/main/mcp/host-services')
const { createFileWriter } = await import('../src/main/mcp/files')

const page = { id: 1 } as unknown as Electron.WebContents
const stranger = { id: 2 } as unknown as Electron.WebContents
const ask = (channel: string, ...args: unknown[]) => state.handlers.get(channel)!({ sender: page }, ...args)

let dir = ''
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'cawmera-services-'))
  state.pictures = dir
  registerFramingServices(page, createFileWriter())
})
afterAll(() => rm(dir, { recursive: true, force: true }))

describe('framing services', () => {
  it('registers the five channels', () => {
    expect([...state.handlers.keys()].sort()).toEqual(
      ['mcp:main-display-scaling', 'mcp:read-image', 'mcp:read-style', 'mcp:resolve-outputs', 'mcp:write-image'].sort()
    )
  })

  it('answers only the hidden page', async () => {
    for (const channel of state.handlers.keys()) {
      expect(() => state.handlers.get(channel)!({ sender: stranger }, join(dir, 'a.png'))).toThrow(/drawing page/)
    }
    expect(await ask('mcp:main-display-scaling')).toBe(1.5)
  })

  const nowhere = join(tmpdir(), 'cawmera-folder-that-does-not-exist', 'a.png')

  it('refuses a list of targets that is not an array', async () => {
    expect(await ask('mcp:resolve-outputs', { kind: 'given', path: nowhere, role: 'output' })).toEqual({
      ok: false,
      message: expect.stringMatching(/drawing page/)
    })
  })

  it.each([
    ['an unknown kind', { kind: 'desktop', path: nowhere }],
    ['a given path that is not a string', { kind: 'given', path: 5, role: 'output' }],
    ['a role that is neither', { kind: 'given', path: nowhere, role: 'framed' }],
    ['a format that is neither', { kind: 'beside-image', image: nowhere, format: 'jpg' }],
    ['a pictures stem of ..', { kind: 'pictures', stem: '..', format: 'webp' }],
    ['a pictures stem of .', { kind: 'pictures', stem: '.', format: 'webp' }],
    ['an empty pictures stem', { kind: 'pictures', stem: '', format: 'webp' }],
    ['a pictures stem with a slash', { kind: 'pictures', stem: 'a/b', format: 'webp' }],
    ['a pictures stem with a backslash', { kind: 'pictures', stem: '..\\up', format: 'webp' }],
    ['a pictures stem with a drive', { kind: 'pictures', stem: 'C:x', format: 'webp' }],
    ['a pictures stem with a stream', { kind: 'pictures', stem: 'shot:hidden', format: 'webp' }],
    ['a pictures stem Windows keeps for a device', { kind: 'pictures', stem: 'NUL', format: 'webp' }],
    ['a pictures stem that is a device name before a dot', { kind: 'pictures', stem: 'com1.shot', format: 'png' }],
    ['null', null]
  ])('refuses %s', async (_name, target) => {
    expect(await ask('mcp:resolve-outputs', [target])).toEqual({ ok: false, message: expect.stringMatching(/drawing page/) })
    expect(await ask('mcp:write-image', target, new Uint8Array([1]))).toEqual({ ok: false, message: expect.stringMatching(/drawing page/) })
  })

  it('resolves each target in order, and the first failure wins', async () => {
    const taken = join(dir, 'taken.png')
    await writeFile(taken, 'x')
    expect(await ask('mcp:resolve-outputs', [{ kind: 'pictures', stem: 'jolly-otter', format: 'webp' }, { kind: 'given', path: join(dir, 'new.png'), role: 'original' }])).toEqual({
      ok: true,
      value: [join(dir, 'jolly-otter.webp'), join(dir, 'new.png')]
    })
    expect(await ask('mcp:resolve-outputs', [{ kind: 'given', path: 'relative.png', role: 'output' }, { kind: 'given', path: taken, role: 'output' }])).toEqual({
      ok: false,
      message: expect.stringMatching(/absolute/)
    })
  })

  it('writes only where resolveOutput says, after checking again', async () => {
    const taken = join(dir, 'kept.png')
    await writeFile(taken, 'keep me')
    expect(await ask('mcp:write-image', { kind: 'given', path: taken, role: 'output' }, new Uint8Array([1, 2]))).toEqual({
      ok: false,
      message: expect.stringMatching(/already exists/)
    })
    expect(await readFile(taken, 'utf8')).toBe('keep me')

    const stray = join(dir, 'stray.webp')
    expect(await ask('mcp:write-image', { kind: 'pictures', stem: 'jolly-otter', format: 'webp', path: stray }, new Uint8Array([7]))).toEqual({
      ok: true,
      value: join(dir, 'jolly-otter.webp')
    })
    expect([...(await readFile(join(dir, 'jolly-otter.webp')))]).toEqual([7])
    expect(existsSync(stray)).toBe(false)

    expect(await ask('mcp:write-image', { kind: 'pictures', stem: 'jolly-otter', format: 'webp' }, 'not bytes')).toEqual({
      ok: false,
      message: expect.stringMatching(/no image/)
    })
    expect(await ask('mcp:write-image', { kind: 'pictures', stem: 'jolly-otter', format: 'webp' }, new Uint8Array([]))).toEqual({
      ok: false,
      message: expect.stringMatching(/no image/)
    })
  })
})

describe('capture services', () => {
  const notes: CaptureSource = { id: 'window:42:0', name: 'Notes', kind: 'window', thumbnail: '', appIcon: null, scaleFactor: 1, displayId: null }
  const countdown = { show: vi.fn(async () => true), tick: vi.fn(), hide: vi.fn(async () => {}), close: vi.fn() }
  const capture = { listSources: vi.fn(async () => [notes]), arm: vi.fn(), countdown }
  const tick = (sender: Electron.WebContents, remaining: unknown) => state.listeners.get('mcp:countdown-tick')!({ sender }, remaining)

  beforeAll(() => registerCaptureServices(page, capture))
  beforeEach(() => vi.clearAllMocks())

  it('answers only the hidden page, and hears ticks only from it', () => {
    for (const channel of ['mcp:list-sources', 'mcp:prepare-capture', 'mcp:countdown-show', 'mcp:countdown-hide']) {
      expect(() => state.handlers.get(channel)!({ sender: stranger }, { displayId: null, seconds: 3 })).toThrow(/drawing page/)
    }
    tick(stranger, 2)
    expect(capture.listSources).not.toHaveBeenCalled()
    expect(capture.arm).not.toHaveBeenCalled()
    expect(countdown.show).not.toHaveBeenCalled()
    expect(countdown.hide).not.toHaveBeenCalled()
    expect(countdown.tick).not.toHaveBeenCalled()

    tick(page, 2)
    expect(countdown.tick).toHaveBeenCalledWith(2)
  })

  it('lists sources, arms the listed one asked for, and hides the countdown for the page', async () => {
    expect(await ask('mcp:list-sources')).toEqual([notes])
    expect(await ask('mcp:prepare-capture', 'window:42:0')).toBe(true)
    expect(await ask('mcp:prepare-capture', 'C:\\Windows')).toBe(false)
    expect(capture.arm.mock.calls).toEqual([[notes]])
    await ask('mcp:countdown-hide')
    expect(countdown.hide).toHaveBeenCalledOnce()
  })

  it('arms only what the page’s last listing has, so a window gone since isn’t armed', async () => {
    await ask('mcp:list-sources')
    capture.listSources.mockResolvedValueOnce([])
    expect(await ask('mcp:list-sources')).toEqual([])
    expect(await ask('mcp:prepare-capture', notes.id)).toBe(false)
    expect(capture.arm).not.toHaveBeenCalled()
  })

  it('shows the countdown it’s asked for', async () => {
    expect(await ask('mcp:countdown-show', { displayId: null, seconds: 3, color: '#7FD3FF' })).toBe(true)
    expect(await ask('mcp:countdown-show', { displayId: '2528732444', seconds: 5 })).toBe(true)
    expect(countdown.show.mock.calls).toEqual([[{ displayId: null, seconds: 3, color: '#7FD3FF' }], [{ displayId: '2528732444', seconds: 5 }]])
  })

  it.each([
    ['null', null],
    ['text', '3'],
    ['no displayId', { seconds: 3 }],
    ['a displayId that is a number', { displayId: 1, seconds: 3 }],
    ['seconds that are text', { displayId: null, seconds: '3' }],
    ['seconds that are not finite', { displayId: null, seconds: Number.POSITIVE_INFINITY }],
    ['a colour that is not text', { displayId: null, seconds: 3, color: 0xffffff }]
  ])('shows no countdown for %s', async (_name, request) => {
    expect(await ask('mcp:countdown-show', request)).toBe(false)
    expect(countdown.show).not.toHaveBeenCalled()
  })

  it('ticks only with a finite number', () => {
    for (const remaining of [Number.NaN, Number.POSITIVE_INFINITY, '2', null]) tick(page, remaining)
    expect(countdown.tick).not.toHaveBeenCalled()
  })
})
