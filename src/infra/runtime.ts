/**
 * The two values a process derives about itself at startup.
 *
 * `SERVER_VERSION` reads `package.json` (or the version the plugin build
 * inlined) and `resolveWorkspaceRoot` resolves `DOODLE_WORKSPACE_ROOT`. Both
 * start from the same place — this module's own location on disk — and both
 * were computing that independently, which is why a moved build output could
 * make one of them resolve and the other not.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { projectWorkspace } from "./project-workspace.js";

declare const __DOODLE_PLUGIN_VERSION__: string | undefined;

const sourceDir = path.dirname(fileURLToPath(import.meta.url));
const packageRoot = path.resolve(sourceDir, "../..");

const versionCandidates = [
  path.resolve(sourceDir, "../../package.json"),
  path.resolve(sourceDir, "../..", "..", "package.json"),
];

function readVersion(): string {
  if (typeof __DOODLE_PLUGIN_VERSION__ === "string" && __DOODLE_PLUGIN_VERSION__) {
    return __DOODLE_PLUGIN_VERSION__;
  }
  for (const candidate of versionCandidates) {
    try {
      const parsed = JSON.parse(fs.readFileSync(candidate, "utf8")) as { version?: string };
      if (parsed.version) return parsed.version;
    } catch {}
  }
  return "0.0.0";
}

export const SERVER_VERSION = readVersion();

/** `DOODLE_WORKSPACE_ROOT` points project scanning at the open project; `AI_DRAW_WORKSPACE_ROOT` remains a legacy alias. */
export function resolveWorkspaceRoot(): string {
  const configured = process.env.DOODLE_WORKSPACE_ROOT?.trim() || process.env.AI_DRAW_WORKSPACE_ROOT?.trim();
  return configured ? path.resolve(configured) : projectWorkspace();
}

export { packageRoot };
