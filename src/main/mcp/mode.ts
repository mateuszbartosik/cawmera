import { app } from 'electron'
import { createReadStream } from 'node:fs'
import { join } from 'node:path'
import { registerFramingServices } from './host-services'
import { createLineReader } from './lines'
import { openMcpPage, type McpPageHost } from './page-host'
import { createMcpServer, type ToolHost } from './protocol'
import { isProcessAlive, mcpProfileRoot, sweepStaleProfiles } from './profile'

const STDIN_FD = 0

const exitWithoutWaitingForStdin = (): void => void process.kill(process.pid, 'SIGKILL')

function keepStdoutForMessages(): void {
  console.log = console.error
  console.info = console.error
  console.debug = console.error
}

function keepErrorsOffScreen(): void {
  process.on('uncaughtException', (failure) => console.error(failure))
  process.on('unhandledRejection', (reason) => console.error(reason))
}

async function openPageWithServices(): Promise<McpPageHost> {
  const page = await openMcpPage()
  registerFramingServices(page.webContents)
  return page
}

function toolsOnPage(page: Promise<McpPageHost>): ToolHost {
  return {
    listTools: async () => (await page).listTools(),
    callTool: async (name, args) => (await page).callTool(name, args),
    cancelRunningCall: () => void page.then((opened) => opened.cancelRunningCall(), () => {})
  }
}

export function startMcpMode(): void {
  keepErrorsOffScreen()
  const profileRoot = mcpProfileRoot(app.getPath('temp'))
  app.setPath('userData', join(profileRoot, String(process.pid)))
  void sweepStaleProfiles(profileRoot, isProcessAlive)
  keepStdoutForMessages()

  let lastMessageFlushed = Promise.resolve()
  const send = (message: string): void => {
    lastMessageFlushed = new Promise((flushed) => process.stdout.write(message + '\n', () => flushed()))
  }

  let leaving = false
  const leave = (): void => {
    if (leaving) return
    leaving = true
    app.exit(0)
  }
  const leaveAfterAnswering = (...why: unknown[]): void => {
    if (leaving) return
    leaving = true
    console.error(...why)
    setImmediate(() => void lastMessageFlushed.then(exitWithoutWaitingForStdin))
  }

  const page = app.whenReady().then(openPageWithServices)
  page.then(
    (opened) => opened.onGone((reason) => leaveAfterAnswering(`Cawmera’s drawing page stopped (${reason}).`)),
    (failure) => leaveAfterAnswering('Cawmera couldn’t open its drawing page:', failure)
  )

  const server = createMcpServer({ name: 'cawmera', title: 'Cawmera', version: app.getVersion() }, toolsOnPage(page), send)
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
