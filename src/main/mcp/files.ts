import { lstat, open, readFile, rm, stat, type FileHandle } from 'node:fs/promises'
import { basename, dirname, extname, isAbsolute, join, resolve } from 'node:path'
import type { Outcome, OutputTarget } from '../../shared/mcp'
import { isUncOrDevicePath, localFile, localFolder } from '../renderer-paths'

export const IMAGE_EXTENSIONS: readonly string[] = ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp']
export const MAX_IMAGE_FILE_BYTES = 256 * 1024 * 1024
export const MAX_STYLE_FILE_BYTES = 20 * 1024 * 1024

const OUTPUT_EXTENSIONS = ['.webp', '.png']
const HIGHEST_NUMBER = 999

const WINDOWS_DEVICE_NAME = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]|conin\$|conout\$)$/i

const refuse = (message: string): { ok: false; message: string } => ({ ok: false, message })
const folderMissingOrNotLocal = (path: string) => `The folder for ${path} doesn’t exist, or isn’t a local folder.`

export function deviceNameIn(path: string): string | null {
  const stem = basename(path).split('.')[0].replace(/ +$/, '')
  return WINDOWS_DEVICE_NAME.test(stem) ? stem.toUpperCase() : null
}

function absoluteLocalPath(path: unknown): Outcome<string> {
  if (typeof path !== 'string') return refuse('A path must be a string: the full, absolute path of a file on this computer.')
  if (isUncOrDevicePath(path)) return refuse(`${path} is a network share or device path. Cawmera only uses files on this computer’s own drives.`)
  if (!isAbsolute(path)) return refuse(`${path} isn’t an absolute path. Give the full path of a file on this computer.`)
  const resolved = resolve(path)
  if (isUncOrDevicePath(resolved)) return refuse(`${path} leads to a network share or device. Cawmera only uses files on this computer’s own drives.`)
  if (resolved.slice(2).includes(':')) {
    return refuse(`${path} has a “:” after the drive, which Windows reads as a stream inside another file. Give a plain file path.`)
  }
  const device = deviceNameIn(resolved)
  if (device) return refuse(`${path} is named ${device}, a name Windows keeps for a device. Pick another file name.`)
  return { ok: true, value: resolved }
}

interface ReadableFileKind {
  extensions: readonly string[]
  wrongExtension: (path: string) => string
  missing: (path: string) => string
  maxBytes: number
  tooLarge: (path: string) => string
}

const IMAGE_FILE: ReadableFileKind = {
  extensions: IMAGE_EXTENSIONS,
  wrongExtension: (path) => `${path} isn’t an image Cawmera can read. Use a PNG, JPEG, WebP, GIF or BMP file.`,
  missing: (path) => `There’s no image at ${path}.`,
  maxBytes: MAX_IMAGE_FILE_BYTES,
  tooLarge: (path) => `${path} is too large to be a screenshot.`
}

const STYLE_FILE: ReadableFileKind = {
  extensions: ['.json'],
  wrongExtension: (path) => `${path} isn’t a house style file. It needs the .json extension.`,
  missing: (path) => `There’s no house style at ${path}.`,
  maxBytes: MAX_STYLE_FILE_BYTES,
  tooLarge: (path) => `${path} is too large to be a house style.`
}

async function checkedReadableFile(path: unknown, kind: ReadableFileKind): Promise<Outcome<string>> {
  const absolute = absoluteLocalPath(path)
  if (!absolute.ok) return absolute
  const extension = extname(absolute.value).toLowerCase()
  if (!kind.extensions.includes(extension)) return refuse(kind.wrongExtension(absolute.value))
  if (!(await localFolder(dirname(absolute.value)))) return refuse(folderMissingOrNotLocal(absolute.value))
  if (!(await lstat(absolute.value).catch(() => null))) return refuse(kind.missing(absolute.value))
  const file = await localFile(absolute.value, extension)
  if (!file) return refuse(`${absolute.value} isn’t a file on a local drive.`)
  const info = await stat(file).catch(() => null)
  if (!info) return refuse(kind.missing(file))
  if (info.size > kind.maxBytes) return refuse(kind.tooLarge(file))
  return { ok: true, value: file }
}

async function readCheckedFile(path: unknown, kind: ReadableFileKind): Promise<Outcome<Buffer>> {
  const checked = await checkedReadableFile(path, kind)
  if (!checked.ok) return checked
  try {
    return { ok: true, value: await readFile(checked.value) }
  } catch (error) {
    return refuse(`Couldn’t read ${checked.value}: ${errorReason(error)}`)
  }
}

export async function readImageFile(path: unknown): Promise<Outcome<Uint8Array>> {
  const bytes = await readCheckedFile(path, IMAGE_FILE)
  return bytes.ok ? { ok: true, value: new Uint8Array(bytes.value.buffer, bytes.value.byteOffset, bytes.value.length) } : bytes
}

export async function readStyleFile(path: unknown): Promise<Outcome<string>> {
  const bytes = await readCheckedFile(path, STYLE_FILE)
  return bytes.ok ? { ok: true, value: bytes.value.toString('utf8') } : bytes
}

const alreadyExists = (path: string) => `${path} already exists. Cawmera never overwrites a file; pick another output.`

async function resolveGivenOutput(path: string, role: 'output' | 'original'): Promise<Outcome<{ path: string; numbered: boolean }>> {
  const absolute = absoluteLocalPath(path)
  if (!absolute.ok) return absolute
  const extension = extname(absolute.value).toLowerCase()
  if (role === 'original' ? extension !== '.png' : !OUTPUT_EXTENSIONS.includes(extension)) {
    return refuse(
      role === 'original'
        ? `${absolute.value} must end in .png, since the original is saved as a PNG.`
        : `${absolute.value} must end in .webp or .png.`
    )
  }
  if (!(await localFolder(dirname(absolute.value)))) return refuse(folderMissingOrNotLocal(absolute.value))
  if (await lstat(absolute.value).catch(() => null)) return refuse(alreadyExists(absolute.value))
  return { ok: true, value: { path: absolute.value, numbered: false } }
}

export async function resolveOutput(
  target: OutputTarget,
  picturesFolder: string
): Promise<Outcome<{ path: string; numbered: boolean }>> {
  switch (target.kind) {
    case 'given':
      return resolveGivenOutput(target.path, target.role)
    case 'beside-image': {
      const image = await checkedReadableFile(target.image, IMAGE_FILE)
      if (!image.ok) return image
      const stem = basename(image.value, extname(image.value))
      return { ok: true, value: { path: join(dirname(image.value), `${stem}-framed.${target.format}`), numbered: true } }
    }
    case 'pictures': {
      const folder = await localFolder(picturesFolder)
      if (!folder) {
        return refuse(`Your Pictures folder, ${picturesFolder}, isn’t a folder on a local drive, so Cawmera won’t write there. Give an output path.`)
      }
      return { ok: true, value: { path: join(folder, `${target.stem}.${target.format}`), numbered: true } }
    }
  }
}

function errorReason(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

async function writeIfAbsent(path: string, bytes: Uint8Array): Promise<'written' | 'exists' | Error> {
  let file: FileHandle
  try {
    file = await open(path, 'wx')
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EEXIST' ? 'exists' : (error as Error)
  }
  try {
    await file.writeFile(bytes)
    await file.close()
    return 'written'
  } catch (error) {
    await file.close().catch(() => {})
    await rm(path, { force: true, maxRetries: 3 }).catch(() => {})
    return error as Error
  }
}

export async function writeNewFile(output: { path: string; numbered: boolean }, bytes: Uint8Array): Promise<Outcome<string>> {
  const extension = extname(output.path)
  const stem = output.path.slice(0, output.path.length - extension.length)
  const lastNumber = output.numbered ? HIGHEST_NUMBER : 1
  for (let number = 1; number <= lastNumber; number++) {
    const path = number === 1 ? output.path : `${stem}-${number}${extension}`
    const result = await writeIfAbsent(path, bytes)
    if (result === 'written') return { ok: true, value: path }
    if (result !== 'exists') return refuse(`Couldn’t write ${path}: ${errorReason(result)}`)
  }
  return refuse(output.numbered ? `Couldn’t find a free name for ${output.path}: -2 to -${HIGHEST_NUMBER} are all taken.` : alreadyExists(output.path))
}

export interface FileWriter {
  write(output: { path: string; numbered: boolean }, bytes: Uint8Array): Promise<Outcome<string>>
  finishWriting(): Promise<void>
}

export function createFileWriter(): FileWriter {
  const unfinished = new Set<Promise<Outcome<string>>>()
  let finishing = false
  return {
    async write(output, bytes) {
      if (finishing) return refuse(`Cawmera is quitting, so it didn’t write ${output.path}.`)
      const writing = writeNewFile(output, bytes)
      unfinished.add(writing)
      try {
        return await writing
      } finally {
        unfinished.delete(writing)
      }
    },
    async finishWriting() {
      finishing = true
      await Promise.allSettled(unfinished)
    }
  }
}
