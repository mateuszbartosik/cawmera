import { mkdtemp, readFile, rm, truncate, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { MAX_STYLE_FILE_BYTES, readImageFile, readStyleFile, resolveOutput, writeNewFile } from '../src/main/mcp/files'
import type { Outcome, OutputTarget } from '../src/shared/mcp'

const tempDirs: string[] = []

afterAll(() => Promise.all(tempDirs.map((dir) => rm(dir, { recursive: true, force: true, maxRetries: 3 }))))

async function tempDir() {
  const dir = await mkdtemp(join(tmpdir(), 'cawmera-files-'))
  tempDirs.push(dir)
  return dir
}

const failure = (outcome: Outcome<unknown>) => (outcome.ok ? '' : outcome.message)

describe('writing outputs', () => {
  it('writes a new file, and never overwrites one that exists', async () => {
    const dir = await tempDir()
    const path = join(dir, 'out.webp')
    const target: OutputTarget = { kind: 'given', path, role: 'output' }
    const first = await resolveOutput(target, dir)
    expect(first).toEqual({ ok: true, value: { path, numbered: false } })
    expect(await writeNewFile({ path, numbered: false }, new Uint8Array([1, 1]))).toEqual({ ok: true, value: path })
    expect(failure(await resolveOutput(target, dir))).toMatch(/already exists/)
    expect(failure(await writeNewFile({ path, numbered: false }, new Uint8Array([2, 2])))).toMatch(/already exists/)
    expect([...(await readFile(path))]).toEqual([1, 1])
  })

  it('numbers a default name that’s taken: -framed, then -framed-2', async () => {
    const dir = await tempDir()
    const image = join(dir, 'a.png')
    await writeFile(image, new Uint8Array([1]))
    const written: string[] = []
    for (let time = 0; time < 2; time++) {
      const output = await resolveOutput({ kind: 'beside-image', image, format: 'webp' }, dir)
      if (!output.ok) throw new Error(output.message)
      const result = await writeNewFile(output.value, new Uint8Array([time]))
      if (!result.ok) throw new Error(result.message)
      written.push(result.value)
    }
    expect(written).toEqual([join(dir, 'a-framed.webp'), join(dir, 'a-framed-2.webp')])
  })

  it('puts a capture in the Pictures folder under its shot name', async () => {
    const pictures = await tempDir()
    const output = await resolveOutput({ kind: 'pictures', stem: 'jolly-otter-mango', format: 'webp' }, pictures)
    expect(output).toEqual({ ok: true, value: { path: join(pictures, 'jolly-otter-mango.webp'), numbered: true } })
  })

  it.each(['shots\\a.png', '\\\\server\\share\\a.png', '\\\\?\\C:\\a.png', '//server/share/a.png'])('refuses %s', async (path) => {
    const dir = await tempDir()
    expect((await readImageFile(path)).ok).toBe(false)
    expect((await resolveOutput({ kind: 'given', path, role: 'output' }, dir)).ok).toBe(false)
    expect((await resolveOutput({ kind: 'beside-image', image: path, format: 'png' }, dir)).ok).toBe(false)
  })

  it('refuses a pictures folder that is a network share, and uses a local one', async () => {
    const target: OutputTarget = { kind: 'pictures', stem: 'jolly-otter-mango', format: 'webp' }
    const share = '\\\\server\\home\\Pictures'
    expect(failure(await resolveOutput(target, share))).toBe(
      `Your Pictures folder, ${share}, isn’t a folder on a local drive, so Cawmera won’t write there. Give an output path.`
    )
    const pictures = await tempDir()
    expect(await resolveOutput(target, pictures)).toEqual({ ok: true, value: { path: join(pictures, 'jolly-otter-mango.webp'), numbered: true } })
  })

  it('refuses a colon after the drive, which would write a stream inside another file', async () => {
    const dir = await tempDir()
    await writeFile(join(dir, 'notes.txt'), 'x')
    const streamPath = join(dir, 'notes.txt:x.png')
    const message = `${streamPath} has a “:” after the drive, which Windows reads as a stream inside another file. Give a plain file path.`
    expect(failure(await resolveOutput({ kind: 'given', path: streamPath, role: 'output' }, dir))).toBe(message)
    expect(failure(await resolveOutput({ kind: 'given', path: streamPath, role: 'original' }, dir))).toBe(message)
    expect(failure(await readImageFile(streamPath))).toBe(message)
  })

  it('refuses a relative path by saying it must be absolute', async () => {
    expect(failure(await readImageFile('shots/a.png'))).toMatch(/absolute/)
  })

  it('refuses an output whose folder is missing, or with the wrong extension', async () => {
    const dir = await tempDir()
    const given = (path: string, role: 'output' | 'original' = 'output') => resolveOutput({ kind: 'given', path, role }, dir)
    expect(failure(await given(join(dir, 'nowhere', 'x.webp')))).toMatch(/folder/)
    expect(failure(await given(join(dir, 'x.jpg')))).toMatch(/\.webp or \.png/)
    expect(failure(await given(join(dir, 'x.webp'), 'original'))).toMatch(/\.png/)
    expect((await given(join(dir, 'x.png'), 'original')).ok).toBe(true)
  })
})

describe('reading files', () => {
  it('reads an image, and says when it’s missing or not an image', async () => {
    const dir = await tempDir()
    const image = join(dir, 'a.png')
    await writeFile(image, new Uint8Array([1, 2, 3]))
    expect(await readImageFile(image)).toEqual({ ok: true, value: new Uint8Array([1, 2, 3]) })
    expect(failure(await readImageFile(join(dir, 'missing.png')))).toMatch(/no image at/)
    expect(failure(await readImageFile(join(dir, 'a.txt')))).toMatch(/PNG, JPEG, WebP, GIF or BMP/)
    expect(failure(await resolveOutput({ kind: 'beside-image', image: join(dir, 'missing.png'), format: 'png' }, dir))).toMatch(
      /no image at/
    )
  })

  it('refuses a file too large before reading it', async () => {
    const dir = await tempDir()
    const style = join(dir, 'big.json')
    await writeFile(style, '{}')
    await truncate(style, MAX_STYLE_FILE_BYTES + 1)
    expect(failure(await readStyleFile(style))).toMatch(/too large/)
  })

  it('reads a house style file as text', async () => {
    const dir = await tempDir()
    const style = join(dir, 'house.json')
    await writeFile(style, '{"edge":"soft"}')
    expect(await readStyleFile(style)).toEqual({ ok: true, value: '{"edge":"soft"}' })
    expect(failure(await readStyleFile(join(dir, 'missing.json')))).toMatch(/no house style at/)
  })
})
