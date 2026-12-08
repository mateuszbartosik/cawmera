import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { crc32, deflateSync } from 'node:zlib'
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

function startServer(scratch) {
  const env = { ...process.env, TEMP: scratch, TMP: scratch }
  delete env.ELECTRON_RUN_AS_NODE
  delete env.ELECTRON_RENDERER_URL
  const command = packaged ? join(root, 'release', 'win-unpacked', 'Cawmera.exe') : electron
  const commandArgs = packaged ? ['--mcp'] : [root, '--mcp']
  const child = spawn(command, commandArgs, { stdio: ['pipe', 'pipe', 'pipe'], shell: false, windowsHide: false, env })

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
  const exited = new Promise((resolve) => child.once('exit', (code) => resolve(code)))
  let nextId = 1

  return {
    stdoutLines,
    exited,
    stderr: () => stderr,
    send: (message) => child.stdin.write(JSON.stringify(message) + '\n'),
    request(method, params, milliseconds = 15000) {
      const id = nextId++
      const answer = new Promise((resolve) => waiters.set(id, resolve))
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n')
      return withTimeout(answer, milliseconds, method)
    },
    closeStdin: () => child.stdin.end(),
    kill: () => child.kill()
  }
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

    const everyLine = servers.flatMap((server) => server.stdoutLines)
    const allLines = everyLine.filter((line) => line.trim() !== '')
    const blankLineCount = everyLine.length - allLines.length
    const everyLineIsJsonRpc = allLines.every((line) => {
      try {
        return JSON.parse(line).jsonrpc === '2.0'
      } catch {
        return false
      }
    })
    report(allLines.length > 0 && everyLineIsJsonRpc, 'every non-blank line on stdout is a JSON-RPC 2.0 message', JSON.stringify(allLines))
    if (blankLineCount > 0) console.log(`# note: ${blankLineCount} blank line(s) on stdout from Electron’s startup`)

    const profileFolders = (await readdir(join(scratch, 'Cawmera', 'mcp')).catch(() => [])).length

    for (const server of servers) server.closeStdin()
    const codes = await withTimeout(Promise.all(servers.map((server) => server.exited)), 10000, 'exit after stdin closed').catch(() => null)
    report(codes !== null && codes.every((code) => code === 0), 'closing stdin ends each server with exit code 0', JSON.stringify(codes))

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
const PREVIEW_MAX_WIDTH = 800

function pngChunk(type, data) {
  const typeAndData = Buffer.concat([Buffer.from(type, 'latin1'), data])
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(typeAndData))
  return Buffer.concat([length, typeAndData, crc])
}

function stripedPng(width, height, stripes) {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header.set([8, 2, 0, 0, 0], 8)
  const rowLength = 1 + width * 3
  const rows = Buffer.alloc(rowLength * height)
  for (let y = 0; y < height; y++) {
    const colour = stripes[Math.floor((y * stripes.length) / height)]
    for (let x = 0; x < width; x++) rows.set(colour, y * rowLength + 1 + x * 3)
  }
  return Buffer.concat([PNG_SIGNATURE, pngChunk('IHDR', header), pngChunk('IDAT', deflateSync(rows)), pngChunk('IEND', Buffer.alloc(0))])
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

    server.closeStdin()
    await withTimeout(server.exited, 10000, 'exit after stdin closed')
  } catch (failure) {
    report(false, 'frame stage ran to the end', `${failure.message}; stderr: ${server.stderr()}`)
  } finally {
    server.kill()
  }
}

const STAGE_RUNNERS = { stdio: stdioStage, frame: frameStage }

const scratch = await mkdtemp(join(tmpdir(), 'cawmera-mcp-check-'))
for (const name of stagesToRun) {
  const run = STAGE_RUNNERS[name]
  if (run) await run(scratch)
  else console.log(`skipped - the ${name} stage isn’t built yet`)
}
process.exit(failures > 0 ? 1 : 0)
