import { test, expect } from "vitest";
import { parseBook, update, indexBooks, cycle, median } from "./core";
import demo from "./fixtures/demo.json";
const sample = () => parseBook(demo, true);
test("reserve transfer and avoid last", () => {
  const pool = [...indexBooks([sample()]).values()];
  const list = cycle(pool, [], "混合", pool[0].id);
  expect(list[0].id).not.toBe(pool[0].id);
  expect(new Set(list.map((q) => q.id)).size).toBe(16);
  expect(median([100, 1, 5, 7])).toBe(6);
});
test("development cannot enter production", () =>
  expect(() => parseBook(demo)).toThrow());
test("revision required", () => {
  const b = sample();
  b.version++;
  b.groups[0].items[0].choices.A = "abc";
  expect(() => update([sample()], b)).toThrow(/revision/);
  b.groups[0].items[0].revision++;
  expect(update([sample()], b)).toHaveLength(1);
});
test("invalid materials", () => {
  for (const change of [
    (b: typeof demo) => (b.groups[0].items[0].choices.A = "regular"),
    (b: typeof demo) => (b.feedback[0].steps[0].focus = "absent"),
    (b: typeof demo) => (b.groups[0].items[0].key = "X"),
    (b: typeof demo) => (b.groups[0].items[0].id = "dev-2"),
    (b: typeof demo) => (b.groups[0].items[0].stem = b.groups[1].items[0].stem),
  ]) {
    const b = structuredClone(demo);
    change(b);
    expect(() => parseBook(b, true)).toThrow();
  }
});
test.each([6, 7])("part %i documents", (part) => {
  const b = sample(),
    items = b.groups
      .slice(0, 4)
      .map((g, i) => ({
        ...g.items[0],
        gapId: part === 6 ? "q" + (i + 1) : undefined,
        stem: part === 6 ? "" : "What is item " + i + "?",
      }));
  b.groups = [
    {
      id: "doc",
      part: part as 6 | 7,
      items,
      documents:
        part === 6
          ? [
              {
                id: "a",
                text: "First {{q1}} then {{q2}} and {{q3}} or {{q4}}.",
              },
            ]
          : [
              { id: "a", text: "First page" },
              { id: "b", text: "Second page" },
            ],
    },
  ];
  b.feedback = b.feedback.slice(0, 4);
  for (const f of b.feedback)
    f.steps = [
      { focus: "First", why: "a" },
      { focus: part === 6 ? "then" : "Second", why: "b" },
    ];
  expect(parseBook(b, true).groups[0].items).toHaveLength(4);
});

import { catalog, mergeBooks } from "./bundled";
test("published books install once without overwriting local work", () => {
  const released = catalog();
  expect(released.some(b => b.id === "kabosu-p5-pos-001")).toBe(true);
  const installed = mergeBooks([], released, [], false);
  expect(mergeBooks(installed, released, [], false)).toBe(installed);
  const newer = structuredClone(installed[0]);
  newer.version++;
  expect(mergeBooks(installed, [newer], [], true)).toBe(installed);
  const changed = mergeBooks(installed, [newer], [], false);
  expect(mergeBooks(changed, installed, [], false)).toBe(changed);
  expect(changed).toContain(newer);
  const conflict = { ...newer, id: "another" };
  expect(() => mergeBooks(installed, [conflict], [], false)).toThrow();
});

test("reading supplement preserves approval checks and complete passages", () => {
  const book = catalog().find(b => b.id === "kabosu-reading-600-001")!;
  expect(indexBooks([book]).size).toBe(53);
  expect(book.groups.filter(g => g.part === 6)).toHaveLength(4);
  for (const patch of [{ reviewer: "unknown" }, { sourcesChecked: false }, { proofread: false }])
    expect(() => parseBook({ ...book, approval: { ...book.approval, ...patch } })).toThrow();
});
