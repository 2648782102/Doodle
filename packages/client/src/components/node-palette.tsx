import type { NodeKind } from "@doodle/core";
import { NODE_KINDS } from "../board-model.js";

export function NodePalette({
  nodeKind,
  onSelect,
}: {
  nodeKind: NodeKind;
  onSelect: (kind: NodeKind) => void;
}) {
  return (
    <aside className="sidebar">
      <h3>语义节点</h3>
      {(Object.keys(NODE_KINDS) as NodeKind[]).map((kind) => (
        <button
          key={kind}
          className={`kind kind-${kind} ${nodeKind === kind ? "active" : ""}`}
          onClick={() => onSelect(kind)}
        >
          {NODE_KINDS[kind].label}
        </button>
      ))}
    </aside>
  );
}
