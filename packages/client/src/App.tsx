import { useRef, useState } from "react";
import { Canvas } from "./components/canvas.js";
import { ContextMenu } from "./components/context-menu.js";
import { HelpModal } from "./components/help-modal.js";
import { Inspector } from "./components/inspector.js";
import { Minimap } from "./components/minimap.js";
import { SidePanel } from "./components/side-panel.js";
import { Toasts } from "./components/toasts.js";
import { ToolRail } from "./components/tool-rail.js";
import { TopBar } from "./components/top-bar.js";
import type { DrawerTab } from "./board-model.js";
import { useBoard } from "./hooks/use-board.js";

export default function App() {
  const board = useBoard();
  const [sideOpen, setSideOpen] = useState(false);
  const [tab, setTab] = useState<DrawerTab>("outline");
  const importRef = useRef<HTMLInputElement>(null);
  const itemCount = Object.keys(board.items).length;
  const empty = !board.loading && itemCount === 0;

  return (
    <div className="app" data-theme={board.theme}>
      <TopBar board={board} sideOpen={sideOpen} onToggleSide={() => setSideOpen((value) => !value)} />

      <div className="workspace">
        <Canvas board={board} />
        <ToolRail board={board} />

        {sideOpen ? (
          <SidePanel board={board} tab={tab} setTab={setTab} onClose={() => setSideOpen(false)} />
        ) : null}

        {board.selected.length > 0 ? <Inspector board={board} /> : null}

        <Minimap board={board} />

        {empty ? (
          <div className="empty-state">
            <div className="empty-card">
              <span className="empty-mark" aria-hidden="true">✎</span>
              <h2>一块空白的板</h2>
              <p>双击画布任意处创建便签，或从左侧工具栏开始。<br />AI 通过 MCP 加入后，它的每一笔都会在这里留下动态。</p>
              <div className="empty-actions">
                <button className="text-button primary" onClick={() => void board.createDemo()}>生成示例图</button>
                <button className="text-button" onClick={() => importRef.current?.click()}>导入 JSON</button>
              </div>
              <p className="empty-hint">按 <kbd>?</kbd> 查看全部快捷键</p>
            </div>
          </div>
        ) : null}

        <input
          ref={importRef}
          type="file"
          accept=".json,application/json"
          hidden
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) void board.importJson(file);
            event.target.value = "";
          }}
        />

        <footer className="status-bar">
          <span className={`conn-dot ${board.connection}`} title={board.connection === "online" ? "已连接" : "重连中"} />
          <span>rev {board.revision}</span>
          <span>{Math.round(board.viewport.scale * 100)}%</span>
          <span>{itemCount} 个对象</span>
          {board.selected.length ? <span>已选 {board.selected.length}</span> : null}
          <span className="status-hint">滚轮平移 · Ctrl+滚轮缩放 · 右键菜单 · ? 快捷键</span>
        </footer>
      </div>

      <ContextMenu board={board} />
      <Toasts board={board} />
      <HelpModal board={board} />
    </div>
  );
}