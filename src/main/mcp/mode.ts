import { app, nativeTheme, screen, session } from 'electron'
import { Socket } from 'node:net'
import { join } from 'node:path'
import { listCaptureSources } from '../capture-sources'
import { createCountdown } from '../countdown'
import { handleDisplayMediaRequests } from '../display-media'
import { createFileWriter, type FileWriter } from './files'
import { registerCaptureServices, registerFramingServices, type CaptureServices } from './host-services'
import { createLineReader } from './lines'
import { openMcpPage, type McpPageHost } from './page-host'
import { createMcpServer, type ToolHost } from './protocol'
import { isProcessAlive, mcpProfileRoot, sweepStaleProfiles } from './profile'

const STDIN_FD = 0

function keepStdoutForMessages(): void {
  console.log = console.error
  console.info = console.error
  console.debug = console.error
}

function keepErrorsOffScreen(): void {
  process.on('uncaughtException', (failure) => console.error(failure))
  process.on('unhandledRejection', (reason) => console.error(reason))
}

function captureServicesFor(page: McpPageHost): CaptureServices {
  return {
    listSources: () =>
      listCaptureSources({
        thumbnailSize: { width: 0, height: 0 },
        withIcons: false,
        excludeId: page.mediaSourceId,
        fallbackDisplay: screen.getPrimaryDisplay()
      }),
    arm: handleDisplayMediaRequests(session.defaultSession).armListed,
    countdown: createCountdown(() => page.webContents.send('mcp:cancel'))
  }
}

async function openPageWithServices(writer: FileWriter): Promise<McpPageHost> {
  nativeTheme.themeSource = 'dark'
  const page = await openMcpPage()
  registerFramingServices(page.webContents, writer)
  registerCaptureServices(page.webContents, captureServicesFor(page))
  return page
}

function toolsOnPage(page: Promise<McpPageHost>): ToolHost {
  return {
    listTools: async () => (await page).listTools(),
    callTool: async (name, args) => (await page).callTool(name, args),
    cancelRunningCall: () => void page.then((opened) => opened.cancelRunningCall(), () => {})
  }
}

function openClientPipe(): Socket | Error {
  try {
    return new Socket({ fd: STDIN_FD, readable: true, writable: false })
  } catch (failure) {
    return failure instanceof Error ? failure : new Error(String(failure))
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

  const writer = createFileWriter()
  const quitting = new AbortController()
  const leave = (code: number, ...why: unknown[]): void => {
    if (quitting.signal.aborted) return
    if (why.length > 0) console.error(...why)
    quitting.abort()
    const filesWritten = writer.finishWriting()
    setImmediate(() => void filesWritten.then(() => lastMessageFlushed).then(() => app.exit(code)))
  }

  const clientInput = openClientPipe()
  if (clientInput instanceof Error) {
    leave(1, 'Cawmera couldn’t open stdin as a pipe from its MCP client:', clientInput)
    return
  }

  const page = app.whenReady().then(() => openPageWithServices(writer))
  page.then(
    (opened) => opened.onGone((reason) => leave(1, `Cawmera’s drawing page stopped (${reason}).`)),
    (failure) => leave(1, 'Cawmera couldn’t open its drawing page:', failure)
  )

  const server = createMcpServer({ name: 'cawmera', title: 'Cawmera', version: app.getVersion() }, toolsOnPage(page), send, quitting.signal)
  const lines = createLineReader((line) => void server.receive(line))

  process.stdout.on('error', () => leave(0))
  clientInput.on('data', (chunk: Buffer) => lines.push(chunk))
  clientInput.on('end', () => {
    lines.end()
    leave(0)
  })
  clientInput.on('close', () => leave(0))
  clientInput.on('error', () => leave(0))
}
