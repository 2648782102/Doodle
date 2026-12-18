import type { DiagramInput, DiagramLayout } from "./types.js";

export interface LayoutProfile {
  id: DiagramLayout;
  /** grid = cell grid for content without edges; layered = ranking + routing engine */
  engine: "grid" | "layered";
  /** single column (bands) or one column per group */
  columns: "groups" | "single";
  /** put actor groups first (use case diagrams) */
  actorFirst: boolean;
  /** default for the safe lane separation */
  lanesByDefault: boolean;
}

/**
 * Diagram families are data, not code paths: adding a family means adding a row here.
 */
export const LAYOUT_PROFILES: Record<DiagramLayout, LayoutProfile> = {
  flow: { id: "flow", engine: "layered", columns: "groups", actorFirst: false, lanesByDefault: true },
  timeline: { id: "timeline", engine: "layered", columns: "groups", actorFirst: false, lanesByDefault: false },
  compare: { id: "compare", engine: "layered", columns: "groups", actorFirst: false, lanesByDefault: false },
  architecture: { id: "architecture", engine: "layered", columns: "groups", actorFirst: false, lanesByDefault: false },
  tiers: { id: "tiers", engine: "layered", columns: "single", actorFirst: false, lanesByDefault: true },
  usecase: { id: "usecase", engine: "layered", columns: "groups", actorFirst: true, lanesByDefault: false },
};

const GRID_FAMILIES = new Set<DiagramLayout>(["flow", "timeline", "compare"]);

/** Flow/timeline/compare only use the grid when there is nothing to route. */
export function profileFor(input: DiagramInput): LayoutProfile {
  // an unspecified layout keeps the conservative defaults (no lane separation)
  const profile = input.layout ? (LAYOUT_PROFILES[input.layout] ?? LAYOUT_PROFILES.flow) : { ...LAYOUT_PROFILES.flow, lanesByDefault: false };
  if (GRID_FAMILIES.has(profile.id) && !input.edges?.length) return { ...profile, engine: "grid" };
  return profile;
}
