import { app } from 'electron'
import { createReadStream } from 'node:fs'
import { join } from 'node:path'
import { createLineReader } from './lines'
import { createMcpServer, type ToolHost } from './protocol'
import { isProcessAlive, mcpProfileRoot, sweepStaleProfiles } from './profile'

const STDIN_FD = 0

const toolsNotBuiltYet: ToolHost = {
  listTools: () => Promise.resolve([]),
  callTool: () => Promise.resolve({ content: [{ type: 'text', text: 'Not built yet.' }], isError: true }),
  cancelRunningCall: () => {}
}

function keepStdoutForMessages(): void {
  console.log = console.error
  console.info = console.error
  console.debug = console.error
}

export function startMcpMode(): void {
  const profileRoot = mcpProfileRoot(app.getPath('temp'))
  app.setPath('userData', join(profileRoot, String(process.pid)))
  void sweepStaleProfiles(profileRoot, isProcessAlive)
  keepStdoutForMessages()

  const leave = (): void => app.exit(0)
  const server = createMcpServer(
    { name: 'cawmera', title: 'Cawmera', version: app.getVersion() },
    toolsNotBuiltYet,
    (message) => void process.stdout.write(message + '\n')
  )
  const lines = createLineReader((line) => void server.receive(line))

  process.stdout.on('error', leave)
  const clientInput = createReadStream('', { fd: STDIN_FD, autoClose: false })
  clientInput.on('data', (chunk) => lines.push(chunk as Buffer))
  clientInput.on('end', () => {
    lines.end()
    leave()
  })
  clientInput.on('close', leave)
  clientInput.on('error', leave)
}
