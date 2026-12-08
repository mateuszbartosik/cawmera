import type { Outcome } from '@shared/mcp'

export class ToolError extends Error {}

export function unwrap<T>(outcome: Outcome<T>): T {
  if (!outcome.ok) throw new ToolError(outcome.message)
  return outcome.value
}
