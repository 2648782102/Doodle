export type Actor = "human" | "ai";

export interface Point {
  x: number;
  y: number;
}

export type ItemType = "note" | "rect" | "ellipse" | "line" | "stroke";

export interface BoardItem {
  id: string;
  type: ItemType;
  x: number;
  y: number;
  w: number;
  h: number;
  text: string;
  color: string;
  author: Actor;
  createdAt: number;
  updatedAt: number;
  points?: Point[];
}

export interface BoardState {
  id: string;
  revision: number;
  items: Record<string, BoardItem>;
  updatedAt: number;
}

export type BoardCommand =
  | {
      type: "item.add";
      actor: Actor;
      item: Omit<BoardItem, "id" | "createdAt" | "updatedAt" | "author"> & { id?: string };
    }
  | {
      type: "item.update";
      actor: Actor;
      id: string;
      patch: Partial<Pick<BoardItem, "x" | "y" | "w" | "h" | "text" | "color">>;
    }
  | {
      type: "item.remove";
      actor: Actor;
      ids: string[];
    };
