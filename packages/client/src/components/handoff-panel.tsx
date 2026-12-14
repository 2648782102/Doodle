import { useMemo } from "react";
import type { HistoryEntry } from "@doodle/contracts";
import { humanHandoff } from "../board-history.js";

export function HandoffPanel({
  history,
  onFocus,
}: {
  history: HistoryEntry[];
  onFocus: (id: string) => void;
}) {
  const changes = useMemo(() => humanHandoff(history), [history]);
  return (
    <>
      <h3>HANDOFF</h3>
      <p className="muted">人改了什么</p>
      <div className="handoff">
        {changes.length ? changes.map((change, index) => (
          <button
            className="handoff-item handoff-card"
            key={`${change.revision}-${change.id}-${index}`}
            onClick={() => change.id && onFocus(change.id)}
          >
            <span className="rev">rev {change.revision} · {change.action}</span>
            <span className="handoff-text">{change.text || "（无标题）"}</span>
            <span className="muted">{change.id}</span>
          </button>
        )) : <div className="muted">暂无人的改动</div>}
      </div>
    </>
  );
}
