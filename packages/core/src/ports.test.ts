import { describe, expect, it } from "vitest";
import type { BoardItem } from "./types.js";
import { findNearestPort, getPorts, portPoint, routeEdge } from "./ports.js";

const node = (id: string, x: number, y: number): BoardItem => ({
  id,
  type: "class",
  x,
  y,
  w: 200,
  h: 96,
  text: id,
  color: "#fff",
  author: "ai",
  createdAt: 1,
  updatedAt: 1,
});

describe("ports and routing", () => {
  it("resolves port points by side", () => {
    expect(portPoint(node("a", 0, 0), "right")).toEqual({ x: 200, y: 48 });
  });

  it("finds nearest port within threshold", () => {
    const hit = findNearestPort({ a: node("a", 0, 0) }, { x: 198, y: 48 });
    expect(hit?.port.id).toBe("right");
  });

  it("routes edges orthogonally", () => {
    expect(routeEdge({ x: 0, y: 0 }, { x: 100, y: 40 }, "orthogonal")).toEqual([
      { x: 0, y: 0 },
      { x: 50, y: 0 },
      { x: 50, y: 40 },
      { x: 100, y: 40 },
    ]);
  });

  it("exposes UML ports per shape", () => {
    expect(getPorts(node("a", 0, 0)).map((port) => port.id)).toContain("top");
  });

  it("uses semantic ports for UML components and packages", () => {
    const component: BoardItem = { ...node("c", 0, 0), type: "component" };
    const pkg: BoardItem = { ...node("p", 0, 0), type: "package" };
    expect(getPorts(component).map((port) => port.kind)).toEqual(["provided", "required"]);
    expect(getPorts(pkg).map((port) => port.kind)).toEqual(["dependency"]);
  });
});
