import { useState } from "react";
import type { BoardCommand, HistoryEntry } from "@doodle/contracts";
import type { DrawerTab } from "../board-model.js";
import type { BoardController } from "../hooks/use-board.js";
import { IconLock, IconSpark } from "./icons.js";

const TYPE_LABELS: Record<string, string> = {
  note: "便签", rect: "方框", ellipse: "椭圆", decision: "判定", text: "文字",
  line: "连线", stroke: "笔迹", class: "类", interface: "接口", actor: "参与者",
  usecase: "用例", component: "组件", package: "包", frame: "分组",
};

const TABS: Array<{ id: DrawerTab; label: string }> = [
  { id: "outline", label: "对象" },
  { id: "activity", label: "动态" },
  { id: "ai", label: "AI" },
];

function touchedIds(commands: BoardCommand[]): string[] {
  const ids: string[] = [];
  for (const command of commands) {
    if (command.type === "item.add" && command.item.id) ids.push(command.item.id);
    if (command.type === "item.update") ids.push(command.id);
    if (command.type === "item.remove") ids.push(...command.ids);
  }
  return ids;
}

function entrySummary(entry: HistoryEntry): string {
  const first = entry.commands[0];
  if (!first) return `${entry.count} 个命令`;
  if (first.type === "diagram") return `生成结构图（${first.diagram.nodes.length} 个节点）`;
  if (first.type === "item.add") return `新增 ${entry.count} 个对象`;
  if (first.type === "item.remove") return `删除 ${entry.count} 批对象`;
  return `修改 ${entry.count} 个对象`;
}

function clockTime(timestamp: number): string {
  const date = new Date(timestamp);
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

export function SidePanel({ board, tab, setTab, onClose }: {
  board: BoardController;
  tab: DrawerTab;
  setTab: (tab: DrawerTab) => void;
  onClose: () => void;
}) {
  const [prompt, setPrompt] = useState("");

  function run() {
    if (!prompt.trim()) return;
    void board.runAiPrompt(prompt);
    setPrompt("");
  }

  return (
    <aside className="side-panel" aria-label="侧面板">
      <div className="panel-head">
        <div className="panel-tabs" role="tablist">
          {TABS.map(({ id, label }) => (
            <button
              key={id}
              role="tab"
              aria-selected={tab === id}
              className={`panel-tab ${tab === id ? "active" : ""}`}
              onClick={() => setTab(id)}
            >
              {label}
            </button>
          ))}
        </div>
        <button className="icon-button tiny" onClick={onClose} title="关闭面板">×</button>
      </div>

      <div className="panel-body">
        {tab === "outline" ? (
          <div className="outline-list">
            {board.ordered.length === 0 ? <div className="dropdown-empty">画板还是空的</div> : null}
            {[...board.ordered].reverse().map((item) => (
              <button
                key={item.id}
                className={`outline-row ${board.selected.includes(item.id) ? "selected" : ""}`}
                onClick={() => board.focusItem(item.id)}
              >
                <span className="outline-type">{TYPE_LABELS[item.type] ?? item.type}</span>
                <span className="outline-text">{item.text || item.relation || "（空）"}</span>
                {item.locked ? <IconLock /> : null}
              </button>
            ))}
          </div>
        ) : null}

        {tab === "activity" ? (
          <div className="activity-list">
            {board.history.length === 0 ? <div className="dropdown-empty">还没有改动记录</div> : null}
            {[...board.history].reverse().slice(0, 40).map((entry) => {
              const ids = touchedIds(entry.commands).filter((id) => board.items[id]);
              return (
                <button
                  key={`${entry.revision}-${entry.timestamp}`}
                  className="activity-row"
                  onClick={() => ids[0] && board.focusItem(ids[0])}
                  disabled={!ids.length}
                >
                  <span className={`actor-chip ${entry.actor}`}>{entry.actor === "ai" ? "AI" : "人"}</span>
                  <span className="activity-main">
                    <span className="activity-summary">{entrySummary(entry)}</span>
                    <span className="activity-meta">rev {entry.revision} · {clockTime(entry.timestamp)}</span>
                  </span>
                </button>
              );
            })}
          </div>
        ) : null}

        {tab === "ai" ? (
          <div className="ai-panel">
            <p className="muted">快速指令（本地演示）。真正的 AI 协作通过 MCP 接入：<code>pnpm mcp</code>，AI 的每次改动都会在这里留下动态。</p>
            <div className="ai-row">
              <input
                aria-label="AI 指令"
                value={prompt}
                placeholder="试试「整理布局」或「风险：登录过期」"
                onChange={(event) => setPrompt(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") run();
                }}
              />
              <button className="icon-button" onClick={run} title="执行"><IconSpark /></button>
            </div>
            <div className="ai-chips">
              <button className="chip" onClick={() => void board.runAiPrompt("整理布局")}>整理布局</button>
              <button className="chip" onClick={() => void board.createDemo()}>生成示例图</button>
              <button className="chip" onClick={() => void board.runAiPrompt("风险：示例风险")}>添加风险</button>
            </div>
            <div className="mcp-hint">
              <div className="field-label">MCP 接入</div>
              <code>DOODLE_URL=http://127.0.0.1:8787</code>
              <code>DOODLE_BOARD={"{board id}"}</code>
              <p className="muted">工具：board_get / board_apply / board_show / board_history / board_list / board_create / board_rename</p>
            </div>
          </div>
        ) : null}
      </div>
    </aside>
  );
}
