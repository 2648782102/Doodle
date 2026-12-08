/**
 * Repairs the live scene makes before a save.
 *
 * An arrow released on a card's label binds to the text, and dragging the card
 * then leaves the tail behind. The eraser deletes whatever it touches, while
 * the product only removes freehand ink. Both are fixed here, before the
 * projection, so the stored board never sees the broken scene.
 */

export interface RepairElement {
  id: string;
  type?: string;
  isDeleted?: boolean;
  containerId?: string | null;
  startBinding?: { elementId?: string } | null;
  endBinding?: { elementId?: string } | null;
  boundElements?: Array<{ id?: string; type?: string }> | null;
}

function retarget(
  binding: RepairElement["startBinding"],
  byId: Map<string, RepairElement>,
): RepairElement["startBinding"] {
  if (!binding?.elementId) return binding;
  const target = byId.get(binding.elementId);
  if (target?.type === "text" && target.containerId && !target.isDeleted) {
    return { ...binding, elementId: target.containerId };
  }
  return binding;
}

/**
 * Rebind arrows and undo eraser hits on anything that is not ink.
 *
 * Returns the scene to write back, or null when nothing changed, plus the
 * baseline the next eraser stroke should restore from.
 */
export function applyCanvasRepair<T extends RepairElement>(
  elements: readonly T[],
  tool: string | undefined,
  baseline: readonly T[] | null,
): { elements: T[] | null; baseline: readonly T[] | null } {
  const rebound = rebindArrowsToContainers(elements);
  const current = rebound ?? elements;
  const erased = tool === "eraser" ? keepNonStrokes(baseline ?? current, current) : null;
  const repaired = erased ?? rebound;
  return { elements: repaired, baseline: tool === "eraser" ? baseline : (repaired ?? elements) };
}

/** Point arrow bindings at the card, not at the label drawn inside it. */
export function rebindArrowsToContainers<T extends RepairElement>(elements: readonly T[]): T[] | null {
  const byId = new Map(elements.map((element) => [element.id, element]));
  const moves: Array<{ from: string; to: string; arrowId: string }> = [];
  let changed = false;
  const rebound = elements.map((element) => {
    if (element.type !== "arrow" && element.type !== "line") return element;
    const start = retarget(element.startBinding, byId);
    const end = retarget(element.endBinding, byId);
    if (start === element.startBinding && end === element.endBinding) return element;
    changed = true;
    if (element.startBinding?.elementId && start?.elementId && start.elementId !== element.startBinding.elementId) {
      moves.push({ from: element.startBinding.elementId, to: start.elementId, arrowId: element.id });
    }
    if (element.endBinding?.elementId && end?.elementId && end.elementId !== element.endBinding.elementId) {
      moves.push({ from: element.endBinding.elementId, to: end.elementId, arrowId: element.id });
    }
    return { ...element, startBinding: start, endBinding: end };
  });
  if (!changed) return null;
  if (!moves.length) return rebound;
  return rebound.map((element) => {
    const lost = moves.filter((move) => move.from === element.id);
    const gained = moves.filter((move) => move.to === element.id);
    if (!lost.length && !gained.length) return element;
    const bound = (element.boundElements ?? []).filter((entry) => !lost.some((move) => move.arrowId === entry.id));
    for (const move of gained) {
      if (!bound.some((entry) => entry.id === move.arrowId)) bound.push({ id: move.arrowId, type: "arrow" });
    }
    return { ...element, boundElements: bound };
  });
}

/**
 * The eraser may delete only freehand ink.
 *
 * Shapes, notes, arrows, and images that the gesture marked deleted come back
 * from the scene as it was before the stroke. Freedraw follows the gesture.
 */
export function keepNonStrokes<T extends RepairElement>(before: readonly T[], after: readonly T[]): T[] | null {
  const beforeById = new Map(before.map((element) => [element.id, element]));
  let changed = false;
  const seen = new Set<string>();
  const merged = after.map((element) => {
    seen.add(element.id);
    if (element.type === "freedraw") return element;
    const prior = beforeById.get(element.id);
    if (prior && element.isDeleted && !prior.isDeleted) {
      changed = true;
      return prior;
    }
    return element;
  });
  for (const element of before) {
    if (seen.has(element.id) || element.type === "freedraw" || element.isDeleted) continue;
    changed = true;
    merged.push(element);
  }
  return changed ? merged : null;
}
