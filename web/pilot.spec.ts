import { test, expect } from "@playwright/test";
import { pilot } from "./fixtures/pilot";
import { parseBook } from "./core";
test("Part 5 v2 pilot, missing intent, keys and completed sentence", () => {
  const data = pilot(5);
  expect(parseBook(data, true).groups).toHaveLength(10);
  expect(() => parseBook(data)).toThrow();
  for (const field of ["intent", "familyId", "translation", "completed"]) {
    const bad = structuredClone(data);
    Reflect.deleteProperty(bad.groups[0].items[0], field);
    expect(() => parseBook(bad, true)).toThrow();
  }
});
test("local audio pilot: ten trials and persistence", async ({ page: p }) => {
  test.skip(!process.env.KABOSU_PILOT);
  test.setTimeout(150000);
  await p.goto("/?demo");
  await p
    .locator("footer input")
    .first()
    .setInputFiles(process.env.KABOSU_PILOT!);
  await expect(p.locator("#notice")).toContainText("取込完了");
  await p.getByText("Part 2　応答問題").click();
  await p.getByText("音声を開始").click();
  for (let i = 0; i < 10; i++) {
    await expect(p.locator("dialog").getByText("回答待ち")).toBeVisible({
      timeout: 16000,
    });
    await p.keyboard.press(i === 1 ? "Space" : "1");
    await expect(p.locator("dialog")).not.toContainText("回答待ち");
  }
  await expect(p.locator("dialog")).toContainText("全編 10 / 10");
  await p.reload();
  await p.getByText("全体", { exact: true }).click();
  await expect(p.locator("dialog")).toContainText("保留1");
});

test("ten Part 5 v2 items enter normal study; viewed item isn't fresh", async ({
  page: p,
}) => {
  await p.goto("/?demo");
  const data = pilot(5);
  await p
    .locator("footer input")
    .first()
    .setInputFiles({
      name: "practice.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(data)),
    });
  await expect(p.locator("#fresh")).toHaveText("26");
  await p.getByRole("button", { name: /動詞.*0 \/ 6/ }).click();
  await p.getByRole("button", { name: "動詞 001–006" }).click();
  await p.getByRole("button", { name: "001 未回答" }).click();
  await p.keyboard.press("Escape");
  await expect(p.getByLabel("001 未回答")).toBeFocused();
  await p.keyboard.press("Escape");
  await expect(p.locator("#fresh")).toHaveText("5");
  await p.reload();
  await expect(p.locator("#fresh")).toHaveText("5");
  await p.getByText("通常演習　Enter", { exact: true }).click();
  await expect(p.locator(".question")).not.toContainText("The list");
});
