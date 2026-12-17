import type { BoardWarning } from "./types.js";
import type { BoardMetrics } from "./metrics.js";

export interface QualityReason {
  code: string;
  severity: "fix" | "improve";
  detail: string;
}

export interface QualityReport {
  /** ok = ready to deliver, improve = usable but worth another pass, fix = do not ship */
  verdict: "ok" | "improve" | "fix";
  /** true when lines without endpoints make the geometric metrics meaningless */
  unreliable: boolean;
  reasons: QualityReason[];
}

const FIX_CODES = new Set(["TEXT_OVERFLOW", "ITEM_OVERLAP", "ROLE_OVERFLOW", "UNCOUNTED_LINES"]);
const IMPROVE_CODES = new Set(["LABEL_HIDDEN", "NO_SEMANTIC_NODES", "ISOLATED_NODE", "COMPLEX_SCRIPT_UNSHAPED"]);

/** Turn raw metrics + warnings into a verdict so callers do not have to know the thresholds. */
export function judgeQuality(metrics: BoardMetrics, warnings: BoardWarning[]): QualityReport {
  const reasons: QualityReason[] = [];
  if (metrics.crossings > 0) {
    reasons.push({ code: "LINE_CROSSING", severity: "fix", detail: `${metrics.crossings} crossing points` });
  }
  if (metrics.throughNodes > 0) {
    reasons.push({ code: "EDGE_THROUGH_NODE", severity: "fix", detail: `${metrics.throughNodes} lines pass through unrelated nodes` });
  }
  for (const warning of warnings) {
    if (FIX_CODES.has(warning.code)) reasons.push({ code: warning.code, severity: "fix", detail: warning.message });
    else if (IMPROVE_CODES.has(warning.code)) reasons.push({ code: warning.code, severity: "improve", detail: warning.message });
  }
  if (metrics.overlaps > 0) {
    reasons.push({ code: "SHARED_TRUNK", severity: "improve", detail: `${metrics.overlaps} line pairs share a segment` });
  }
  if (metrics.detours > 0) {
    reasons.push({ code: "LONG_ROUTE", severity: "improve", detail: `${metrics.detours} lines are much longer than the straight line` });
  }
  const unreliable = warnings.some((warning) => warning.code === "UNCOUNTED_LINES");
  const verdict = reasons.some((reason) => reason.severity === "fix") ? "fix" : reasons.length ? "improve" : "ok";
  return { verdict, unreliable, reasons };
}