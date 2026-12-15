import type { NodeKind } from "@doodle/core";
import { clamp, NODE_KINDS, SHAPE_LABELS, SHAPE_TYPES, type DrawerTab, type ShapeType, type Tool } from "../board-model.js";

const TOOL_LABELS: Record<Tool, string> = {
  select: "选择",
  hand: "平移",
  node: "节点",
  connect: "连线",
  stroke: "手绘",
  erase: "删除",
};

const DRAWER_LABELS: Record<DrawerTab, string> = {
  ai: "AI",
  handoff: "交接",
  inspect: "属性",
};

export function Toolbar({
  tool,
  setTool,
  nodeKind,
  onNodeKindChange,
  shapeType,
  onShapeTypeChange,
  activeDrawer,
  onDrawerChange,
  setScale,
  onZoomFit,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  snapEnabled,
  onToggleSnap,
}: {
  tool: Tool;
  setTool: (tool: Tool) => void;
  nodeKind: NodeKind;
  onNodeKindChange: (kind: NodeKind) => void;
  shapeType: ShapeType;
  onShapeTypeChange: (shape: ShapeType) => void;
  activeDrawer: DrawerTab | null;
  onDrawerChange: (tab: DrawerTab | null) => void;
  setScale: (scale: number) => void;
  onZoomFit: () => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  snapEnabled: boolean;
  onToggleSnap: () => void;
}) {
  return (
    <header className="sketch-header">
      <div className="brand">
        <span className="brand-mark" aria-hidden="true">✎</span>
        <strong>Doodle</strong>
        <span className="brand-note">一起画个明白</span>
      </div>

      <div className="tool-strip" role="toolbar" aria-label="画板工具">
        {(Object.keys(TOOL_LABELS) as Tool[]).map((name) => (
          <button
            key={name}
            className={`sketch-button ${tool === name ? "active" : ""}`}
            onClick={() => setTool(name)}
          >
            {TOOL_LABELS[name]}
          </button>
        ))}
        <label className="kind-picker">
          类型
          <select
            value={nodeKind}
            onChange={(event) => onNodeKindChange(event.target.value as NodeKind)}
            aria-label="节点类型"
          >
            {(Object.keys(NODE_KINDS) as NodeKind[]).map((kind) => (
              <option key={kind} value={kind}>{NODE_KINDS[kind].label}</option>
            ))}
          </select>
        </label>
        <label className="kind-picker">
          形状
          <select
            value={shapeType}
            onChange={(event) => onShapeTypeChange(event.target.value as ShapeType)}
            aria-label="基础形状"
          >
            {SHAPE_TYPES.map((shape) => (
              <option key={shape} value={shape}>{SHAPE_LABELS[shape]}</option>
            ))}
          </select>
        </label>
      </div>

      <div className="header-actions">
        <button className="sketch-button" onClick={onUndo} disabled={!canUndo} title="撤销">↶</button>
        <button className="sketch-button" onClick={onRedo} disabled={!canRedo} title="重做">↷</button>
        <button
          className={`sketch-button ${snapEnabled ? "active" : ""}`}
          onClick={onToggleSnap}
          title="网格吸附"
        >
          网格
        </button>
        <button className="sketch-button" onClick={() => setScale(-0.1)} title="缩小">−</button>
        <button className="sketch-button" onClick={() => setScale(0.1)} title="放大">＋</button>
        <button className="sketch-button" onClick={onZoomFit} title="适应画布">适应</button>
        {(Object.keys(DRAWER_LABELS) as DrawerTab[]).map((tab) => (
          <button
            key={tab}
            className={`drawer-tab ${activeDrawer === tab ? "active" : ""}`}
            onClick={() => onDrawerChange(activeDrawer === tab ? null : tab)}
          >
            {DRAWER_LABELS[tab]}
          </button>
        ))}
      </div>
    </header>
  );
}

export function zoomDelta(current: number, delta: number) {
  return clamp(current + delta, 0.35, 2.5);
}
