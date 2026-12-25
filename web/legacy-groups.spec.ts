import { expect, test, type Page } from "@playwright/test";
import reading from "./materials/reading-600-001.json" with { type: "json" };

const button = (p: Page, name: string) =>
  p.getByRole("button", { name, exact: true });

async function loadReading(p: Page, alternate = false) {
  await p.goto("/");
  const book = structuredClone(reading);
  if (alternate) {
    book.groups = book.groups.filter((g) => g.part === 6).slice(0, 2);
    const ids = new Set(book.groups.flatMap((g) => g.items.map((q) => q.id)));
    book.feedback = book.feedback.filter((f) => ids.has(f.id));
    for (const group of book.groups) {
      const item = group.items[2];
      item.skillId = "test-skill";
      item.familyId = "test-" + group.id;
    }
  }
  await p.getByLabel("教材追加", { exact: true }).setInputFiles({
    name: "reading.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(book)),
  });
  await expect(p.locator("#notice")).toContainText("取込完了");
  await button(p, "Part 6").click();
  await p.locator(".conditions-toggle").click();
}

async function respond(p: Page, key = "1") {
  await expect(p.locator(".quiz")).toBeVisible();
  await p.waitForTimeout(120);
  await p.keyboard.press(key);
}

const session = (p: Page) =>
  p.evaluate(
    () =>
      new Promise<{
        slots: { id: string; visit: string; deferred?: boolean }[];
      }>((resolve, reject) => {
        const db = indexedDB.open("kabosu-pc");
        db.onerror = () => reject(db.error);
        db.onsuccess = () => {
          const req = db.result
            .transaction("data")
            .objectStore("data")
            .get("run");
          req.onsuccess = () => {
            db.result.close();
            resolve(req.result);
          };
          req.onerror = () => reject(req.error);
        };
      }),
  );

test("F03: 10 requests 8 questions, hold and reload stay inside the first passage", async ({
  page: p,
}) => {
  await loadReading(p);
  await expect(p.locator("#set-summary")).toContainText("実施 8 問");
  await p.locator(".launch .primary").click();
  await expect(p.locator(".progress")).toContainText("1 / 8");
  const before = (await session(p)).slots;
  expect(before).toHaveLength(8);
  for (const offset of [0, 4])
    expect(
      new Set(before.slice(offset, offset + 4).map((s) => s.visit)).size,
    ).toBe(1);
  expect(before[0].visit).not.toBe(before[4].visit);
  await respond(p, "Space");
  await expect(p.locator("#feedback")).toBeEmpty();
  const shifted = (await session(p)).slots;
  expect(shifted[3].id).toEqual(before[0].id);
  expect(shifted[3].deferred).toBe(true);
  expect(shifted.slice(4)).toEqual(before.slice(4));
  await respond(p);
  await expect(p.locator(".progress")).toContainText("2 / 8");
  await expect(p.locator(".correct, .error")).toHaveCount(0);
  await p.keyboard.press("Escape");
  await expect(p.getByText("ここまでの結果")).toHaveCount(0);
  await p.reload();
  await p.getByRole("button", { name: /続きから/ }).click();
  await expect(p.locator(".progress")).toContainText("2 / 8");
  for (const pos of [3, 4]) {
    await respond(p);
    await expect(p.locator(".progress")).toContainText(pos + " / 8");
  }
  await expect(p.locator(".progress")).toContainText("保留再挑戦");
  await respond(p, "Space");
  await expect(p.locator(".progress")).toContainText("5 / 8");
  expect((await session(p)).slots[4].visit).toBe(before[4].visit);
});

test("F03: a skill filter and exam mode keep all four adjacent blanks", async ({
  page: p,
}) => {
  await loadReading(p);
  await p.locator("#strategy").selectOption("分野指定");
  await p.locator("#skill").selectOption("P6G-01");
  await p.locator("#count").fill("1");
  await expect(p.locator("#set-summary")).toContainText("実施 4 問");
  await button(p, "実戦演習").click();
  await expect(p.locator(".progress")).toContainText("1 / 4");
  for (let i = 0; i < 4; i++) await respond(p);
  await p.getByRole("button", { name: /採点する/ }).click();
  await expect(p.locator(".slots button")).toHaveCount(4);
  await p.locator(".slots button").first().click();
  await expect(p.locator("main")).toContainText("未見の類題なし");
});

test("F03/F06: a suitable unseen transfer is a complete passage and names its target after grading", async ({
  page: p,
}) => {
  await loadReading(p, true);
  await p.locator("#count").fill("4");
  await p.locator(".launch .primary").click();
  for (let i = 0; i < 4; i++) await respond(p);
  await p.locator(".slots button").nth(2).click();
  await button(p, "別の資料で確認").click();
  await expect(p.locator(".progress")).toContainText("類題 1 / 4");
  await expect(p.locator("main")).not.toContainText("確認対象");
  await expect(p.locator("main")).not.toContainText("test-skill");
  for (let i = 0; i < 4; i++) await respond(p);
  await expect(p.locator(".results")).toContainText("確認対象 3問目");
  await button(p, "元の結果へ").click();
  await expect(p.locator(".results")).toContainText("通常 結果");
});

test("F06: a single-family pool never offers a false transfer", async ({
  page: p,
}) => {
  await p.goto("/?demo");
  await p.locator(".conditions-toggle").click();
  await p.locator("#count").fill("1");
  await p.locator(".launch .primary").click();
  await respond(p);
  await p.locator(".slots button").first().click();
  await expect(p.locator("main")).toContainText("未見の類題なし");
  await expect(button(p, "別の1問")).toHaveCount(0);
});
