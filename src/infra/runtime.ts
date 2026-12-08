/**
 * The two values a process derives about itself at startup.
 *
 * `SERVER_VERSION` reads `package.json` (or the version the plugin build
 * inlined) and `resolveWorkspaceRoot` resolves `DOODLE_WORKSPACE_ROOT`. Both
 * were separate files that each computed this module's own location on disk,
 * so a moved build output could make one of them resolve and the other not.
 * `packageRoot` is imported from `project-workspace.ts`, which already derives
 * it, so the derivation stays in one place.
 */

import fs from "node:fs";
import path from "node:path";
import { projectWorkspace, packageRoot } from "./project-workspace.js";

declare const __DOODLE_PLUGIN_VERSION__: string | undefined;

const versionCandidates = [
  path.resolve(packageRoot, "package.json"),
  path.resolve(packageRoot, "..", "..", "package.json"),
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
