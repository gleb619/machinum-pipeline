/**
 * `mt mcp` — start the MCP server over stdio.
 *
 * The server speaks line-delimited JSON-RPC: stdout carries the protocol only,
 * every notice goes to stderr. The MCP package is loaded lazily, so the CLI
 * starts without it. `input` overrides stdin (tests drive the server with a stream).
 */
export async function mcpCommand(input?: NodeJS.ReadableStream): Promise<void> {
  const { startMcpServer } = await import('@mt/mcp/server')
  await startMcpServer(input)
}
