import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { createMcpServer, type ToolHost } from '../src/main/mcp/protocol'
import type { ToolDefinition, ToolResult } from '../src/shared/mcp'

const info = { name: 'cawmera', title: 'Cawmera', version: '0.8.0' }

const FRAME_TOOL: ToolDefinition = {
  name: 'frame_image',
  title: 'Frame an image',
  description: 'Puts an image into a frame.',
  inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  annotations: { title: 'Frame an image', readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }
}

const DONE: ToolResult = { content: [{ type: 'text', text: 'done' }] }

function request(id: number | string, method: string, params?: unknown): string {
  return JSON.stringify({ jsonrpc: '2.0', id, method, ...(params === undefined ? {} : { params }) })
}

function notification(method: string, params?: unknown): string {
  return JSON.stringify({ jsonrpc: '2.0', method, ...(params === undefined ? {} : { params }) })
}

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

describe('MCP protocol', () => {
  let raw: string[]
  let host: { listTools: ToolHost['listTools']; callTool: Mock<ToolHost['callTool']>; cancelRunningCall: Mock<ToolHost['cancelRunningCall']> }
  let server: ReturnType<typeof createMcpServer>
  let quitting: AbortController

  beforeEach(() => {
    raw = []
    host = {
      listTools: vi.fn(async () => [FRAME_TOOL]),
      callTool: vi.fn(async () => DONE),
      cancelRunningCall: vi.fn()
    }
    const send = (message: string): void => {
      raw.push(message)
    }
    quitting = new AbortController()
    server = createMcpServer(info, host, send, quitting.signal)
  })

  const parsed = (): unknown[] => raw.map((message) => JSON.parse(message))

  it('answers initialize with the version the client asked for, when it knows it', async () => {
    await server.receive(request(1, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } }))
    expect(parsed()).toEqual([{ jsonrpc: '2.0', id: 1, result: { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: info } }])
  })

  it('answers a version it doesn’t know with the latest it supports', async () => {
    await server.receive(request(1, 'initialize', { protocolVersion: '2026-07-28', capabilities: {}, clientInfo: { name: 't', version: '1' } }))
    expect(parsed()).toEqual([{ jsonrpc: '2.0', id: 1, result: { protocolVersion: '2025-11-25', capabilities: { tools: {} }, serverInfo: info } }])
  })

  it('answers ping with an empty result', async () => {
    await server.receive(request('a', 'ping'))
    expect(parsed()).toEqual([{ jsonrpc: '2.0', id: 'a', result: {} }])
  })

  it('answers server/discover and other unknown methods with -32601', async () => {
    await server.receive(request(1, 'server/discover'))
    await server.receive(request(2, 'resources/list'))
    expect(parsed()).toEqual([
      { jsonrpc: '2.0', id: 1, error: { code: -32601, message: 'Method not found: server/discover' } },
      { jsonrpc: '2.0', id: 2, error: { code: -32601, message: 'Method not found: resources/list' } }
    ])
  })

  it('lists the host’s tools', async () => {
    await server.receive(request(1, 'tools/list'))
    expect(parsed()).toEqual([{ jsonrpc: '2.0', id: 1, result: { tools: [FRAME_TOOL] } }])
  })

  it('sends what a tool returns', async () => {
    await server.receive(request(1, 'tools/call', { name: 'frame_image', arguments: { image: 'C:\\a.png' } }))
    expect(host.callTool).toHaveBeenCalledWith('frame_image', { image: 'C:\\a.png' })
    expect(parsed()).toEqual([{ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: 'done' }] } }])
  })

  it('runs one call at a time, in the order they came', async () => {
    const first = deferred<ToolResult>()
    host.callTool.mockImplementationOnce(() => first.promise)
    const one = server.receive(request(1, 'tools/call', { name: 'frame_image' }))
    const two = server.receive(request(2, 'tools/call', { name: 'frame_image' }))
    await vi.waitFor(() => expect(host.callTool).toHaveBeenCalledTimes(1))
    await Promise.resolve()
    expect(host.callTool).toHaveBeenCalledTimes(1)
    first.resolve(DONE)
    await Promise.all([one, two])
    expect(host.callTool).toHaveBeenCalledTimes(2)
    expect((parsed() as { id: number }[]).map((message) => message.id)).toEqual([1, 2])
  })

  it('answers ping at once while a call runs', async () => {
    const running = deferred<ToolResult>()
    host.callTool.mockImplementationOnce(() => running.promise)
    const call = server.receive(request(1, 'tools/call', { name: 'frame_image' }))
    await vi.waitFor(() => expect(host.callTool).toHaveBeenCalledTimes(1))
    await server.receive(request(2, 'ping'))
    expect((parsed() as { id: number }[]).map((message) => message.id)).toEqual([2])
    running.resolve(DONE)
    await call
    expect((parsed() as { id: number }[]).map((message) => message.id)).toEqual([2, 1])
  })

  it('answers an unknown tool, a missing name or non-object arguments with -32602', async () => {
    await server.receive(request(1, 'tools/call', { name: 'nope' }))
    await server.receive(request(2, 'tools/call', {}))
    await server.receive(request(3, 'tools/call', { name: 'frame_image', arguments: [] }))
    await server.receive(request(4, 'tools/call', { name: 'frame_image', arguments: 'x' }))
    const answers = parsed() as { id: number; error: { code: number; message: string } }[]
    expect(answers.map((answer) => [answer.id, answer.error.code])).toEqual([[1, -32602], [2, -32602], [3, -32602], [4, -32602]])
    expect(answers[0].error.message).toContain('nope')
    expect(host.callTool).not.toHaveBeenCalled()
  })

  it('turns a failed call into a tool error the model can read', async () => {
    host.callTool.mockRejectedValueOnce(new Error('page gone'))
    await server.receive(request(1, 'tools/call', { name: 'frame_image' }))
    expect(parsed()).toEqual([
      { jsonrpc: '2.0', id: 1, result: { isError: true, content: [{ type: 'text', text: expect.stringContaining('page gone') }] } }
    ])
    expect(JSON.parse(raw[0]).result.content[0].text).toBe('Cawmera couldn’t run frame_image: page gone')
  })

  it('sends nothing for notifications or for responses from the client', async () => {
    await server.receive(notification('notifications/initialized'))
    await server.receive(notification('notifications/something-else'))
    await server.receive(JSON.stringify({ jsonrpc: '2.0', id: 5, result: {} }))
    expect(raw).toEqual([])
  })

  it('drops a waiting call that was cancelled, without an answer', async () => {
    const first = deferred<ToolResult>()
    host.callTool.mockImplementationOnce(() => first.promise)
    const one = server.receive(request(1, 'tools/call', { name: 'frame_image' }))
    const two = server.receive(request(2, 'tools/call', { name: 'frame_image' }))
    await vi.waitFor(() => expect(host.callTool).toHaveBeenCalledTimes(1))
    await server.receive(notification('notifications/cancelled', { requestId: 2 }))
    first.resolve(DONE)
    await Promise.all([one, two])
    expect((parsed() as { id: number }[]).map((message) => message.id)).toEqual([1])
    expect(host.callTool).toHaveBeenCalledTimes(1)
  })

  it('drops a call cancelled while its tool is being looked up, without running or answering it', async () => {
    const listing = deferred<ToolDefinition[]>()
    host.listTools = () => listing.promise
    const call = server.receive(request(1, 'tools/call', { name: 'frame_image' }))
    await server.receive(notification('notifications/cancelled', { requestId: 1 }))
    listing.resolve([FRAME_TOOL])
    await call
    expect(host.callTool).not.toHaveBeenCalled()
    expect(raw).toEqual([])
  })

  it('sends nothing for a call cancelled while looking up its tool fails', async () => {
    let failListing!: (failure: Error) => void
    host.listTools = () => new Promise((_, reject) => (failListing = reject))
    const call = server.receive(request(1, 'tools/call', { name: 'frame_image' }))
    await server.receive(notification('notifications/cancelled', { requestId: 1 }))
    failListing(new Error('page gone'))
    await call
    expect(raw).toEqual([])
  })

  it('asks the running call to stop when it’s cancelled, and never answers it', async () => {
    const running = deferred<ToolResult>()
    host.callTool.mockImplementationOnce(() => running.promise)
    const call = server.receive(request(1, 'tools/call', { name: 'frame_image' }))
    await vi.waitFor(() => expect(host.callTool).toHaveBeenCalledTimes(1))
    await server.receive(notification('notifications/cancelled', { requestId: 1 }))
    expect(host.cancelRunningCall).toHaveBeenCalledTimes(1)
    running.resolve(DONE)
    await call
    expect(raw).toEqual([])
    await server.receive(request(2, 'ping'))
    expect(parsed()).toEqual([{ jsonrpc: '2.0', id: 2, result: {} }])
  })

  it('answers the running call and the waiting ones with an error when it quits, and drops the late result', async () => {
    const running = deferred<ToolResult>()
    host.callTool.mockImplementationOnce(() => running.promise)
    const one = server.receive(request(1, 'tools/call', { name: 'frame_image' }))
    const two = server.receive(request(2, 'tools/call', { name: 'frame_image' }))
    await vi.waitFor(() => expect(host.callTool).toHaveBeenCalledTimes(1))
    quitting.abort()
    expect(parsed()).toEqual([
      { jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: 'Cawmera is quitting, so it stopped frame_image.' }], isError: true } },
      { jsonrpc: '2.0', id: 2, result: { content: [{ type: 'text', text: 'Cawmera is quitting, so it didn’t run frame_image.' }], isError: true } }
    ])
    running.resolve(DONE)
    await Promise.all([one, two])
    expect(raw).toHaveLength(2)
    expect(host.callTool).toHaveBeenCalledTimes(1)
  })

  it('answers a call that comes after it quits with an error, without running it', async () => {
    quitting.abort()
    await server.receive(request(1, 'tools/call', { name: 'frame_image' }))
    expect(parsed()).toEqual([
      { jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: 'Cawmera is quitting, so it didn’t run frame_image.' }], isError: true } }
    ])
    expect(host.callTool).not.toHaveBeenCalled()
  })

  it('still sends nothing for a running call the client cancelled, when it quits', async () => {
    const running = deferred<ToolResult>()
    host.callTool.mockImplementationOnce(() => running.promise)
    const call = server.receive(request(1, 'tools/call', { name: 'frame_image' }))
    await vi.waitFor(() => expect(host.callTool).toHaveBeenCalledTimes(1))
    await server.receive(notification('notifications/cancelled', { requestId: 1 }))
    quitting.abort()
    running.resolve(DONE)
    await call
    expect(raw).toEqual([])
  })

  it('answers a line that isn’t JSON with -32700, and one that isn’t a request with -32600, then keeps going', async () => {
    await server.receive('not json')
    await server.receive('[]')
    await server.receive(JSON.stringify({ jsonrpc: '2.0', id: null, method: 'ping' }))
    await server.receive(request('a', 'ping'))
    const answers = parsed() as { id: unknown; error?: { code: number } }[]
    expect(answers[0]).toMatchObject({ jsonrpc: '2.0', id: null, error: { code: -32700 } })
    expect(answers[1]).toMatchObject({ jsonrpc: '2.0', id: null, error: { code: -32600 } })
    expect(answers[2]).toMatchObject({ jsonrpc: '2.0', id: null, error: { code: -32600 } })
    expect(answers[3]).toEqual({ jsonrpc: '2.0', id: 'a', result: {} })
  })

  it('keeps every message on one line', async () => {
    host.callTool.mockResolvedValueOnce({ content: [{ type: 'text', text: 'a\nb' }] })
    await server.receive(request(1, 'tools/call', { name: 'frame_image' }))
    expect(raw).toHaveLength(1)
    expect(raw.some((message) => message.includes('\n'))).toBe(false)
  })
})
