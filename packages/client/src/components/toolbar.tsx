import type { Tool } from "../board-model.js";
import { clamp } from "../board-model.js";

const LABELS: Record<Tool, string> = {
  select: "选择",
  hand: "平移",
  node: "节点",
  connect: "连线",
  stroke: "手绘",
  erase: "删除",
};

export function Toolbar({
  tool,
  setTool,
  setScale,
}: {
  tool: Tool;
  setTool: (tool: Tool) => void;
  setScale: (scale: number) => void;
}) {
  return (
    <header>
      <strong>Doodle</strong>
      <span className="muted"> · AI 视觉工作台</span>
      <div className="tools">
        {(Object.keys(LABELS) as Tool[]).map((name) => (
          <button key={name} className={tool === name ? "active" : ""} onClick={() => setTool(name)}>
            {LABELS[name]}
          </button>
        ))}
        <button onClick={() => setScale(-0.1)}>−</button>
        <button onClick={() => setScale(0.1)}>＋</button>
      </div>
    </header>
  );
}

export function zoomDelta(current: number, delta: number) {
  return clamp(current + delta, 0.35, 2.5);
}
