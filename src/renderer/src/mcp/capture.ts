import type { McpHost, OutputTarget, ToolResult } from '@shared/mcp'
import type { CaptureSource } from '@shared/types'
import { countDown } from '../app/countdown'
import { snapDensity } from '../app/doc'
import { randomShotName } from '../app/shot-names'
import { grabFrame, SOURCE_CAPTURE_CONSTRAINTS, stopStream } from '../platform/bridge'
import type { CaptureRequest, Framing } from './arguments'
import { checkPixels, frameAndWrite, framedResult, loadStyle, pngBytes } from './frame'
import { findSource, sourcesText } from './sources'
import { failureText, ToolError, unwrap } from './tool-error'

export const GRAB_TIMEOUT_MS = 5000

const COUNTDOWN_NOT_ON_SCREEN = 'Cawmera couldn’t show its countdown on screen, so it didn’t capture.'
const CANCELLED_AT_THE_COMPUTER = 'The capture was cancelled at the computer. Don’t capture again unless the person asks.'

const reasonOf = (failure: unknown) => (failure instanceof Error ? failure.message : String(failure))

export async function listCaptureSourcesTool(host: McpHost): Promise<ToolResult> {
  return { content: [{ type: 'text', text: sourcesText(await host.listSources()) }] }
}

function framedOutputFor({ output }: Framing): OutputTarget {
  return output ? { kind: 'given', path: output.path, role: 'output' } : { kind: 'pictures', stem: randomShotName(), format: 'webp' }
}

async function openStream(source: CaptureSource): Promise<MediaStream> {
  try {
    return await navigator.mediaDevices.getDisplayMedia(SOURCE_CAPTURE_CONSTRAINTS)
  } catch (failure) {
    throw new ToolError(`Couldn’t capture ${source.name}: ${reasonOf(failure)}. It may have closed; call list_capture_sources again.`)
  }
}

async function grabWithinTimeout(stream: MediaStream, source: CaptureSource): Promise<ImageBitmap> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const noPicture = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new ToolError(`Windows gave no picture of ${source.name}. It may be minimized; ask the person to restore it.`)),
      GRAB_TIMEOUT_MS
    )
  })
  try {
    return await Promise.race([grabFrame(stream), noPicture])
  } finally {
    clearTimeout(timer)
  }
}

export async function captureScreenshot(request: CaptureRequest, host: McpHost): Promise<ToolResult> {
  let cancelled = false
  const stopListening = host.onCancel(() => {
    cancelled = true
  })
  let stream: MediaStream | null = null
  let countdownShown = false
  try {
    const style = await loadStyle(request.framing.style, host)
    const framedOutput = framedOutputFor(request.framing)
    const originalOutput: OutputTarget | null = request.original ? { kind: 'given', path: request.original, role: 'original' } : null
    const [framedPath, resolvedOriginalPath] = unwrap(await host.resolveOutputs(originalOutput ? [framedOutput, originalOutput] : [framedOutput]))
    if (resolvedOriginalPath !== undefined && resolvedOriginalPath.toLowerCase() === framedPath.toLowerCase()) {
      throw new ToolError(`output and original are the same file, ${framedPath}. Give the original a path of its own.`)
    }

    const source = unwrap(findSource(await host.listSources(), request.source))
    if (!(await host.prepareCapture(source.id))) throw new ToolError(`${source.name} can’t be captured.`)
    stream = await openStream(source)

    countdownShown = true
    const onScreen = await host.showCountdown({ displayId: source.displayId, seconds: request.delay, color: style.glow })
    if (!onScreen) throw new ToolError(COUNTDOWN_NOT_ON_SCREEN)
    const finished = await countDown(request.delay, { onTick: host.tickCountdown, isCancelled: () => cancelled })
    await host.hideCountdown()
    countdownShown = false
    if (!finished || cancelled) throw new ToolError(CANCELLED_AT_THE_COMPUTER)

    const picture = await grabWithinTimeout(stream, source)
    try {
      if (cancelled) throw new ToolError(CANCELLED_AT_THE_COMPUTER)
      checkPixels(picture, source.name)
      const originalPath = originalOutput ? unwrap(await host.writeImage(originalOutput, await pngBytes(picture))) : undefined
      try {
        const framed = await frameAndWrite(picture, request.framing, snapDensity(source.scaleFactor), style, framedOutput, host)
        return framedResult(framed, originalPath)
      } catch (failure) {
        if (originalPath === undefined) throw failure
        throw new ToolError(`${failureText('capture_screenshot', failure)} The original was written to ${originalPath}.`)
      }
    } finally {
      picture.close()
    }
  } finally {
    stopListening()
    stopStream(stream)
    if (countdownShown) await host.hideCountdown()
  }
}
