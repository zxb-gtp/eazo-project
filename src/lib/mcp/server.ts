import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerReadOnlyTrackTools } from "./tools";

export function buildMcpServer(userId: string): McpServer {
  const server = new McpServer({
    name: "eazo-mcp",
    version: "1.0.0",
  });

  registerReadOnlyTrackTools(server, userId);

  return server;
}
