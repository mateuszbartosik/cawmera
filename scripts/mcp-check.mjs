import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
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

const STAGE_RUNNERS = { stdio: stdioStage }

const scratch = await mkdtemp(join(tmpdir(), 'cawmera-mcp-check-'))
for (const name of stagesToRun) {
  const run = STAGE_RUNNERS[name]
  if (run) await run(scratch)
  else console.log(`skipped - the ${name} stage isn’t built yet`)
}
process.exit(failures > 0 ? 1 : 0)
