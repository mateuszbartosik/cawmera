export const MCP_SWITCH = '--mcp'

export function isMcpMode(argv: readonly string[]): boolean {
  return argv.includes(MCP_SWITCH)
}
