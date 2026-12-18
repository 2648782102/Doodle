#!/usr/bin/env node
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
// an installed package must keep its data outside node_modules
process.env.DOODLE_CLIENT_DIST ??= path.resolve(here, "../client");
process.env.DOODLE_DATA_DIR ??= path.join(os.homedir(), ".doodle");

await import("../dist/server.js");
