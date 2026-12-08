import type { ImageFormat } from './types'

export type ContentBlock = { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string }

export interface ToolResult {
  content: ContentBlock[]
  isError?: boolean
}

export interface ToolAnnotations {
  title: string
  readOnlyHint: boolean
  destructiveHint: boolean
  idempotentHint: boolean
  openWorldHint: boolean
}

export interface ToolDefinition {
  name: string
  title: string
  description: string
  inputSchema: { type: 'object'; properties: Record<string, unknown>; required?: string[]; additionalProperties: false }
  annotations: ToolAnnotations
}

export type Outcome<T> = { ok: true; value: T } | { ok: false; message: string }

export type OutputTarget =
  | { kind: 'given'; path: string; role: 'output' | 'original' }
  | { kind: 'beside-image'; image: string; format: ImageFormat }
  | { kind: 'pictures'; stem: string; format: ImageFormat }
