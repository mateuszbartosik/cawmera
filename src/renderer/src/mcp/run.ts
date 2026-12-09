import type { McpHost, ToolResult } from '@shared/mcp'
import { checkCapture, checkFrameImage } from './arguments'
import { captureScreenshot, listCaptureSourcesTool } from './capture'
import { frameImage } from './frame'
import { ToolError, unwrap } from './tool-error'

const toolError = (text: string): ToolResult => ({ content: [{ type: 'text', text }], isError: true })

const asSentence = (text: string) => (/[.!?]$/.test(text) ? text : `${text}.`)

const messageOf = (failure: unknown) => (failure instanceof Error ? failure.message : String(failure))

function dispatch(name: string, args: Record<string, unknown>, host: McpHost): Promise<ToolResult> {
  switch (name) {
    case 'list_capture_sources':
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
  try {
    return await dispatch(name, args, host)
  } catch (failure) {
    if (failure instanceof ToolError) return toolError(failure.message)
    return toolError(asSentence(`Cawmera couldn’t run ${name}: ${messageOf(failure)}`))
  }
}
