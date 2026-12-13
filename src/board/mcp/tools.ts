/**
 * MCP tool registration: composition only.
 *
 * Exposes the three board-only tools (`get_board`, `show_board`, `draw_board`).
 * Workspace file scanning belongs to the coding-agent host's own tools, keeping
 * Doodle focused strictly on shared visual context.
 */

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { BoardToolContext } from "./context.js";
import { registerDrawBoardTool } from "./tools/registerDrawBoardTool.js";
import { registerGetBoardTool } from "./tools/registerGetBoardTool.js";
import { registerShowBoardTool } from "./tools/registerShowBoardTool.js";

export function registerBoardTools(server: McpServer, ctx: BoardToolContext): void {
  const state = { guideSent: false };
  registerGetBoardTool(server, ctx, state);
  registerShowBoardTool(server, ctx, state);
  registerDrawBoardTool(server, ctx);
}
