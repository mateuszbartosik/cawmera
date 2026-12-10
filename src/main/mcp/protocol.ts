import type { ToolDefinition, ToolResult } from '../../shared/mcp'

export const SUPPORTED_PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'] as const

export interface ServerInfo {
  name: string
  title: string
  version: string
}

export interface ToolHost {
  listTools(): Promise<ToolDefinition[]>
  callTool(name: string, args: Record<string, unknown>): Promise<ToolResult>
  cancelRunningCall(): void
}

type RequestId = string | number

const PARSE_ERROR = -32700
const INVALID_REQUEST = -32600
const METHOD_NOT_FOUND = -32601
const INVALID_PARAMS = -32602
const INTERNAL_ERROR = -32603

interface QueuedCall {
  id: RequestId
  name: string
  args: Record<string, unknown>
  finish: () => void
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isRequestId(value: unknown): value is RequestId {
  return typeof value === 'string' || Number.isInteger(value)
}

function messageOf(failure: unknown): string {
  return failure instanceof Error ? failure.message : String(failure)
}

export function createMcpServer(
  info: ServerInfo,
  tools: ToolHost,
  send: (message: string) => void,
  quitting: AbortSignal
): { receive(line: string): Promise<void> } {
  const arriving = new Set<{ id: RequestId; cancelled: boolean }>()
  const waiting: QueuedCall[] = []
  let running: { id: RequestId; name: string; cancelled: boolean } | null = null
  let listedTools: Promise<ToolDefinition[]> | null = null

  const reply = (id: RequestId | null, body: { result: unknown } | { error: { code: number; message: string } }): void => {
    send(JSON.stringify({ jsonrpc: '2.0', id, ...body }))
  }
  const succeed = (id: RequestId, result: unknown): void => reply(id, { result })
  const fail = (id: RequestId | null, code: number, message: string): void => reply(id, { error: { code, message } })
  const failCall = (id: RequestId, text: string): void => succeed(id, { content: [{ type: 'text', text }], isError: true })

  const listOnce = (): Promise<ToolDefinition[]> => {
    if (!listedTools) {
      listedTools = tools.listTools().catch((failure) => {
        listedTools = null
        throw failure
      })
    }
    return listedTools
  }

  const runNext = async (): Promise<void> => {
    if (running) return
    const call = waiting.shift()
    if (!call) return
    const current = { id: call.id, name: call.name, cancelled: false }
    running = current
    try {
      const result = await tools.callTool(call.name, call.args)
      if (!current.cancelled) succeed(call.id, result)
    } catch (failure) {
      if (!current.cancelled) failCall(call.id, `Cawmera couldn’t run ${call.name}: ${messageOf(failure)}`)
    }
    running = null
    call.finish()
    void runNext()
  }

  const handleCall = async (id: RequestId, params: unknown): Promise<void> => {
    const name = isPlainObject(params) ? params.name : undefined
    if (typeof name !== 'string' || name.length === 0) return fail(id, INVALID_PARAMS, 'tools/call needs a tool name.')
    const args = (params as Record<string, unknown>).arguments
    if (args !== undefined && !isPlainObject(args)) return fail(id, INVALID_PARAMS, `The arguments for ${name} must be an object.`)

    const arrival = { id, cancelled: false }
    arriving.add(arrival)
    let listed: ToolDefinition[]
    try {
      listed = await listOnce()
    } catch (failure) {
      if (!arrival.cancelled) fail(id, INTERNAL_ERROR, messageOf(failure))
      return
    } finally {
      arriving.delete(arrival)
    }
    if (arrival.cancelled) return
    if (!listed.some((tool) => tool.name === name)) return fail(id, INVALID_PARAMS, `There’s no tool named ${name}.`)
    if (quitting.aborted) return failCall(id, `Cawmera is quitting, so it didn’t run ${name}.`)

    await new Promise<void>((finish) => {
      waiting.push({ id, name, args: args ?? {}, finish })
      void runNext()
    })
  }

  const handleCancelled = (params: unknown): void => {
    const requestId = isPlainObject(params) ? params.requestId : undefined
    for (const call of arriving) if (call.id === requestId) call.cancelled = true
    const queuedAt = waiting.findIndex((call) => call.id === requestId)
    if (queuedAt !== -1) {
      const [dropped] = waiting.splice(queuedAt, 1)
      dropped.finish()
    } else if (running && running.id === requestId && !running.cancelled) {
      running.cancelled = true
      tools.cancelRunningCall()
    }
  }

  quitting.addEventListener('abort', () => {
    if (running && !running.cancelled) {
      running.cancelled = true
      failCall(running.id, `Cawmera is quitting, so it stopped ${running.name}.`)
    }
    for (const call of waiting.splice(0)) {
      failCall(call.id, `Cawmera is quitting, so it didn’t run ${call.name}.`)
      call.finish()
    }
  })

  const handleRequest = async (id: RequestId, method: string, params: unknown): Promise<void> => {
    switch (method) {
      case 'initialize': {
        const asked = isPlainObject(params) ? params.protocolVersion : undefined
        const known = SUPPORTED_PROTOCOL_VERSIONS.find((version) => version === asked)
        return succeed(id, { protocolVersion: known ?? SUPPORTED_PROTOCOL_VERSIONS[0], capabilities: { tools: {} }, serverInfo: info })
      }
      case 'ping':
        return succeed(id, {})
      case 'tools/list':
        try {
          return succeed(id, { tools: await listOnce() })
        } catch (failure) {
          return fail(id, INTERNAL_ERROR, messageOf(failure))
        }
      case 'tools/call':
        return handleCall(id, params)
      default:
        return fail(id, METHOD_NOT_FOUND, `Method not found: ${method}`)
    }
  }

  return {
    async receive(line) {
      let message: unknown
      try {
        message = JSON.parse(line)
      } catch {
        return fail(null, PARSE_ERROR, 'The message isn’t JSON.')
      }
      if (!isPlainObject(message)) return fail(null, INVALID_REQUEST, 'The message isn’t a JSON-RPC request.')

      const hasId = message.id !== undefined
      const id = isRequestId(message.id) ? message.id : null
      if (message.jsonrpc !== '2.0' || (hasId && id === null)) return fail(id, INVALID_REQUEST, 'The message isn’t a JSON-RPC 2.0 request.')
      if (message.method === undefined) return
      if (typeof message.method !== 'string') return fail(id, INVALID_REQUEST, 'The method must be a string.')

      if (!hasId) {
        if (message.method === 'notifications/cancelled') handleCancelled(message.params)
        return
      }
      await handleRequest(id as RequestId, message.method, message.params)
    }
  }
}
