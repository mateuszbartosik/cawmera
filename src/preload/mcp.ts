import { contextBridge, ipcRenderer } from 'electron'
import type { McpHost } from '../shared/mcp'

const host: McpHost = {
  readImage: (path) => ipcRenderer.invoke('mcp:read-image', path),
  readStyle: (path) => ipcRenderer.invoke('mcp:read-style', path),
  resolveOutputs: (targets) => ipcRenderer.invoke('mcp:resolve-outputs', targets),
  writeImage: (target, bytes) => ipcRenderer.invoke('mcp:write-image', target, bytes),
  mainDisplayScaling: () => ipcRenderer.invoke('mcp:main-display-scaling'),
  listSources: () => ipcRenderer.invoke('mcp:list-sources'),
  prepareCapture: (sourceId) => ipcRenderer.invoke('mcp:prepare-capture', sourceId),
  showCountdown: (request) => ipcRenderer.invoke('mcp:countdown-show', request),
  tickCountdown: (remaining) => ipcRenderer.send('mcp:countdown-tick', remaining),
  hideCountdown: () => ipcRenderer.invoke('mcp:countdown-hide'),
  onCancel: (listener) => {
    const cancel = () => listener()
    ipcRenderer.on('mcp:cancel', cancel)
    return () => void ipcRenderer.removeListener('mcp:cancel', cancel)
  }
}

contextBridge.exposeInMainWorld('mcpHost', host)
