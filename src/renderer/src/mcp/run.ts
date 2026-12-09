import type { McpHost, ToolResult } from '@shared/mcp'
import { checkCapture, checkFrameImage, checkListSources } from './arguments'
import { captureScreenshot, listCaptureSourcesTool } from './capture'
import { frameImage } from './frame'
import { failureText, ToolError, unwrap } from './tool-error'

const toolError = (text: string): ToolResult => ({ content: [{ type: 'text', text }], isError: true })

function writingUntilCancelled(host: McpHost, isCancelled: () => boolean): McpHost {
  return {
    ...host,
    writeImage: async (target, bytes) => {
      if (!isCancelled()) return host.writeImage(target, bytes)
      const unwritten = target.kind === 'given' ? target.path : 'the image'
      return { ok: false, message: `The call was cancelled, so Cawmera didn’t write ${unwritten}.` }
    }
  }
}

function dispatch(name: string, args: Record<string, unknown>, host: McpHost): Promise<ToolResult> {
  switch (name) {
    case 'list_capture_sources':
      unwrap(checkListSources(args))
      return listCaptureSourcesTool(host)
    case 'capture_screenshot':
      return captureScreenshot(unwrap(checkCapture(args)), host)
    case 'frame_image':
      return frameImage(unwrap(checkFrameImage(args)), host)
    default:
      throw new ToolError(`There’s no tool named ${name}.`)
  }
}

export async function runTool(name: string, args: Record<string, unknown>, host: McpHost): Promise<ToolResult> {
  let cancelled = false
  const stopListening = host.onCancel(() => {
    cancelled = true
  })
  try {
    return await dispatch(name, args, writingUntilCancelled(host, () => cancelled))
  } catch (failure) {
    return toolError(failureText(name, failure))
  } finally {
    stopListening()
  }
}
