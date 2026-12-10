import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mcpProfileRoot, sweepStaleProfiles } from '../src/main/mcp/profile'

describe('MCP profiles', () => {
  let temp: string
  beforeEach(async () => {
    temp = await mkdtemp(join(tmpdir(), 'cawmera-profile-'))
  })
  afterEach(() => rm(temp, { recursive: true, force: true }))

  it('keeps the servers’ profiles under %TEMP%\Cawmera\mcp, apart from the app’s recordings', () => {
    expect(mcpProfileRoot(temp)).toBe(join(temp, 'Cawmera', 'mcp'))
  })

  it('removes the profiles of servers that have ended and keeps the running ones', async () => {
    const root = mcpProfileRoot(temp)
    for (const folder of ['111', '222', 'notes']) await mkdir(join(root, folder), { recursive: true })
    await sweepStaleProfiles(root, (pid) => pid === 222)
    expect((await readdir(root)).sort()).toEqual(['222', 'notes'])
  })

  it('does nothing when there’s no profile folder yet', async () => {
    await expect(sweepStaleProfiles(mcpProfileRoot(temp), () => false)).resolves.toBeUndefined()
  })
})
