import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { crc32, deflateSync, inflateSync } from 'node:zlib'
import electron from 'electron'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const STAGES = ['stdio', 'frame', 'capture', 'all']
const USAGE = 'usage: node scripts/mcp-check.mjs --stage stdio|frame|capture|all [--packaged]'

const args = process.argv.slice(2)
const stageAt = args.indexOf('--stage')
const stage = stageAt >= 0 ? args[stageAt + 1] : undefined
if (!STAGES.includes(stage)) {
  console.error(USAGE)
  process.exit(1)
}
const packaged = args.includes('--packaged')
const stagesToRun = stage === 'all' ? STAGES.filter((name) => name !== 'all') : [stage]

let failures = 0
function report(passed, name, detail) {
  if (!passed) failures++
  console.log(`${passed ? 'ok' : 'not ok'} - ${name}${!passed && detail ? ` (${detail})` : ''}`)
}

function withTimeout(promise, milliseconds, what) {
  let timer
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${what} didn’t happen within ${milliseconds / 1000} s`)), milliseconds)
  })
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer))
}

function startServer(scratch, { windowsHide = false } = {}) {
  const env = { ...process.env, TEMP: scratch, TMP: scratch }
  delete env.ELECTRON_RUN_AS_NODE
  delete env.ELECTRON_RENDERER_URL
  const command = packaged ? join(root, 'release', 'win-unpacked', 'Cawmera.exe') : electron
  const commandArgs = packaged ? ['--mcp'] : [root, '--mcp']
  const child = spawn(command, commandArgs, { stdio: ['pipe', 'pipe', 'pipe'], shell: false, windowsHide, env })

  const stdoutLines = []
  const waiters = new Map()
  let stderr = ''
  let pending = ''
  child.stderr.on('data', (chunk) => (stderr += chunk))
  child.stdout.on('data', (chunk) => {
    pending += chunk
    let newline = pending.indexOf('\n')
    while (newline !== -1) {
      const line = pending.slice(0, newline).replace(/\r$/, '')
      pending = pending.slice(newline + 1)
      stdoutLines.push(line)
      try {
        const message = JSON.parse(line)
        waiters.get(message.id)?.(message)
      } catch {}
      newline = pending.indexOf('\n')
    }
  })
  const exited = new Promise((resolve) => child.once('close', (code) => resolve(code)))
  let nextId = 1
  const start = (method, params) => {
    const id = nextId++
    const answer = new Promise((resolve) => waiters.set(id, resolve))
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n')
    return { id, answer }
  }

  return {
    stdoutLines,
    unfinishedLine: () => pending,
    exited,
    stderr: () => stderr,
    send: (message) => child.stdin.write(JSON.stringify(message) + '\n'),
    start,
    request: (method, params, milliseconds = 15000) => withTimeout(start(method, params).answer, milliseconds, method),
    closeStdin: () => child.stdin.end(),
    kill: () => child.kill()
  }
}

function blankLinesAtStart(lines) {
  let count = 0
  while (count < lines.length && lines[count].trim() === '') count++
  return count
}

function isJsonRpc(line) {
  try {
    return JSON.parse(line).jsonrpc === '2.0'
  } catch {
    return false
  }
}

function reportStdoutIsMcpOnly(servers) {
  const startupBlankLines = servers.map((server) => blankLinesAtStart(server.stdoutLines))
  const linesAfterStartup = servers.flatMap((server, at) => server.stdoutLines.slice(startupBlankLines[at]))
  const unfinishedLines = servers.map((server) => server.unfinishedLine()).filter((line) => line !== '')
  const strayLines = linesAfterStartup.filter((line) => !isJsonRpc(line))
  const nothingSaid = linesAfterStartup.length === 0 && unfinishedLines.length === 0
  report(
    linesAfterStartup.length > 0 && strayLines.length === 0 && unfinishedLines.length === 0,
    'every line on stdout after Electron’s startup, until the server exits, is a whole JSON-RPC 2.0 message',
    nothingSaid ? 'no messages on stdout' : JSON.stringify({ strayLines, unfinishedLines })
  )
  const blankLines = startupBlankLines.reduce((sum, count) => sum + count, 0)
  if (blankLines > 0) console.log(`# note: ${blankLines} blank line(s) on stdout from Electron’s startup, before the first message`)
}

async function stdioStage(scratch) {
  const recordings = join(scratch, 'Cawmera', 'recordings')
  await mkdir(recordings, { recursive: true })
  await writeFile(join(recordings, 'keep.txt'), 'a take that must survive')

  const first = startServer(scratch)
  const servers = [first]
  try {
    try {
      const unknown = await first.request('server/discover', {})
      report(unknown.error?.code === -32601, 'server/discover before initialize gets -32601', JSON.stringify(unknown))
    } catch (failure) {
      report(false, 'server/discover before initialize gets -32601', `${failure.message}; stderr: ${first.stderr()}`)
      return
    }

    const initialized = await first.request('initialize', {
      protocolVersion: '2025-11-25',
      capabilities: {},
      clientInfo: { name: 'cawmera-check', version: '0' }
    })
    report(
      initialized.result?.protocolVersion === '2025-11-25' && initialized.result?.serverInfo?.name === 'cawmera',
      'initialize answers 2025-11-25 as cawmera',
      JSON.stringify(initialized)
    )
    first.send({ jsonrpc: '2.0', method: 'notifications/initialized' })
    const pong = await first.request('ping', {})
    report(JSON.stringify(pong.result) === '{}', 'ping returns {}', JSON.stringify(pong))

    const listed = await first.request('tools/list', {})
    report(Array.isArray(listed.result?.tools), 'tools/list returns an array of tools', JSON.stringify(listed))

    const second = startServer(scratch)
    servers.push(second)
    const secondInitialized = await second.request('initialize', {
      protocolVersion: '2025-11-25',
      capabilities: {},
      clientInfo: { name: 'cawmera-check', version: '0' }
    })
    const secondPong = await second.request('ping', {})
    report(
      secondInitialized.result?.serverInfo?.name === 'cawmera' && JSON.stringify(secondPong.result) === '{}',
      'a second server answers initialize and ping while the first runs',
      JSON.stringify([secondInitialized, secondPong])
    )

    const profileFolders = (await readdir(join(scratch, 'Cawmera', 'mcp')).catch(() => [])).length

    for (const server of servers) server.closeStdin()
    const codes = await withTimeout(Promise.all(servers.map((server) => server.exited)), 10000, 'exit after stdin closed').catch(() => null)
    report(codes !== null && codes.every((code) => code === 0), 'closing stdin ends each server with exit code 0', JSON.stringify(codes))
    reportStdoutIsMcpOnly(servers)

    report(
      existsSync(join(recordings, 'keep.txt')) && profileFolders <= 2,
      'the recordings folder is untouched and there are at most 2 profile folders',
      `profile folders: ${profileFolders}`
    )
  } catch (failure) {
    report(false, 'stdio stage ran to the end', `${failure.message}; stderr: ${servers.map((server) => server.stderr()).join('\n')}`)
  } finally {
    for (const server of servers) server.kill()
  }
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const FIXTURE_STRIPES = [
  [58, 123, 213],
  [242, 169, 59]
]
const TOOL_NAMES = ['list_capture_sources', 'capture_screenshot', 'frame_image']
const UNREADABLE_PNG = 'missing, or a PNG this check can’t read (it reads 8-bit RGB or RGBA without interlacing)'
const PREVIEW_MAX_WIDTH = 800

function pngChunk(type, data) {
  const typeAndData = Buffer.concat([Buffer.from(type, 'latin1'), data])
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(typeAndData))
  return Buffer.concat([length, typeAndData, crc])
}

function rgbPngHeader(width, height) {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header.set([8, 2, 0, 0, 0], 8)
  return pngChunk('IHDR', header)
}

function stripedPng(width, height, stripes) {
  const rowLength = 1 + width * 3
  const rows = Buffer.alloc(rowLength * height)
  for (let y = 0; y < height; y++) {
    const colour = stripes[Math.floor((y * stripes.length) / height)]
    for (let x = 0; x < width; x++) rows.set(colour, y * rowLength + 1 + x * 3)
  }
  return Buffer.concat([PNG_SIGNATURE, rgbPngHeader(width, height), pngChunk('IDAT', deflateSync(rows)), pngChunk('IEND', Buffer.alloc(0))])
}

function pngWithOneRow(width, height) {
  const firstRow = deflateSync(Buffer.alloc(1 + width * 3))
  return Buffer.concat([PNG_SIGNATURE, rgbPngHeader(width, height), pngChunk('IDAT', firstRow), pngChunk('IEND', Buffer.alloc(0))])
}

const isWebp = (bytes) => bytes.length >= 12 && bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP'

function pngSize(bytes) {
  if (bytes.length < 24 || !bytes.subarray(0, 8).equals(PNG_SIGNATURE) || bytes.toString('latin1', 12, 16) !== 'IHDR') return null
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) }
}

function jpegSize(bytes) {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return null
  let at = 2
  while (at + 9 <= bytes.length && bytes[at] === 0xff) {
    const marker = bytes[at + 1]
    if (marker === 0xc0 || marker === 0xc2) return { width: bytes.readUInt16BE(at + 7), height: bytes.readUInt16BE(at + 5) }
    at += 2 + bytes.readUInt16BE(at + 2)
  }
  return null
}

const textOf = (answer) => answer.result?.content?.find((block) => block.type === 'text')?.text ?? JSON.stringify(answer.error ?? answer)
const succeeded = (answer) => answer.result !== undefined && answer.result.isError !== true
const refused = (answer, pattern) => answer.result?.isError === true && pattern.test(textOf(answer))

async function frameStage(scratch) {
  const fixture = join(scratch, 'fixture.png')
  await writeFile(fixture, stripedPng(1200, 800, FIXTURE_STRIPES))

  const server = startServer(scratch)
  const frame = (args) => server.request('tools/call', { name: 'frame_image', arguments: args }, 30000)
  try {
    await server.request('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'cawmera-check', version: '0' } })
    server.send({ jsonrpc: '2.0', method: 'notifications/initialized' })

    const listed = await server.request('tools/list', {})
    const names = listed.result?.tools?.map((tool) => tool.name)
    report(JSON.stringify(names) === JSON.stringify(TOOL_NAMES), `tools/list names exactly ${TOOL_NAMES.join(', ')}`, JSON.stringify(names ?? listed))

    const framedPath = join(scratch, 'fixture-framed.webp')
    const first = await frame({ image: fixture })
    const framed = await readFile(framedPath).catch(() => null)
    report(succeeded(first) && framed !== null && isWebp(framed), 'frame_image { image } writes fixture-framed.webp, a WebP file', textOf(first))
    report(textOf(first).includes(framedPath), 'its text names that path', textOf(first))
    const preview = first.result?.content?.[1]
    const previewSize = preview?.type === 'image' ? jpegSize(Buffer.from(preview.data, 'base64')) : null
    report(
      preview?.mimeType === 'image/jpeg' && previewSize !== null && previewSize.width <= PREVIEW_MAX_WIDTH,
      `its second block is a JPEG no wider than ${PREVIEW_MAX_WIDTH} px`,
      JSON.stringify(previewSize ?? preview?.mimeType ?? null)
    )

    const second = await frame({ image: fixture })
    const secondPath = join(scratch, 'fixture-framed-2.webp')
    report(succeeded(second) && existsSync(secondPath) && textOf(second).includes(secondPath), 'the same call again writes fixture-framed-2.webp', textOf(second))

    const og = join(scratch, 'og.png')
    const ogAnswer = await frame({ image: fixture, output: og, size: 'Article (OG)' })
    const ogBytes = await readFile(og).catch(() => null)
    const ogSize = ogBytes && pngSize(ogBytes)
    report(
      succeeded(ogAnswer) && ogSize?.width === 1200 && ogSize?.height === 630,
      'output og.png with size Article (OG) writes a PNG whose IHDR says 1200 × 630',
      JSON.stringify(ogSize ?? textOf(ogAnswer))
    )

    const ogPixels = ogBytes && pngPixels(ogBytes)
    const striped = ogPixels ? shareOfStripes(ogPixels) : 0
    const corner = ogPixels?.pixelAt(2, 2)
    const cornerIsPlate = Array.isArray(corner) && corner[3] === 255 && !FIXTURE_STRIPES.some((stripe) => isNear(corner, stripe))
    report(
      striped >= STRIPED_SHARE.least && striped <= STRIPED_SHARE.most && cornerIsPlate,
      `og.png shows the fixture on an opaque plate: its stripes cover ${STRIPED_SHARE.least * 100}–${STRIPED_SHARE.most * 100}% of it, and its corner is the plate`,
      ogPixels ? JSON.stringify({ striped: striped.toFixed(2), corner }) : UNREADABLE_PNG
    )

    const again = await frame({ image: fixture, output: og, size: 'Article (OG)' })
    const ogAfter = await readFile(og).catch(() => null)
    report(
      refused(again, /already exists/) && ogBytes !== null && ogAfter !== null && ogAfter.equals(ogBytes),
      'the same output again is an error saying it already exists, and og.png is unchanged',
      textOf(again)
    )

    const relative = await frame({ image: fixture, output: 'og-relative.png' })
    const missing = await frame({ image: join(scratch, 'missing.png') })
    report(
      refused(relative, /absolute/) && refused(missing, /no image at/),
      'a relative output is refused as not absolute, and a missing image as no image at its path',
      JSON.stringify([textOf(relative), textOf(missing)])
    )

    const style = join(scratch, 'red-glow.json')
    await writeFile(style, JSON.stringify({ glow: '#FF0000' }))
    const styledPath = join(scratch, 'styled.webp')
    const styled = await frame({ image: fixture, style, output: styledPath })
    report(succeeded(styled) && existsSync(styledPath), 'a style file {"glow":"#FF0000"} frames without error', textOf(styled))

    const huge = join(scratch, 'huge.png')
    const hugeBytes = pngWithOneRow(100_000, 100_000)
    await writeFile(huge, hugeBytes)
    const hugeAnswer = await frame({ image: huge })
    const pongAfterHuge = await server.request('ping', {}, 5000).catch(() => null)
    report(
      refused(hugeAnswer, /100000 × 100000 pixels, over Cawmera’s limit of 60 megapixels/) && JSON.stringify(pongAfterHuge?.result) === '{}',
      `a ${hugeBytes.length}-byte PNG whose header says 100000 × 100000 is refused as over 60 megapixels, and ping still answers`,
      JSON.stringify([textOf(hugeAnswer), pongAfterHuge])
    )

    server.closeStdin()
    try {
      await withTimeout(server.exited, 10000, 'exit after stdin closed')
    } finally {
      reportStdoutIsMcpOnly([server])
    }
  } catch (failure) {
    report(false, 'frame stage ran to the end', `${failure.message}; stderr: ${server.stderr()}`)
  } finally {
    server.kill()
  }
}

const TEST_WINDOW = { width: 640, height: 400, fill: [0x3a, 0x7b, 0xd5] }
const SIZE_TOLERANCE = 0.1
const COLOUR_TOLERANCE = 12
const PIXEL_PROBE_STEP = 10
const STRIPED_SHARE = { least: 0.2, most: 0.95 }
const DENSITIES = [1, 1.25, 1.5, 2]
const CAPTURE_LIMIT_MS = 60000
const CAPTURE_SERVERS_EXIT_LIMIT_MS = 20000
const CHANNELS_BY_COLOUR_TYPE = { 2: 3, 6: 4 }

const wait = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds))
const snapDensity = (scale) => DENSITIES.reduce((best, density) => (Math.abs(density - scale) < Math.abs(best - scale) ? density : best), 1)
const within = (value, expected, tolerance) => Math.abs(value - expected) <= expected * tolerance

async function initialize(server) {
  await server.request('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'cawmera-check', version: '0' } })
  server.send({ jsonrpc: '2.0', method: 'notifications/initialized' })
}

function paeth(left, up, upLeft) {
  const estimate = left + up - upLeft
  const fromLeft = Math.abs(estimate - left)
  const fromUp = Math.abs(estimate - up)
  const fromUpLeft = Math.abs(estimate - upLeft)
  if (fromLeft <= fromUp && fromLeft <= fromUpLeft) return left
  return fromUp <= fromUpLeft ? up : upLeft
}

const PREDICTORS_BY_FILTER = [() => 0, (left) => left, (_left, up) => up, (left, up) => (left + up) >> 1, paeth]

function unfilteredRow(filter, line, previous, channels) {
  const predict = PREDICTORS_BY_FILTER[filter]
  const row = Buffer.alloc(line.length)
  for (let x = 0; x < line.length; x++) {
    const left = x >= channels ? row[x - channels] : 0
    const upLeft = x >= channels ? previous[x - channels] : 0
    row[x] = (line[x] + predict(left, previous[x], upLeft)) & 0xff
  }
  return row
}

function pngPixels(bytes) {
  const size = pngSize(bytes)
  const channels = CHANNELS_BY_COLOUR_TYPE[bytes[25]]
  if (!size || size.width === 0 || size.height === 0 || bytes[24] !== 8 || !channels || bytes[28] !== 0) return null
  const compressed = []
  for (let at = 8; at + 12 <= bytes.length; at += 12 + bytes.readUInt32BE(at)) {
    if (bytes.toString('latin1', at + 4, at + 8) === 'IDAT') compressed.push(bytes.subarray(at + 8, at + 8 + bytes.readUInt32BE(at)))
  }
  let filtered
  try {
    filtered = inflateSync(Buffer.concat(compressed))
  } catch {
    return null
  }
  const stride = size.width * channels
  if (filtered.length < size.height * (stride + 1)) return null
  const rows = []
  let row = Buffer.alloc(stride)
  for (let y = 0; y < size.height; y++) {
    const start = y * (stride + 1)
    const filter = filtered[start]
    if (filter >= PREDICTORS_BY_FILTER.length) return null
    row = unfilteredRow(filter, filtered.subarray(start + 1, start + 1 + stride), row, channels)
    rows.push(row)
  }
  const pixelAt = (x, y) => {
    if (x < 0 || y < 0 || x >= size.width || y >= size.height) return null
    const at = x * channels
    const [red, green, blue, alpha = 255] = rows[y].subarray(at, at + channels)
    return [red, green, blue, alpha]
  }
  return { ...size, pixelAt }
}

const isNear = (pixel, colour) => colour.every((value, channel) => Math.abs(pixel[channel] - value) <= COLOUR_TOLERANCE)

function shareOfStripes(pixels) {
  let sampled = 0
  let striped = 0
  for (let y = 0; y < pixels.height; y += PIXEL_PROBE_STEP) {
    for (let x = 0; x < pixels.width; x += PIXEL_PROBE_STEP) {
      sampled++
      const pixel = pixels.pixelAt(x, y)
      if (FIXTURE_STRIPES.some((stripe) => isNear(pixel, stripe))) striped++
    }
  }
  return striped / sampled
}

function startTestWindow(scratch, title) {
  const env = { ...process.env, TEMP: scratch, TMP: scratch }
  delete env.ELECTRON_RUN_AS_NODE
  delete env.ELECTRON_RENDERER_URL
  const script = join(root, 'scripts', 'mcp-check-window.mjs')
  const child = spawn(electron, [script, `--title=${title}`, '--disable-features=CalculateNativeWinOcclusion'], {
    stdio: ['pipe', 'pipe', 'pipe'],
    shell: false,
    windowsHide: false,
    env
  })
  let stderr = ''
  child.stderr.on('data', (chunk) => (stderr += chunk))
  child.stdin.on('error', () => {})
  const exited = new Promise((resolve) => child.once('exit', resolve))

  const firstLine = new Promise((resolve, reject) => {
    let pending = ''
    child.on('error', reject)
    exited.then((code) => reject(new Error(`the test window ended with code ${code} before it was ready; stderr: ${stderr}`)))
    child.stdout.on('data', (chunk) => {
      pending += chunk
      const lines = pending.split('\n')
      pending = lines.pop()
      const said = lines.map((line) => line.trim()).find((line) => line !== '')
      if (said !== undefined) resolve(said)
    })
  })
  const ready = withTimeout(firstLine, 30000, 'the test window’s ready line').then((line) => {
    const said = JSON.parse(line)
    if (said.ready !== true || !Number.isFinite(said.scaleFactor)) throw new Error(`the test window said ${line}`)
    return said
  })

  return {
    ready,
    async close() {
      child.stdin.end()
      await withTimeout(exited, 10000, 'the test window’s exit').catch(() => child.kill())
    }
  }
}

function entriesNamed(answer, name) {
  if (!succeeded(answer)) return null
  try {
    const entries = JSON.parse(textOf(answer))
    return Array.isArray(entries) ? entries.filter((entry) => entry?.name === name) : null
  } catch {
    return null
  }
}

async function captureStage(scratch) {
  const title = `Cawmera MCP check ${randomBytes(4).toString('hex')}`
  const testWindow = startTestWindow(scratch, title)
  const servers = []
  try {
    const { scaleFactor } = await testWindow.ready
    const server = startServer(scratch)
    servers.push(server)
    await initialize(server)
    const capture = (args) => server.request('tools/call', { name: 'capture_screenshot', arguments: args }, CAPTURE_LIMIT_MS)

    const listed = await server.request('tools/call', { name: 'list_capture_sources', arguments: {} })
    const ours = entriesNamed(listed, title)
    const listDetail = ours ? `${ours.length} entries have that name` : succeeded(listed) ? 'the answer isn’t a list of sources' : textOf(listed)
    report(ours?.length === 1, `list_capture_sources has exactly one entry named ${title}`, listDetail)
    if (ours?.length !== 1) return

    const output = join(scratch, 'capture.webp')
    const original = join(scratch, 'capture-original.png')
    const captured = await capture({ source: title, output, original })
    const framed = await readFile(output).catch(() => null)
    report(succeeded(captured) && framed !== null && isWebp(framed), 'capture_screenshot { source: <title>, output, original } succeeds and writes capture.webp', textOf(captured))

    const originalBytes = await readFile(original).catch(() => null)
    const size = originalBytes && pngSize(originalBytes)
    const expected = { width: TEST_WINDOW.width * scaleFactor, height: TEST_WINDOW.height * scaleFactor }
    report(
      size !== null && within(size.width, expected.width, SIZE_TOLERANCE) && within(size.height, expected.height, SIZE_TOLERANCE),
      `its original is within 10% of 640 × 400 at ${scaleFactor.toFixed(2)}× (${Math.round(expected.width)} × ${Math.round(expected.height)})`,
      JSON.stringify(size)
    )
    const originalPixels = originalBytes && pngPixels(originalBytes)
    const centre = originalPixels?.pixelAt(Math.floor(originalPixels.width / 2), Math.floor(originalPixels.height / 2))?.slice(0, 3)
    report(
      Array.isArray(centre) && isNear(centre, TEST_WINDOW.fill),
      `the original’s centre pixel is within ${COLOUR_TOLERANCE} of #3A7BD5 on each channel`,
      originalPixels ? JSON.stringify(centre) : UNREADABLE_PNG
    )
    const snapped = snapDensity(scaleFactor)
    report(textOf(captured).includes(`captured at ${snapped}×`), `its text says captured at ${snapped}×`, textOf(captured))

    const cancelledOutput = join(scratch, 'cancelled.webp')
    const cancelled = server.start('tools/call', { name: 'capture_screenshot', arguments: { source: ours[0].id, delay: 5, output: cancelledOutput } })
    await wait(1500)
    server.send({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: cancelled.id, reason: 'The check cancels it.' } })
    const answeredAfterCancel = await Promise.race([cancelled.answer.then(() => true), wait(8000).then(() => false)])
    const pong = await server.request('ping', {})
    const cancelledWrote = existsSync(cancelledOutput)
    report(
      !answeredAfterCancel && JSON.stringify(pong.result) === '{}' && !cancelledWrote,
      'a capture by id with delay 5, cancelled after 1.5 s, gets no answer within 8 s; ping still answers and nothing is written',
      JSON.stringify({ answeredAfterCancel, pong, cancelledWrote })
    )

    const hidden = startServer(scratch, { windowsHide: true })
    servers.push(hidden)
    await initialize(hidden)
    const hiddenOutput = join(scratch, 'hidden.webp')
    const hiddenAnswer = await hidden.request('tools/call', { name: 'capture_screenshot', arguments: { source: title, output: hiddenOutput } }, CAPTURE_LIMIT_MS)
    const hiddenCaptured = succeeded(hiddenAnswer) && existsSync(hiddenOutput)
    const hiddenRefused = refused(hiddenAnswer, /couldn’t show its countdown/)
    report(
      hiddenCaptured || hiddenRefused,
      'a server started with windowsHide: true captures the window, or refuses because its countdown couldn’t show',
      textOf(hiddenAnswer)
    )
    if (hiddenCaptured) console.log('# windowsHide: the countdown showed, and the server captured the window')
    if (hiddenRefused) console.log('# windowsHide: the countdown couldn’t show, so the server didn’t capture')

    for (const started of servers) started.closeStdin()
    try {
      await withTimeout(Promise.all(servers.map((started) => started.exited)), CAPTURE_SERVERS_EXIT_LIMIT_MS, 'exit after stdin closed')
    } finally {
      reportStdoutIsMcpOnly(servers)
    }
  } catch (failure) {
    report(false, 'capture stage ran to the end', `${failure.message}; stderr: ${servers.map((started) => started.stderr()).join('\n')}`)
  } finally {
    for (const started of servers) started.kill()
    await testWindow.close()
  }
}

const STAGE_RUNNERS = { stdio: stdioStage, frame: frameStage, capture: captureStage }

const scratch = await mkdtemp(join(tmpdir(), 'cawmera-mcp-check-'))
for (const name of stagesToRun) await STAGE_RUNNERS[name](scratch)
process.exit(failures > 0 ? 1 : 0)
