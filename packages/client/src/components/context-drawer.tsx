import type { ReactNode } from "react";
import type { DrawerTab } from "../board-model.js";

const TITLES: Record<DrawerTab, string> = {
  ai: "AI 小纸条",
  handoff: "交接便签",
  inspect: "对象属性",
};

export function ContextDrawer({
  tab,
  onClose,
  children,
}: {
  tab: DrawerTab;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <aside className="context-drawer" aria-label={TITLES[tab]}>
      <span className="drawer-tape" aria-hidden="true" />
      <div className="drawer-head">
        <strong>{TITLES[tab]}</strong>
        <button className="drawer-close" onClick={onClose} aria-label="关闭">×</button>
      </div>
      <div className="drawer-body">{children}</div>
    </aside>
  );
}
