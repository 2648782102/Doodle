import type { HistoryEntry } from "@doodle/contracts";

export function HandoffPanel({ history }: { history: HistoryEntry[] }) {
  const humanHistory = history.filter((entry) => entry.actor === "human").slice(-12).reverse();
  return (
    <>
      <h3>HANDOFF</h3>
      <p className="muted">人改了什么</p>
      <div className="handoff">
        {humanHistory.length ? humanHistory.map((entry) => (
          <div className="handoff-item" key={`${entry.revision}-${entry.timestamp}`}>
            <span className="rev">rev {entry.revision}</span>
            <span>{entry.count} 个命令</span>
          </div>
        )) : <div className="muted">暂无人的改动</div>}
      </div>
    </>
  );
}
