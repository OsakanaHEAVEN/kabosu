import { test, expect } from "vitest";
import {
  parseBook, update, indexBooks, cycle, median,
  readingBatch, readingCount, readingScope, readingTransfer,
} from "./core";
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
  const items = [...indexBooks(installed).values()];
  expect(items).toHaveLength(196);
  const short = items.filter(q => q.group.part === 5);
  expect(short).toHaveLength(180);
  expect(short.every(q => q.basis)).toBe(true);
  expect(items.every(q => q.translation?.trim())).toBe(true);
  expect(items.filter(q => q.heldReason).map(q=>q.id)).toEqual(["K600-P5-0024"]);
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

test("preserve legacy decision basis and hold reason without accepting invalid values", () => {
  const book = sample();
  const q = book.groups[0].items[0];
  q.basis = "意味・語法";
  q.heldReason = "別解の可能性";
  expect(parseBook(book, true).groups[0].items[0]).toMatchObject({
    basis: q.basis, heldReason: q.heldReason,
  });
  for (const invalid of [{ basis: "other" }, { heldReason: " " }]) {
    const copy = structuredClone(book);
    Object.assign(copy.groups[0].items[0], invalid);
    expect(() => parseBook(copy, true)).toThrow();
  }
});

const legacy = () => [...indexBooks(catalog()).values()];
test("F03: fit full passages at the boundary, on repeated cycles and in a skill filter", () => {
  const all = legacy();
  const six = readingScope(all, (q) => q.group.part === 6);
  expect([1, 5, 6, 7, 10, 15, 17, 19].map((n) => readingCount(six, n))).toEqual(
    [4, 4, 4, 8, 8, 16, 16, 20],
  );
  const match = (q: typeof all[number]) => q.id === six[1].id;
  expect(readingScope(all, match).map((q) => q.id)).toEqual(
    six[0].group.items.map((item) => item.id),
  );
  expect(readingScope(all.filter((q) => q.id !== six[2].id), match)).toHaveLength(0);
  expect(readingCount([all[0]], 100)).toBe(100);
});

test("F03: every mixed count agrees with exhaustive whole-group subsets", () => {
  const all = legacy();
  const five = all.filter((q) => q.group.part === 5);
  const six = all.filter((q) => q.group.part === 6);
  const groups = [six.slice(0, 4), [five[0]], six.slice(4, 8), [five[1]]];
  const sums = [0];
  for (const g of groups) sums.push(...sums.map((n) => n + g.length));
  for (let n = 1; n <= 10; n++) {
    const nearest = sums.filter(Boolean).sort((a, b) => Math.abs(a - n) - Math.abs(b - n) || a - b)[0];
    const selected = readingBatch(groups.flat(), n);
    expect(selected).toHaveLength(nearest);
    expect(readingCount(groups.flat(), n)).toBe(nearest);
    for (const group of groups)
      expect([0, group.length]).toContain(group.filter((q) => selected.includes(q)).length);
  }
});

test("F06: never recommend a same-family alternate when another family is available or absent", () => {
  const all = legacy();
  const byId = (id: string) => all.find((q) => q.id === id)!;
  const source = byId("P5-POS-0041");
  const same = byId("P5-POS-0042");
  const alternate = byId("P5-POS-0045");
  expect(readingTransfer([same, alternate], source, new Set())).toBe(alternate);
  expect(readingTransfer([same, alternate], source, new Set([alternate.id]))).toBeUndefined();
  for (const id of ["K600-P5-0014", "K600-P6-0013"])
    expect(readingTransfer(all, byId(id), new Set())).toBeUndefined();
});

test("F06: a transfer requires an entirely unseen eligible passage in the same Part", () => {
  const pool = legacy().filter((q) => q.group.part === 6);
  const source = pool[0];
  const target = pool.slice(4, 8);
  target[2].skillId = source.skillId;
  expect(readingTransfer(target, source, new Set())).toBe(target[2]);
  expect(readingTransfer(target, source, new Set([target[1].id]))).toBeUndefined();
  expect(readingTransfer(target.slice(1), source, new Set())).toBeUndefined();
  expect(readingTransfer(target, { ...source, group: { ...source.group, part: 7 } }, new Set())).toBeUndefined();
});
