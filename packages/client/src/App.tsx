import { useMemo, useState } from "react";
import { AiPanel } from "./components/ai-panel.js";
import { Canvas } from "./components/canvas.js";
import { ContextDrawer } from "./components/context-drawer.js";
import { HandoffPanel } from "./components/handoff-panel.js";
import { Inspector } from "./components/inspector.js";
import { Toolbar, zoomDelta } from "./components/toolbar.js";
import type { DrawerTab } from "./board-model.js";
import { useBoard } from "./hooks/use-board.js";

export default function App() {
  const board = useBoard();
  const [activeDrawer, setActiveDrawer] = useState<DrawerTab | null>(null);
  const display = useMemo(
    () => (Object.keys(board.preview).length ? { ...board.items, ...board.preview } : board.items),
    [board.items, board.preview],
  );
  const selectedItem = board.selected.length === 1 ? display[board.selected[0]] : null;

  return (
    <div className="app">
      <Toolbar
        tool={board.tool}
        setTool={(tool) => {
          board.setTool(tool);
          board.setConnectFrom(null);
        }}
        nodeKind={board.nodeKind}
        onNodeKindChange={(kind) => {
          board.setNodeKind(kind);
          board.setTool("node");
        }}
        shapeType={board.shapeType}
        onShapeTypeChange={(shape) => {
          board.setShapeType(shape);
          board.setTool("node");
        }}
        activeDrawer={activeDrawer}
        onDrawerChange={setActiveDrawer}
        setScale={(delta) =>
          board.setViewport((current) => ({ ...current, scale: zoomDelta(current.scale, delta) }))
        }
        onZoomFit={board.zoomToFit}
        canUndo={board.canUndo}
        canRedo={board.canRedo}
        onUndo={() => void board.undo()}
        onRedo={() => void board.redo()}
        snapEnabled={board.snapEnabled}
        onToggleSnap={() => board.setSnapEnabled((value) => !value)}
      />

      {(board.error || board.conflict) && (
        <div className="notice">
          <span>{board.conflict ?? board.error}</span>
          <button
            onClick={() => {
              board.clearError();
              board.clearConflict();
            }}
          >
            载入最新
          </button>
        </div>
      )}

      <div className="workspace">
        <Canvas board={board} />

        {activeDrawer && (
          <ContextDrawer tab={activeDrawer} onClose={() => setActiveDrawer(null)}>
            {activeDrawer === "ai" ? (
              <AiPanel onRun={(prompt) => void board.runAiPrompt(prompt)} />
            ) : activeDrawer === "handoff" ? (
              <HandoffPanel history={board.history} onFocus={(id) => board.focusItem(id)} />
            ) : (
              <Inspector
                item={selectedItem}
                onDelete={() => void board.deleteSelected()}
                onChangeText={(id, text) => void board.updateText(id, text)}
              />
            )}
          </ContextDrawer>
        )}
      </div>

      <footer className="sketch-status">
        <span>rev {board.revision}</span>
        <span>{Math.round(board.viewport.scale * 100)}%</span>
        {board.connectFrom ? <span>点一下目标，把线接上</span> : <span>中键拖动 · 滚轮缩放</span>}
      </footer>
    </div>
  );
}
