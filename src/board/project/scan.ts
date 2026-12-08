/**
 * Bounded read-only project context, and the diagram draft derived from it.
 *
 * `scan_project` answers "what is here"; the agent then invents a diagram and
 * pays a second round trip to draw it. `projectDiagramDraft` returns the same
 * information in the shape `draw_board.diagram` already accepts, so the agent
 * can hand it straight through, adjust labels, or ignore it. It is a
 * suggestion, never applied: scanning never draws or changes the board.
 */

import fs from "node:fs/promises";
import path from "node:path";
import { BoardValidationError } from "../errors.js";
import type { DiagramEdgeInput, DiagramMode, DiagramNodeInput } from "../types.js";

const DEFAULT_MAX_FILES = 80;
const DEFAULT_MAX_DEPTH = 3;
const MAX_TEXT_BYTES = 64 * 1024;
const MAX_EVIDENCE_PER_FILE = 5;
const MAX_EVIDENCE_TOTAL = 40;
const SENSITIVE_NAME = /(?:api.?key|access.?key|secret|token|password|passwd|credential|private.?key|client.?secret)/;
const SENSITIVE_VALUE = /(?:AKIA[0-9A-Z]{16}|gh[pousr]_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{20,}|sk-(?:proj-)?[A-Za-z0-9_-]{20,}|-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|\b(?:Bearer|Basic)\s+[A-Za-z0-9+/=_-]{12,}|:\/\/[^\s/:]+:[^\s/@]+@)/i;
const SOURCE_EXTENSIONS = new Set([
  ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".json", ".md",
  ".css", ".scss", ".html", ".yml", ".yaml", ".toml", ".py", ".go", ".rs",
]);
const SKIPPED_DIRECTORIES = new Set([
  ".git", "node_modules", "dist", "build", "coverage", ".next", ".nuxt",
  ".cache", ".codex", "vendor", "output", ".doodle",
]);

export interface ProjectEvidence {
  path: string;
  line: number;
  kind: "definition" | "heading" | "import";
  excerpt: string;
}

export interface ProjectFile {
  path: string;
  kind: "file" | "directory";
  depth: number;
  size?: number;
  evidence?: ProjectEvidence[];
}

export interface ProjectSnapshot {
  version: 1;
  workspaceName: string;
  maxDepth: number;
  maxFiles: number;
  files: ProjectFile[];
  directories: string[];
  evidence: ProjectEvidence[];
  truncated: boolean;
  generatedAt: string;
  readOnly: true;
  writes: "none";
}

export interface ProjectScanOptions {
  maxDepth?: number;
  maxFiles?: number;
  includeEvidence?: boolean;
}

/**
 * A default is for an omitted value; an explicit out-of-range one is refused.
 *
 * This clamped with `Math.max(min, Math.min(max, ...))`, so `max_depth: 99`
 * silently became 6 and `max_files: 0` silently became 1 — the scan then
 * reported a result the caller never asked for. The same rule as every other
 * bound in this codebase: fill defaults, reject nonsense.
 */
function boundedInteger(
  value: unknown,
  fallback: number,
  minimum: number,
  maximum: number,
  field: string,
): number {
  if (value === undefined) return fallback;
  if (typeof value !== "number" || !Number.isFinite(value) || !Number.isInteger(value)
    || value < minimum || value > maximum) {
    throw new BoardValidationError(
      `${field} is ${JSON.stringify(value)}; the range is ${minimum}-${maximum}`,
      "SCAN_RANGE_OUT_OF_RANGE",
      field,
      `an integer between ${minimum} and ${maximum}`,
      `Leave it out to use the default, or pick a value inside the range.`,
    );
  }
  return value;
}

function relativePath(root: string, absolute: string): string {
  return path.relative(root, absolute).split(path.sep).join("/");
}

function containsSecret(line: string): boolean {
  if (SENSITIVE_VALUE.test(line)) return true;
  const assignment = line.match(/^\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$-]*)\s*[:=]/i);
  if (assignment && SENSITIVE_NAME.test(assignment[1].replace(/[^a-z0-9]/gi, "").toLowerCase())) return true;
  return /["']?[A-Za-z0-9_$.-]*(?:api.?key|access.?key|secret|token|password|passwd|credential|private.?key|client.?secret)[A-Za-z0-9_$.-]*["']?\s*[:=]/i.test(line);
}

function isPrivateEntry(relative: string): boolean {
  return relative.split("/").some((segment) =>
    segment.startsWith(".") || segment.toLowerCase().startsWith(".env"));
}

async function collectEvidence(root: string, absolute: string): Promise<ProjectEvidence[]> {
  const relative = relativePath(root, absolute);
  if (!SOURCE_EXTENSIONS.has(path.extname(absolute).toLowerCase())) return [];
  let source: string;
  try {
    const stats = await fs.stat(absolute);
    if (stats.size > MAX_TEXT_BYTES) return [];
    source = await fs.readFile(absolute, "utf8");
  } catch {
    return [];
  }
  const evidence: ProjectEvidence[] = [];
  const lines = source.split(/\r?\n/);
  for (const [index, line] of lines.entries()) {
    if (evidence.length >= MAX_EVIDENCE_PER_FILE) break;
    const trimmed = line.trim().slice(0, 160);
    if (!trimmed || containsSecret(trimmed)) continue;
    let kind: ProjectEvidence["kind"] | null = null;
    if (/^(export\s+)?(async\s+)?(function|class|interface|type|const|enum)\b/.test(trimmed)) kind = "definition";
    else if (/^import\s.+\sfrom\s/.test(trimmed) || /^from\s.+\simport\s/.test(trimmed)) kind = "import";
    else if (/^#{1,6}\s/.test(trimmed)) kind = "heading";
    if (kind) evidence.push({ path: relative, line: index + 1, kind, excerpt: trimmed });
  }
  return evidence;
}

export async function scanProject(root: string, options: ProjectScanOptions = {}): Promise<ProjectSnapshot> {
  const workspaceRoot = path.resolve(root);
  const maxDepth = boundedInteger(options.maxDepth, DEFAULT_MAX_DEPTH, 1, 6, "max_depth");
  const maxFiles = boundedInteger(options.maxFiles, DEFAULT_MAX_FILES, 1, 400, "max_files");
  const includeEvidence = options.includeEvidence !== false;
  const files: ProjectFile[] = [];
  const directories: string[] = [];
  const evidence: ProjectEvidence[] = [];
  let truncated = false;

  async function walk(absolute: string, depth: number): Promise<void> {
    if (files.length >= maxFiles) {
      truncated = true;
      return;
    }
    let entries;
    try {
      entries = await fs.readdir(absolute, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((left, right) => left.name.localeCompare(right.name));
    for (const entry of entries) {
      if (files.length >= maxFiles) {
        truncated = true;
        break;
      }
      const child = path.join(absolute, entry.name);
      const relative = relativePath(workspaceRoot, child);
      if (!relative || relative.startsWith("..") || isPrivateEntry(relative)) continue;
      if (entry.isDirectory()) {
        if (SKIPPED_DIRECTORIES.has(entry.name)) continue;
        directories.push(relative);
        files.push({ path: relative, kind: "directory", depth });
        if (depth < maxDepth) await walk(child, depth + 1);
      } else if (entry.isFile()) {
        let size: number | undefined;
        try {
          size = (await fs.stat(child)).size;
        } catch {
          continue;
        }
        const candidates = includeEvidence && evidence.length < MAX_EVIDENCE_TOTAL
          ? await collectEvidence(workspaceRoot, child)
          : [];
        const fileEvidence = candidates.slice(0, MAX_EVIDENCE_TOTAL - evidence.length);
        evidence.push(...fileEvidence);
        files.push({ path: relative, kind: "file", depth, size, evidence: fileEvidence });
      }
    }
  }

  await walk(workspaceRoot, 0);
  return {
    version: 1,
    workspaceName: path.basename(workspaceRoot) || "workspace",
    maxDepth,
    maxFiles,
    files,
    directories,
    evidence,
    truncated,
    generatedAt: new Date().toISOString(),
    readOnly: true,
    writes: "none",
  };
}

export function projectSnapshotText(snapshot: ProjectSnapshot): string {
  const lines = [
    `PROJECT_JSON version 1 · ${snapshot.files.length} entries · depth <= ${snapshot.maxDepth}`,
    snapshot.truncated ? "Truncated at the requested bounded limit." : "Complete within the requested limit.",
    "Use draw_board to put the structure on the shared canvas. This tool only reads the workspace.",
    `Directories: ${snapshot.directories.slice(0, 24).join(", ") || "(none)"}`,
  ];
  for (const file of snapshot.files.slice(0, 80)) {
    lines.push(`${file.kind === "directory" ? "dir " : "file"} ${file.path}${file.size !== undefined ? ` (${file.size}B)` : ""}`);
  }
  if (snapshot.evidence.length) {
    lines.push("Evidence:");
    for (const item of snapshot.evidence.slice(0, 40)) {
      lines.push(`- ${item.path}:${item.line} · ${item.kind} · ${item.excerpt}`);
    }
  }
  return lines.join("\n");
}

/**
 * A ready-to-draw draft derived from a project scan.
 *
 * `scan_project` answers "what is here"; the agent then invents a diagram and
 * pays a second round trip to draw it. This returns the same information in the
 * shape `draw_board.diagram` already accepts, so the agent can hand it straight
 * through, adjust labels, or ignore it. It is a suggestion, never applied.
 */


const NODE_LIMIT = 12;

export interface ProjectSnapshotLike {
  workspaceName: string;
  files: Array<{ path: string; kind: string; depth: number }>;
}

export interface ProjectDiagramDraft {
  title: string;
  subtitle: string;
  mode: DiagramMode;
  nodes: DiagramNodeInput[];
  edges: DiagramEdgeInput[];
  omitted: number;
  note: string;
}

/** A stable, filesystem-safe node id. */
function nodeId(prefix: string, name: string): string {
  return `${prefix}_${name.replace(/[^A-Za-z0-9_-]+/g, "_").replace(/^_+|_+$/g, "") || "item"}`;
}

function topLevelEntries(snapshot: ProjectSnapshotLike) {
  const entries = new Map<string, { name: string; kind: string; count: number }>();
  for (const entry of snapshot.files) {
    const [head] = entry.path.split("/");
    if (!head) continue;
    const existing = entries.get(head);
    if (existing) existing.count += 1;
    else entries.set(head, { name: head, kind: entry.depth === 1 ? entry.kind : "directory", count: 1 });
  }
  return [...entries.values()];
}

export function projectDiagramDraft(snapshot: ProjectSnapshotLike): ProjectDiagramDraft {
  const entries = topLevelEntries(snapshot);
  const shown = entries.slice(0, NODE_LIMIT);
  const omitted = Math.max(0, entries.length - shown.length);

  const nodes: DiagramNodeInput[] = shown.map((entry, index) => ({
    id: nodeId(entry.kind === "directory" ? "dir" : "file", entry.name),
    label: entry.name.length > 32 ? `${entry.name.slice(0, 31)}…` : entry.name,
    detail: entry.kind === "directory" ? `${entry.count} 项` : "文件",
    type: entry.kind === "directory" ? "rect" : "ellipse",
    column: index % 2,
    row: Math.floor(index / 2),
  }));

  return {
    title: `${snapshot.workspaceName} 结构`,
    subtitle: "由 scan_project 生成的草图；可改标题、标签和布局后再画",
    mode: "compare",
    nodes,
    edges: [],
    omitted,
    note: "Suggested diagram input only; scan_project never draws or changes the board.",
  };
}
