import { Canvas } from "./components/canvas.js";
import { HandoffPanel } from "./components/handoff-panel.js";
import { Inspector } from "./components/inspector.js";
import { NodePalette } from "./components/node-palette.js";
import { Toolbar, zoomDelta } from "./components/toolbar.js";
import { useBoard } from "./hooks/use-board.js";

export default function App() {
  const board = useBoard();
  const display = { ...board.items, ...board.preview };
  const selectedItem = board.selected.length === 1 ? display[board.selected[0]] : null;

  return (
    <div className="app">
      <Toolbar
        tool={board.tool}
        setTool={(tool) => {
          board.setTool(tool);
          board.setConnectFrom(null);
        }}
        setScale={(delta) =>
          board.setViewport((current) => ({ ...current, scale: zoomDelta(current.scale, delta) }))
        }
      />
      <div className="workspace">
        <NodePalette
          nodeKind={board.nodeKind}
          onSelect={(kind) => {
            board.setNodeKind(kind);
            board.setTool("node");
          }}
        />
        <Canvas board={board} />
        <aside className="sidebar right">
          <HandoffPanel history={board.history} />
          <Inspector
            item={selectedItem}
            onDelete={() => {
              if (!selectedItem) return;
              void board.send({ type: "item.remove", actor: "human", ids: [selectedItem.id] });
            }}
          />
        </aside>
      </div>
      <footer>
        <span>revision {board.revision}</span>
        <span>zoom {Math.round(board.viewport.scale * 100)}%</span>
        <span>{board.selected.length} selected</span>
        <span>中键拖拽平移 · 滚轮缩放</span>
        {board.connectFrom ? <span>连线起点已选，点击目标节点</span> : null}
      </footer>
    </div>
  );
}
