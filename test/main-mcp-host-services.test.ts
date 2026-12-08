import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ handlers: new Map<string, (event: unknown, ...args: unknown[]) => unknown>(), pictures: '' }))

vi.mock('electron', () => ({
  app: { getPath: (name: string) => (name === 'pictures' ? state.pictures : '') },
  ipcMain: { handle: (channel: string, handler: (event: unknown, ...args: unknown[]) => unknown) => state.handlers.set(channel, handler) },
  screen: { getPrimaryDisplay: () => ({ scaleFactor: 1.5 }) }
}))

const { registerFramingServices } = await import('../src/main/mcp/host-services')

const page = { id: 1 } as unknown as Electron.WebContents
const stranger = { id: 2 } as unknown as Electron.WebContents
const ask = (channel: string, ...args: unknown[]) => state.handlers.get(channel)!({ sender: page }, ...args)

let dir = ''
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'cawmera-services-'))
  state.pictures = dir
  registerFramingServices(page)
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
