import { describe, expect, it } from "vitest";
import { rowMenuLabel, splitWarmups } from "./set-table";

describe("rowMenuLabel", () => {
  it("names the row's menu, and keeps its record readable (the visible PR is inside the button)", () => {
    expect(rowMenuLabel({ kind: "PRESCRIBED", ordinal: 1 })).toBe("Série 1 — opções");
    expect(rowMenuLabel({ kind: "EXTRA", ordinal: 1 })).toBe("Série extra 1 — opções");
    expect(rowMenuLabel({ kind: "PRESCRIBED", ordinal: 2, record: true })).toBe("Série 2 — opções · recorde pessoal");
  });
});

describe("splitWarmups", () => {
  it("keeps the program's warm-ups (they fold) apart from the rows the user marked (always shown)", () => {
    const rows = [{ id: "a1" }, { id: "a2", marked: false }, { id: "m", marked: true }];
    expect(splitWarmups(rows)).toEqual({ program: [rows[0], rows[1]], marked: [rows[2]] });
  });
});
