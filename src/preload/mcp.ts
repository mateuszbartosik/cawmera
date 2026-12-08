import { contextBridge, ipcRenderer } from 'electron'
import type { McpHost } from '../shared/mcp'

const host: McpHost = {
  readImage: (path) => ipcRenderer.invoke('mcp:read-image', path),
  readStyle: (path) => ipcRenderer.invoke('mcp:read-style', path),
  resolveOutputs: (targets) => ipcRenderer.invoke('mcp:resolve-outputs', targets),
  writeImage: (target, bytes) => ipcRenderer.invoke('mcp:write-image', target, bytes),
  mainDisplayScaling: () => ipcRenderer.invoke('mcp:main-display-scaling')
}

contextBridge.exposeInMainWorld('mcpHost', host)
