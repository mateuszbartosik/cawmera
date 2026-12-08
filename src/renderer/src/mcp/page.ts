import type { McpHost, McpPage } from '@shared/mcp'
import { runTool } from './run'
import { TOOLS } from './tools'

declare global {
  interface Window {
    mcpHost?: McpHost
    mcpPage?: McpPage
  }
}

window.mcpPage = { listTools: () => TOOLS, callTool: (name, args) => runTool(name, args, window.mcpHost!) }
