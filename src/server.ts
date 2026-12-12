import path from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  BoardHttpServer,
  BoardLibrary,
  BoardRevisionCache,
  BoardStore,
  MCP_INSTRUCTIONS,
  registerBoardTools,
} from "./board/index.js";
import { ensureOutputDirWritable, loadRuntimeConfig } from "./infra/config.js";
import { logger } from "./infra/logger.js";
import { SERVER_VERSION } from "./infra/runtime.js";

const TOOL_COUNT = 3;

export async function createServer() {
  const config = await loadRuntimeConfig();
  await ensureOutputDirWritable(config.outputDir);

  const board = new BoardStore(config.outputDir);
  await board.init();
  const library = new BoardLibrary(config.outputDir);
  const revisions = new BoardRevisionCache(32, path.join(config.outputDir, ".doodle", "revisions.json"));
  revisions.remember(board.get());
  const preview = new BoardHttpServer(board, config, revisions);
  const mcp = new McpServer(
    { name: "doodle-mcp", version: SERVER_VERSION },
    { instructions: MCP_INSTRUCTIONS },
  );

  registerBoardTools(mcp, { board, preview, config, library, revisions });
  logger.info(`${TOOL_COUNT} MCP tools registered`);

  return { mcp, preview, config, board };
}
