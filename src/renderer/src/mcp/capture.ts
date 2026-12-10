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

const GRAB_TIMEOUT_MS = 5000
const OPEN_STREAM_TIMEOUT_MS = 30_000

const COUNTDOWN_NOT_ON_SCREEN = 'Cawmera couldn’t show its countdown on screen, so it didn’t capture.'
const CANCELLED_AT_THE_COMPUTER = 'The capture was cancelled at the computer. Don’t capture again unless the person asks.'

const reasonOf = (failure: unknown) => (failure instanceof Error ? failure.message : String(failure))

export async function listCaptureSourcesTool(host: McpHost): Promise<ToolResult> {
  return { content: [{ type: 'text', text: sourcesText(await host.listSources()) }] }
}

function framedOutputFor({ output }: Framing): OutputTarget {
  return output ? { kind: 'given', path: output.path, role: 'output' } : { kind: 'pictures', stem: randomShotName(), format: 'webp' }
}

async function within<T>(work: Promise<T>, milliseconds: number, timedOut: () => ToolError): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const tooLate = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(timedOut()), milliseconds)
  })
  try {
    return await Promise.race([work, tooLate])
  } finally {
    clearTimeout(timer)
  }
}

function listenForCancel(host: McpHost) {
  let pressed = false
  let notePressed = () => {}
  const whenPressed = new Promise<void>((resolve) => (notePressed = resolve))
  const stopListening = host.onCancel(() => {
    pressed = true
    notePressed()
  })
  return { isPressed: () => pressed, whenPressed, stopListening }
}

async function openStream(source: CaptureSource, cancelPressed: Promise<void>): Promise<MediaStream> {
  const opening = navigator.mediaDevices.getDisplayMedia(SOURCE_CAPTURE_CONSTRAINTS)
  const cancelledWhileOpening = cancelPressed.then((): never => {
    throw new ToolError(CANCELLED_AT_THE_COMPUTER)
  })
  const tooSlow = () => new ToolError(`Windows didn’t start capturing ${source.name} within ${OPEN_STREAM_TIMEOUT_MS / 1000} s. Try again in a moment.`)
  try {
    return await within(Promise.race([opening, cancelledWhileOpening]), OPEN_STREAM_TIMEOUT_MS, tooSlow)
  } catch (failure) {
    if (!(failure instanceof ToolError)) {
      throw new ToolError(`Couldn’t capture ${source.name}: ${reasonOf(failure)}. It may have closed; call list_capture_sources again.`)
    }
    void opening.then(stopStream, () => {})
    throw failure
  }
}

function grabWithinTimeout(stream: MediaStream, source: CaptureSource): Promise<ImageBitmap> {
  return within(
    grabFrame(stream),
    GRAB_TIMEOUT_MS,
    () => new ToolError(`Windows gave no picture of ${source.name}. It may be minimized; ask the person to restore it.`)
  )
}

export async function captureScreenshot(request: CaptureRequest, host: McpHost): Promise<ToolResult> {
  const cancel = listenForCancel(host)
  const stopIfCancelled = () => {
    if (cancel.isPressed()) throw new ToolError(CANCELLED_AT_THE_COMPUTER)
  }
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
    stopIfCancelled()
    if (!(await host.prepareCapture(source.id))) throw new ToolError(`${source.name} can’t be captured.`)
    stopIfCancelled()
    stream = await openStream(source, cancel.whenPressed)
    stopIfCancelled()

    countdownShown = true
    const onScreen = await host.showCountdown({ displayId: source.displayId, seconds: request.delay, color: style.glow })
    if (!onScreen) throw new ToolError(COUNTDOWN_NOT_ON_SCREEN)
    const finished = await countDown(request.delay, { onTick: host.tickCountdown, isCancelled: cancel.isPressed })
    await host.hideCountdown()
    countdownShown = false
    if (!finished || cancel.isPressed()) throw new ToolError(CANCELLED_AT_THE_COMPUTER)

    const picture = await grabWithinTimeout(stream, source)
    try {
      stopIfCancelled()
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
    cancel.stopListening()
    stopStream(stream)
    if (countdownShown) await host.hideCountdown()
  }
}
