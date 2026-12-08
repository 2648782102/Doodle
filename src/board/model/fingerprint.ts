/**
 * Stable, key-order-independent fingerprints for change detection.
 *
 * Every writer builds its copy of a board object in its own key order: the
 * stored item comes back from JSON, `parseBoard` rebuilds it, a patch spreads
 * over an existing item, and the canvas projects a fresh one. Comparing those
 * with `JSON.stringify` measured insertion order as much as values, so objects
 * holding identical data read as different.
 *
 * That was not cosmetic. A pan changes no board object, yet the projection's
 * key order differed from the stored one, so every gesture looked like an edit:
 * the canvas saved, the store rewrote the whole board, and the revision moved.
 *
 * The timestamp and id helpers live here too: both are "a value every writer
 * needs", and a single source for them keeps timestamps consistent across
 * construction, validation, and diagram generation.
 * Measuring values is what the callers actually mean.
 *
 * This lives in `model/` because the mutation path needs it and `model/` may not
 * import from transport or diff helpers. It is for change detection only; no
 * output is ever produced with it.
 */

export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, entry]) => entry !== undefined)
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));
  return `{${entries.map(([key, entry]) => `${JSON.stringify(key)}:${stableStringify(entry)}`).join(",")}}`;
}

/** Two board items that differ only in `updatedAt` are the same object. */
export function stableItemFingerprint(item: unknown): string {
  const record = item as Record<string, unknown>;
  const { updatedAt: _updatedAt, ...rest } = record ?? {};
  return stableStringify(rest);
}

/**
 * True when two boards hold the same content, ignoring timestamps.
 *
 * The commit paths need this instead of a reference check: a caller's transform
 * may return a freshly parsed copy of the same data (`replace_board` round-trips
 * through `parseBoard`), and identity would call that a change and demand a
 * revision bump. Comparing content is what "nothing to save" actually means.
 */
export function sameBoardContent(left: unknown, right: unknown): boolean {
  const strip = (board: unknown): unknown => {
    const record = board as Record<string, unknown> | undefined;
    if (!record) return record;
    const { updatedAt: _updatedAt, ...rest } = record;
    return rest;
  };
  return stableStringify(strip(left)) === stableStringify(strip(right));
}

/** One clock for every writer, so timestamps agree across construction and validation. */
export function now(): string {
  return new Date().toISOString();
}

/** Mint a board or library id. */
export function makeId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}
