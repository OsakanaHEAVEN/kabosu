import { expect, test } from "@playwright/test";
import demo from "./fixtures/demo.json" with { type: "json" };

test("F05: legacy Reading separates three mistakes, a hold and a flagged correct answer", async ({
  page: p,
}) => {
  await p.goto("/?demo");
  const book = structuredClone(demo);
  book.version++;
  // Supply distinct translations so a stale details panel cannot pass on the next item.
  const translation = (id: string) => "訳の確認用 " + id;
  const items = book.groups.flatMap((g) => g.items);
  for (const q of items) {
    q.revision++;
    Object.assign(q, { translation: translation(q.id), basis: "構造" });
  }
  await p.getByLabel("教材追加", { exact: true }).setInputFiles({
    name: "demo.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(book)),
  });
  await expect(p.locator("#notice")).toContainText("取込完了");

  const click = async (name: string) => {
    const button = p.getByRole("button", { name, exact: true });
    await expect(button).toBeVisible();
    await button.click();
  };
  await p.locator(".conditions-toggle").click();
  await p.locator("#count").fill("5");
  await click("実戦演習");
  const order: string[] = [];
  for (let i = 0; i < 5; i++) {
    await expect(p.locator(".progress")).toContainText(`${i + 1} / 5`);
    const line = await p.locator(".question").innerText();
    const q = items.find((v) => v.stem.replace("{{gap}}", "_______") === line)!;
    order.push(q.id);
    await p.waitForTimeout(115); // keyboard repeat guard
    if (i === 4) {
      await p.keyboard.press("Space");
      await expect(p.locator(".progress")).toContainText("保留再挑戦");
      await p.waitForTimeout(115);
      await p.keyboard.press("Space");
    } else {
      if (i === 1) await p.keyboard.press("f");
      const key = "ABCD".indexOf(q.key);
      await p.keyboard.press(String(1 + (i === 1 ? key : (key + 1) % 4)));
    }
  }
  await p.getByRole("button", { name: /採点する/ }).click();
  await expect(p.locator(".slots button")).toHaveText([
    "1 ×",
    "2 ✓",
    "3 ×",
    "4 ×",
    "5 −",
  ]);
  await p.getByRole("button", { name: /復習 5問/ }).click();
  const check = async (index: number, position: number, total = 3) => {
    await expect(p.locator(".review .tools")).toContainText(
      `復習 ${position} / ${total} 手がかり 1 /`,
    );
    await expect(p.locator("main")).toHaveAttribute(
      "data-review",
      order[index],
    );
  };
  const checkDetails = async (id: string) => {
    const f = book.feedback.find((entry) => entry.id === id)!;
    const reasons = p
      .locator(".review details")
      .filter({ hasText: "全選択肢の理由" });
    await expect(reasons.locator("summary")).toContainText("構造");
    await expect(reasons.locator("p").first()).toBeHidden();
    await reasons.locator("summary").click();
    await expect(reasons.locator("p").first()).toBeVisible();
    const wrong: Record<string, string | undefined> = f.wrong;
    await expect(reasons.locator("p")).toHaveText([
      ...[..."ABCD"].map((k) => `(${k}) ${wrong[k] ?? f.summary}`),
      f.transfer,
    ]);
    const caption = p.locator(".review summary").filter({ hasText: /^訳$/ });
    await caption.click();
    await expect(p.getByText(translation(id), { exact: true })).toBeVisible();
  };
  await check(0, 1, 5);
  await p.keyboard.press("ArrowRight");
  await p.keyboard.press("ArrowRight");
  await check(3, 3, 5);
  await p.keyboard.press("Escape");
  await click("誤答のみ 3問");
  await check(0, 1);
  await checkDetails(order[0]);
  await p.keyboard.press("ArrowLeft");
  await check(0, 1);
  await p.keyboard.press("ArrowDown");
  await expect(p.locator(".review .tools")).toContainText("手がかり 2 /");
  await p.keyboard.press("ArrowRight");
  await check(2, 2);
  await p.keyboard.press("ArrowRight");
  await check(3, 3);
  await checkDetails(order[3]);
  await p.keyboard.press("ArrowRight");
  await check(3, 3);
  await p.keyboard.press("ArrowLeft");
  await check(2, 2);
  await click("← 前の問題");
  await check(0, 1);
  await click("次の問題 →");
  await check(2, 2);
  await click("次の問題 →");
  await check(3, 3);
  await p.keyboard.press("Escape");
  await click("保留のみ 1問");
  await check(4, 1, 1);
  await expect(p.locator(".review section")).toContainText("選択 保留");
  await p.keyboard.press("ArrowRight");
  await check(4, 1, 1);
  await p.keyboard.press("Escape");
  await click("保存のみ 1問");
  await check(1, 1, 1);
  await expect(p.locator(".review .missed")).toHaveCount(0);
});
