import { describe, expect, it } from "vitest";
import { parseExpectedRevision } from "@doodle/contracts";

describe("revision contract", () => {
  it("accepts a current revision", () => {
    expect(parseExpectedRevision(2)).toEqual({ success: true, revision: 2 });
  });

  it("rejects a negative revision", () => {
    expect(parseExpectedRevision(-1)).toMatchObject({ success: false });
  });
});
