import type { ReactNode } from "react";

function Icon({ children, size = 18 }: { children: ReactNode; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {children}
    </svg>
  );
}

export const IconSelect = () => <Icon><path d="M5 3l14 8-6.5 1.5L9 19z" /></Icon>;
export const IconHand = () => <Icon><path d="M8 12V6.5a1.5 1.5 0 0 1 3 0V11m0-5.5a1.5 1.5 0 0 1 3 0V11m0-4a1.5 1.5 0 0 1 3 0v6.5a6 6 0 0 1-6 6h-1a6 6 0 0 1-5-2.7L4.3 13a1.6 1.6 0 0 1 2.6-1.8L8 12.5" /></Icon>;
export const IconNote = () => <Icon><path d="M5 4h14v10l-4 4H5z" /><path d="M15 18v-4h4" /></Icon>;
export const IconRect = () => <Icon><rect x="4" y="6" width="16" height="12" rx="2" /></Icon>;
export const IconEllipse = () => <Icon><ellipse cx="12" cy="12" rx="8" ry="6" /></Icon>;
export const IconDiamond = () => <Icon><path d="M12 3l9 9-9 9-9-9z" /></Icon>;
export const IconText = () => <Icon><path d="M5 6V4h14v2M12 4v16m-3 0h6" /></Icon>;
export const IconConnector = () => <Icon><path d="M4 18c6 0 4-12 10-12" /><path d="M14 3l4 3-4 3" /></Icon>;
export const IconPen = () => <Icon><path d="M4 20l1-4L16 5l3 3L8 19z" /><path d="M14 7l3 3" /></Icon>;
export const IconErase = () => <Icon><path d="M7 20h13" /><path d="M9 20l-5-5 9-9 5 5-9 9z" /><path d="M11 8l5 5" /></Icon>;
export const IconUndo = () => <Icon><path d="M8 5L3 10l5 5" /><path d="M3 10h11a6 6 0 0 1 0 12h-3" /></Icon>;
export const IconRedo = () => <Icon><path d="M16 5l5 5-5 5" /><path d="M21 10H10a6 6 0 0 0 0 12h3" /></Icon>;
export const IconZoomIn = () => <Icon><circle cx="11" cy="11" r="7" /><path d="M21 21l-4.5-4.5M8 11h6m-3-3v6" /></Icon>;
export const IconZoomOut = () => <Icon><circle cx="11" cy="11" r="7" /><path d="M21 21l-4.5-4.5M8 11h6" /></Icon>;
export const IconFit = () => <Icon><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" /></Icon>;
export const IconGrid = () => <Icon><path d="M4 9h16M4 15h16M9 4v16M15 4v16" /></Icon>;
export const IconDownload = () => <Icon><path d="M12 4v11m-5-4l5 5 5-5" /><path d="M4 20h16" /></Icon>;
export const IconUpload = () => <Icon><path d="M12 15V4m-5 4l5-5 5 5" /><path d="M4 20h16" /></Icon>;
export const IconSun = () => <Icon><circle cx="12" cy="12" r="4" /><path d="M12 2v2m0 16v2M2 12h2m16 0h2M4.9 4.9l1.4 1.4m11.4 11.4l1.4 1.4M19.1 4.9l-1.4 1.4M6.3 17.7l-1.4 1.4" /></Icon>;
export const IconMoon = () => <Icon><path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z" /></Icon>;
export const IconHelp = () => <Icon><circle cx="12" cy="12" r="9" /><path d="M9.5 9a2.5 2.5 0 1 1 3.4 2.3c-.8.3-.9 1-.9 1.7" /><path d="M12 17h.01" /></Icon>;
export const IconPlus = () => <Icon><path d="M12 5v14M5 12h14" /></Icon>;
export const IconTrash = () => <Icon><path d="M4 7h16M9 7V4h6v3m-8 0l1 13h8l1-13" /></Icon>;
export const IconCopy = () => <Icon><rect x="9" y="9" width="11" height="11" rx="2" /><path d="M5 15V5a1 1 0 0 1 1-1h9" /></Icon>;
export const IconLock = () => <Icon><rect x="6" y="11" width="12" height="9" rx="2" /><path d="M9 11V8a3 3 0 0 1 6 0v3" /></Icon>;
export const IconUnlock = () => <Icon><rect x="6" y="11" width="12" height="9" rx="2" /><path d="M9 11V8a3 3 0 0 1 5.6-1.5" /></Icon>;
export const IconLayers = () => <Icon><path d="M12 3l9 5-9 5-9-5z" /><path d="M3 13l9 5 9-5" /></Icon>;
export const IconChevron = () => <Icon><path d="M6 9l6 6 6-6" /></Icon>;
export const IconClose = () => <Icon><path d="M6 6l12 12M18 6L6 18" /></Icon>;
export const IconPanel = () => <Icon><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M9 4v16" /></Icon>;
export const IconImage = () => <Icon><rect x="3" y="5" width="18" height="14" rx="2" /><circle cx="9" cy="10" r="1.6" /><path d="M4 18l5-5 3 3 4-4 4 4" /></Icon>;
export const IconCode = () => <Icon><path d="M8 6l-5 6 5 6M16 6l5 6-5 6" /></Icon>;
export const IconAlignLeft = () => <Icon><path d="M4 4v16" /><rect x="7" y="7" width="12" height="4" rx="1" /><rect x="7" y="14" width="7" height="4" rx="1" /></Icon>;
export const IconAlignCenterX = () => <Icon><path d="M12 3v18" /><rect x="6" y="7" width="12" height="4" rx="1" /><rect x="8.5" y="14" width="7" height="4" rx="1" /></Icon>;
export const IconAlignRight = () => <Icon><path d="M20 4v16" /><rect x="5" y="7" width="12" height="4" rx="1" /><rect x="10" y="14" width="7" height="4" rx="1" /></Icon>;
export const IconAlignTop = () => <Icon><path d="M4 4h16" /><rect x="7" y="7" width="4" height="12" rx="1" /><rect x="14" y="7" width="4" height="7" rx="1" /></Icon>;
export const IconAlignCenterY = () => <Icon><path d="M3 12h18" /><rect x="7" y="6" width="4" height="12" rx="1" /><rect x="14" y="8.5" width="4" height="7" rx="1" /></Icon>;
export const IconAlignBottom = () => <Icon><path d="M4 20h16" /><rect x="7" y="5" width="4" height="12" rx="1" /><rect x="14" y="10" width="4" height="7" rx="1" /></Icon>;
export const IconDistributeH = () => <Icon><path d="M4 4v16M20 4v16" /><rect x="9.5" y="8" width="5" height="8" rx="1" /></Icon>;
export const IconDistributeV = () => <Icon><path d="M4 4h16M4 20h16" /><rect x="8" y="9.5" width="8" height="5" rx="1" /></Icon>;
export const IconFront = () => <Icon><rect x="8" y="8" width="12" height="12" rx="2" /><path d="M4 16V6a2 2 0 0 1 2-2h10" /></Icon>;
export const IconBack = () => <Icon><rect x="4" y="4" width="12" height="12" rx="2" /><path d="M20 8v10a2 2 0 0 1-2 2H8" /></Icon>;
export const IconUp = () => <Icon><path d="M12 19V5m-6 6l6-6 6 6" /></Icon>;
export const IconDown = () => <Icon><path d="M12 5v14m-6-6l6 6 6-6" /></Icon>;
export const IconSpark = () => <Icon><path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z" /><path d="M18.5 15.5l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z" /></Icon>;