import type { Outcome } from '@shared/mcp'

export class ToolError extends Error {}

export function unwrap<T>(outcome: Outcome<T>): T {
  if (!outcome.ok) throw new ToolError(outcome.message)
  return outcome.value
}

const asSentence = (text: string) => (/[.!?]$/.test(text) ? text : `${text}.`)

const messageOf = (failure: unknown) => (failure instanceof Error ? failure.message : String(failure))

export function failureText(toolName: string, failure: unknown): string {
  if (failure instanceof ToolError) return failure.message
  return asSentence(`Cawmera couldn’t run ${toolName}: ${messageOf(failure)}`)
}
