import { readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'

export function mcpProfileRoot(temp: string): string {
  return join(temp, 'Cawmera', 'mcp')
}

export function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (failure) {
    return (failure as NodeJS.ErrnoException).code === 'EPERM'
  }
}

export async function sweepStaleProfiles(root: string, isAlive: (pid: number) => boolean): Promise<void> {
  const folders = await readdir(root).catch(() => [])
  await Promise.all(
    folders
      .filter((folder) => /^\d+$/.test(folder) && !isAlive(Number(folder)))
      .map((folder) => rm(join(root, folder), { recursive: true, force: true }).catch(() => {}))
  )
}
