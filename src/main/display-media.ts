import { desktopCapturer } from 'electron'

export interface DisplayMediaArming {
  armById(sourceId: unknown): boolean
  armListed(source: Electron.Video): void
}

export function handleDisplayMediaRequests(target: Electron.Session): DisplayMediaArming {
  let armedSource: (() => Promise<Electron.Video | undefined>) | null = null
  target.setDisplayMediaRequestHandler(
    async (_request, callback) => {
      const findSource = armedSource
      armedSource = null
      const source = findSource ? await findSource() : undefined
      callback(source ? { video: source } : null)
    },
    { useSystemPicker: false }
  )
  return {
    armById: (sourceId) => {
      if (typeof sourceId !== 'string' || !/^(screen|window):/.test(sourceId)) return false
      armedSource = () => findArmedSource(sourceId)
      return true
    },
    armListed: ({ id, name }) => {
      armedSource = async () => ({ id, name })
    }
  }
}

async function findArmedSource(id: string): Promise<Electron.DesktopCapturerSource | undefined> {
  // Ask only for the armed kind: when window enumeration fails, a combined query returns
  // nothing at all, and the capture would fail with "Invalid capture constraints".
  const type = id.startsWith('screen:') ? 'screen' : 'window'
  try {
    const sources = await desktopCapturer.getSources({ types: [type], thumbnailSize: { width: 0, height: 0 } })
    return sources.find((candidate) => candidate.id === id)
  } catch {
    return undefined
  }
}
