import type { Outcome } from '@shared/mcp'
import type { CaptureSource } from '@shared/types'

export function findSource(sources: CaptureSource[], wanted: string): Outcome<CaptureSource> {
  const byId = sources.find((source) => source.id === wanted)
  if (byId) return { ok: true, value: byId }
  const named = sources.filter((source) => source.name === wanted)
  if (named.length === 1) return { ok: true, value: named[0] }
  if (named.length > 1) {
    return { ok: false, message: `${named.length} windows or screens are named “${wanted}”; pass an id from list_capture_sources.` }
  }
  return { ok: false, message: `No window or screen has the id or name “${wanted}”; call list_capture_sources again for what’s open now.` }
}

export function sourcesText(sources: CaptureSource[]): string {
  return JSON.stringify(
    sources.map((source) => ({
      id: source.id,
      name: source.name,
      kind: source.kind,
      ...(source.kind === 'screen' ? { scaling: source.scaleFactor } : {})
    }))
  )
}
