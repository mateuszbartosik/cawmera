import { app, BrowserWindow, screen } from 'electron'
import { Socket } from 'node:net'
import { join } from 'node:path'

const WIDTH = 640
const HEIGHT = 400
const FILL = '#3A7BD5'
const TITLE_SWITCH = '--title='
const USAGE = 'usage: electron scripts/mcp-check-window.mjs --title=<title> --disable-features=CalculateNativeWinOcclusion'
const AFTER_TWO_FRAMES = 'new Promise((painted) => requestAnimationFrame(() => requestAnimationFrame(() => painted(true))))'

const fail = (failure) => {
  console.error(failure instanceof Error ? failure.message : failure)
  app.exit(1)
}

function quitWhenStdinCloses() {
  const input = new Socket({ fd: 0, readable: true, writable: false })
  const quit = () => app.exit(0)
  input.on('end', quit).on('close', quit).on('error', quit).resume()
}

const pageTitled = (title) =>
  `data:text/html;charset=utf-8,${encodeURIComponent(
    `<!doctype html><title>${title}</title><style>html, body { margin: 0; height: 100%; background: ${FILL}; }</style>`
  )}`

async function showWindow(title) {
  const { workArea } = screen.getPrimaryDisplay()
  const window = new BrowserWindow({
    x: Math.round(workArea.x + (workArea.width - WIDTH) / 2),
    y: Math.round(workArea.y + (workArea.height - HEIGHT) / 2),
    width: WIDTH,
    height: HEIGHT,
    title,
    frame: false,
    resizable: false,
    alwaysOnTop: true,
    show: false,
    backgroundColor: FILL
  })
  const painted = new Promise((resolve) => window.once('ready-to-show', resolve))
  await window.loadURL(pageTitled(title))
  await painted
  window.showInactive()
  await window.webContents.executeJavaScript(AFTER_TWO_FRAMES)
  return screen.getDisplayMatching(window.getBounds()).scaleFactor
}

const title = process.argv.find((arg) => arg.startsWith(TITLE_SWITCH))?.slice(TITLE_SWITCH.length)
try {
  if (!title) throw new Error(USAGE)
  app.setPath('userData', join(app.getPath('temp'), 'cawmera-mcp-check-window'))
  quitWhenStdinCloses()
  app
    .whenReady()
    .then(() => showWindow(title))
    .then((scaleFactor) => process.stdout.write(JSON.stringify({ ready: true, scaleFactor }) + '\n'))
    .catch(fail)
} catch (failure) {
  fail(failure)
}
