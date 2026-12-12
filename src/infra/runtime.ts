import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

declare const __DOODLE_PLUGIN_VERSION__: string | undefined;

/*
 * One derivation of the source directory for both values below. Two modules
 * each computing it meant a build that moved the output could leave one
 * resolving and the other not.
 */
const sourceDir = path.dirname(fileURLToPath(import.meta.url));
const packageRoot = path.resolve(sourceDir, "../..");
const candidates = [
  path.resolve(sourceDir, "../../package.json"),
  path.resolve(sourceDir, "../..", "..", "package.json"),
];

function readVersion(): string {
  if (typeof __DOODLE_PLUGIN_VERSION__ === "string" && __DOODLE_PLUGIN_VERSION__) {
    return __DOODLE_PLUGIN_VERSION__;
  }
  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(fs.readFileSync(candidate, "utf8")) as { version?: string };
      if (parsed.version) return parsed.version;
    } catch {}
  }
  return "0.0.0";
}

export const SERVER_VERSION = readVersion();

export { packageRoot };

function isPluginInternalPath(candidate: string): boolean {
  return candidate.startsWith(path.join(packageRoot, ".codex"))
    || candidate.includes(`${path.sep}.codex${path.sep}plugins${path.sep}`);
}

export function projectWorkspace(): string {
  const candidates = [
    process.env.DOODLE_WORKSPACE_ROOT?.trim(),
    process.env.AI_DRAW_WORKSPACE_ROOT?.trim(),
    process.env.CODEX_PROJECT_ROOT?.trim(),
    process.env.PWD?.trim(),
  ];
  for (const candidate of candidates) {
    if (!candidate) continue;
    const resolved = path.resolve(candidate);
    if (!isPluginInternalPath(resolved)) return resolved;
  }
  const cwd = process.cwd();
  return isPluginInternalPath(cwd) ? packageRoot : cwd;
}

/** `DOODLE_WORKSPACE_ROOT` points project scanning at the open project; `AI_DRAW_WORKSPACE_ROOT` remains a legacy alias. */
export function resolveWorkspaceRoot(): string {
  const configured = process.env.DOODLE_WORKSPACE_ROOT?.trim() || process.env.AI_DRAW_WORKSPACE_ROOT?.trim();
  return configured ? path.resolve(configured) : projectWorkspace();
}
