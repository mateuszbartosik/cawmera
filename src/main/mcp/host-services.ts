import { app, ipcMain, screen } from 'electron'
import { basename } from 'node:path'
import type { Outcome, OutputTarget } from '../../shared/mcp'
import type { CaptureSource, CountdownRequest, ImageFormat } from '../../shared/types'
import type { Countdown } from '../countdown'
import { deviceNameIn, readImageFile, readStyleFile, resolveOutput, type FileWriter } from './files'

export interface CaptureServices {
  listSources(): Promise<CaptureSource[]>
  arm(source: CaptureSource): void
  countdown: Countdown
}

const NOT_IN_FILE_NAMES = /[<>:"/\\|?*\u0000-\u001f]/

const UNKNOWN_TARGET: Outcome<never> = { ok: false, message: 'Cawmera’s drawing page asked for an output Cawmera doesn’t write.' }
const NO_IMAGE_BYTES: Outcome<never> = { ok: false, message: 'Cawmera’s drawing page sent no image to write.' }

const isFormat = (value: unknown): value is ImageFormat => value === 'webp' || value === 'png'

function isPlainFileName(name: string): boolean {
  return name !== '' && name !== '.' && name !== '..' && basename(name) === name && !NOT_IN_FILE_NAMES.test(name) && !deviceNameIn(name)
}

function checkedTarget(target: unknown): OutputTarget | null {
  if (typeof target !== 'object' || target === null) return null
  const { kind, path, role, image, stem, format } = target as Record<string, unknown>
  switch (kind) {
    case 'given':
      return typeof path === 'string' && (role === 'output' || role === 'original') ? { kind, path, role } : null
    case 'beside-image':
      return typeof image === 'string' && isFormat(format) ? { kind, image, format } : null
    case 'pictures':
      return typeof stem === 'string' && isPlainFileName(stem) && isFormat(format) ? { kind, stem, format } : null
    default:
      return null
  }
}

const picturesFolder = () => app.getPath('pictures')

async function resolveOutputs(targets: unknown): Promise<Outcome<string[]>> {
  if (!Array.isArray(targets)) return UNKNOWN_TARGET
  const paths: string[] = []
  for (const target of targets) {
    const checked = checkedTarget(target)
    if (!checked) return UNKNOWN_TARGET
    const output = await resolveOutput(checked, picturesFolder())
    if (!output.ok) return output
    paths.push(output.value.path)
  }
  return { ok: true, value: paths }
}

async function writeImage(target: unknown, bytes: unknown, writer: FileWriter): Promise<Outcome<string>> {
  const checked = checkedTarget(target)
  if (!checked) return UNKNOWN_TARGET
  if (!(bytes instanceof Uint8Array) || bytes.byteLength === 0) return NO_IMAGE_BYTES
  const output = await resolveOutput(checked, picturesFolder())
  return output.ok ? writer.write(output.value, bytes) : output
}

function answerPage(page: Electron.WebContents, channel: string, answer: (...args: unknown[]) => unknown): void {
  ipcMain.handle(channel, (event, ...args: unknown[]) => {
    if (event.sender !== page) throw new Error(`Only Cawmera’s drawing page may use ${channel}.`)
    return answer(...args)
  })
}

export function registerFramingServices(page: Electron.WebContents, writer: FileWriter): void {
  answerPage(page, 'mcp:read-image', (path) => readImageFile(path))
  answerPage(page, 'mcp:read-style', (path) => readStyleFile(path))
  answerPage(page, 'mcp:resolve-outputs', (targets) => resolveOutputs(targets))
  answerPage(page, 'mcp:write-image', (target, bytes) => writeImage(target, bytes, writer))
  answerPage(page, 'mcp:main-display-scaling', () => screen.getPrimaryDisplay().scaleFactor)
}

const isFiniteNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)

function checkedCountdownRequest(request: unknown): CountdownRequest | null {
  if (typeof request !== 'object' || request === null) return null
  const { displayId, seconds, color } = request as Record<string, unknown>
  if (displayId !== null && typeof displayId !== 'string') return null
  if (!isFiniteNumber(seconds)) return null
  if (color !== undefined && typeof color !== 'string') return null
  return { displayId, seconds, color }
}

export function registerCaptureServices(page: Electron.WebContents, capture: CaptureServices): void {
  let listed: CaptureSource[] = []
  answerPage(page, 'mcp:list-sources', async () => {
    listed = await capture.listSources()
    return listed
  })
  answerPage(page, 'mcp:prepare-capture', (sourceId) => {
    const source = listed.find((candidate) => candidate.id === sourceId)
    if (source) capture.arm(source)
    return source !== undefined
  })
  answerPage(page, 'mcp:countdown-show', (request) => {
    const checked = checkedCountdownRequest(request)
    return checked ? capture.countdown.show(checked) : false
  })
  answerPage(page, 'mcp:countdown-hide', () => capture.countdown.hide())
  ipcMain.on('mcp:countdown-tick', (event, remaining: unknown) => {
    if (event.sender === page && isFiniteNumber(remaining)) capture.countdown.tick(remaining)
  })
}
