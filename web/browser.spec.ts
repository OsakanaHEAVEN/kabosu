import { test, expect, type Page } from "@playwright/test";
import demo from "./fixtures/demo.json" with { type: "json" };
function pack(n = 16) {
  return {
    id: "pack",
    version: 1,
    status: "approved",
    approval: {
      editor: "test",
      reviewer: "Muse",
      version: 1,
      unique: true,
      sourcesChecked: true,
      proofread: true,
    },
    groups: Array.from({ length: n }, (_, i) => {
      const id = "item" + i,
        g = demo.groups[i % 16];
      return {
        ...g,
        id,
        items: [{ ...g.items[0], id, stem: i + " " + g.items[0].stem }],
      };
    }),
    feedback: Array.from({ length: n }, (_, i) => ({
      ...demo.feedback[i % 16],
      id: "item" + i,
    })),
  };
}
const file = (o: unknown) => ({
  name: "test.json",
  mimeType: "application/json",
  buffer: Buffer.from(JSON.stringify(o)),
});
const upload = (p: Page, o: unknown) =>
  p.locator("input[type=file]").first().setInputFiles(file(o));
const press = (p: Page, k: string) => p.keyboard.press(k);
const pos = (p: Page, n: number) =>
  expect(p.locator("main b").first()).toContainText("　" + n + " /");
const ready = async (p: Page) => {
  await p.waitForTimeout(115);
};
const click = (p: Page, s: string) =>
  p.getByRole("button", { name: s }).first().click();
test("feedback, reload, review and transfer", async ({ page: p }) => {
  await p.goto("/?demo");
  // The base demo is one family. This test needs an actual transfer candidate.
  const distinct = structuredClone(demo);
  distinct.version++;
  for (const { items } of distinct.groups) {
    items[0].familyId = items[0].id;
    items[0].revision++;
  }
  await upload(p, distinct);
  await expect(p.locator("#notice")).toContainText("取込完了");
  await click(p,"条件");
  await p.locator(".count-10").click();
  await click(p, "通常演習");
  await pos(p, 1);
  await p.evaluate(() => {
    const w = window as any;
    w.measures = [];
    let t = 0;
    new MutationObserver(() => {
      if (document.querySelector("#feedback")?.textContent) {
        if (!t) t = performance.now();
      } else if (t) {
        w.measures.push(performance.now() - t);
        t = 0;
      }
    }).observe(document.querySelector("main")!, {
      subtree: true,
      childList: true,
    });
  });
  for (let i = 0; i < 3; i++) {
    await ready(p);
    const line = await p.locator(".question").innerText();
    const q = demo.groups
      .flatMap((g) => g.items)
      .find((v) => v.stem.replace("{{gap}}", "_______") === line)!;
    const k = i === 2 ? "Space" : String(1 + (("ABCD".indexOf(q.key) + i) % 4));
    await p.keyboard.down(k);
    await p.keyboard.down(k);
    await press(p, k === "4" ? "3" : "4");
    console.log(k, q.key, await p.locator("#feedback").textContent());
    if (i !== 2) await expect(p.locator(".correct")).toHaveCount(1);
    else await expect(p.locator("#feedback")).toContainText("最後");
    await pos(p, Math.min(i + 2, 3));
    if (i === 2) await expect(p.locator("#feedback")).toBeEmpty();
    await p.keyboard.down(k);
    await p.keyboard.up(k);
    await ready(p);
    await pos(p, Math.min(i + 2, 3));
    if (i === 2) await expect(p.locator("#feedback")).toBeEmpty();
  }
  const times: number[] = await p.evaluate(() => (window as any).measures);
  console.log("feedback ms", times);
  expect(times.length).toBe(3);
  times.forEach((v, i) =>
    expect(Math.abs(v - [250, 900, 150][i])).toBeLessThan(60),
  );
  await p.reload();
  await click(p, "続き");
  await pos(p, 3);
  await press(p, "f");
  for (let i = 3; i <= 10; i++) {
    await pos(p, i);
    await ready(p);
    await press(p, "Numpad2");
  }
  await click(p, "誤答・");
  await expect(p.locator("section")).toContainText("選んだ語");
  await press(p, "Space");
  await press(p, "ArrowDown");
  await expect(p.locator("main")).toContainText("次の初見");
  await click(p, "別の1問");
  await ready(p);
  await press(p, "1");
  await click(p, "元の結果");
  await click(p, "ホーム");
  await click(p, "学習記録");
  await expect(p.locator("main")).toContainText("/ 10 正解");
  await p.locator(".record-link").first().click();
  await expect(p.locator(".review .letter")).toHaveText(["(A)","(B)","(C)","(D)"]);
});
test("100 keyboard answers, exhausted pool, backup and updates", async ({
  page: p,
  browser,
}) => {
  await p.goto("/");
  const invalid = structuredClone(pack());
  Reflect.deleteProperty(invalid.feedback[0].wrong, "A");
  await upload(p, invalid);
  await expect(p.locator("#notice")).toContainText("誤答");
  await upload(p, pack());
  await expect(p.locator("#notice")).toContainText("取込完了");
  await click(p,"条件");
  await p.locator("#count").fill("100");
  await p.locator("summary").click();
  for (const input of await p.locator("details input[type=number]").all()) {
    await input.fill("0");
    await input.press("Tab");
  }
  await p.locator("summary").click();
  await click(p, "通常演習");
  for (let i = 1; i <= 100; i++) {
    await pos(p, i);
    await ready(p);
    await press(p, String(1 + (i % 4)));
  }
  await click(p, "ホーム");
  await expect(p.locator("main")).toContainText("未見 0 問");
  await p.getByText("設定・教材情報", { exact: true }).click();
  const download = p.waitForEvent("download");
  await click(p, "履歴を書き出す");
  const path = await (await download).path();
  const other = await browser.newPage();
  await other.goto(p.url());
  await upload(other, pack());
  for (let i = 0; i < 2; i++) {
    await other.locator("input[type=file]").last().setInputFiles(path);
    await expect(other.locator("main")).toContainText("/ 84 正解");
  }
  const updated = pack(17);
  updated.version = updated.approval.version = 2;
  await upload(other, updated);
  await expect(other.locator("main")).toContainText("未見 1 問");
  await expect(other.locator("main")).toContainText("/ 84 正解");
  await other.close();
  await p.bringToFront();
  await p.getByRole("button", { name: /通常演習/ }).focus();
  await press(p, "Enter");
  await pos(p, 1);
});
test("10k exam latency and correction", async ({ page: p, browser }) => {
  await p.goto("/");
  const data = pack(10000),
    t = Date.now();
  await upload(p, data);
  await expect(p.locator("main")).toContainText("未見 10000 問", {
    timeout: 30000,
  });
  console.log(browser.version(), "10k import ms", Date.now() - t);
  await click(p,"条件");
  await p.locator("#count").fill("100");
  await click(p, "実戦");
  await p.evaluate(() => {
    const w = window as any;
    w.samples = [];
    document.addEventListener(
      "keydown",
      (e) => {
        const t = performance.now();
        requestAnimationFrame(() => w.samples.push(performance.now() - t));
      },
      true,
    );
  });
  for (let i = 1; i <= 100; i++) {
    await pos(p, i);
    await ready(p);
    await press(p, "1");
  }
  await expect(p.locator("h2")).toContainText("回答を確認");
  await ready(p);
  const samples: number[] = await p.evaluate(() => (window as any).samples);
  samples.sort((a, b) => a - b);
  console.log("key to next frame ms", samples.length, samples[49], samples[94]);
  expect(samples[94]).toBeLessThan(100);
  await p.locator("nav button").first().click();
  await ready(p);
  await press(p, "2");
  await click(p, "採点");
  await expect(p.locator(".grid button")).toHaveCount(100);
});

test("static build offline and pause during feedback", async ({ page: p }) => {
  await p.goto("http://127.0.0.1:5190/?demo");
  await upload(p, demo);
  await expect(p.locator("#notice")).toContainText("対象外");
  await upload(p, pack());
  await expect(p.locator("#notice")).toContainText("取込完了");
  await p.context().setOffline(true);
  await click(p, "通常演習");
  await ready(p);
  await press(p, "1");
  await press(p, "Escape");
  await click(p, "続き");
  await pos(p, 2);
  await ready(p);
  await press(p, "Escape");
  await click(p, "ここまでの結果");
  await expect(p.locator(".grid button")).toHaveCount(1);
});

test("stop, logo, browser back and ungraded exam recovery", async ({
  page: p,
}) => {
  await p.goto("/?demo");
  await click(p, "通常演習");
  await ready(p);
  await p.goBack();
  await click(p, "セットを中止");
  await p.reload();
  await click(p, "実戦演習");
  await ready(p);
  await press(p, "Shift+F");
  await press(p, "a");
  await pos(p, 2);
  await press(p, "Escape");
  await click(p, "セットを中止");
  await click(p, "続きに戻る");
  await click(p, "続きから");
  await pos(p, 2);
  await press(p, "Escape");
  await p.locator("#logo").click();
  await click(p, "破棄してホームへ");
  await p.reload();
  await expect(p.locator(".home")).toBeVisible();
});

test("one review per ID, even for flagged, deferred and repeated questions", async ({
  page: p,
}) => {
  await p.goto("/");
  await upload(p, pack(1));
  await click(p,"条件");
  await p.locator(".count-10").click();
  await click(p, "実戦演習");
  await ready(p);
  await press(p, "Shift+F");
  await press(p, "Space");
  await expect(p.locator("#feedback")).toBeEmpty();
  for (let i = 1; i <= 10; i++) {
    await pos(p, i);
    await ready(p);
    if (i === 10)
      await expect(p.locator(".progress")).toContainText("保留再挑戦");
    await press(p, i === 10 ? "Space" : "b");
  }
  await expect(p.locator("main")).toContainText("2 (B)");
  await expect(p.locator("main")).toContainText("保留 ★");
  await click(p, "採点");
  await expect(p.locator(".slots button")).toHaveCount(10);
  await click(p, "復習 1問");
  await expect(p.locator(".tools")).toContainText("復習 1 / 1");
  for (let i = 0; i < 6 && (await p.locator(".review").count()); i++)
    await press(p, "Space");
  await expect(p.locator(".results")).toBeVisible();
});

test("per-question clock, pause, next question and deferred time", async ({ page: p }) => {
  await p.goto("/?demo");
  await p.getByRole("button", { name: "Part 5", exact: true }).click();
  await expect(p.locator("#count")).toHaveValue("10");
  await click(p,"条件");
  await p.locator(".count-5").click();
  await p.locator("#goal").fill("1");
  await click(p, "通常演習");
  const clock = p.locator(".clock");
  await expect(clock).toHaveText("00:00 / 00:01");
  await expect(clock).toHaveClass(/over/);
  await press(p, "Escape");
  await expect(p.locator(".break")).toBeVisible();
  await p.waitForTimeout(2200);
  await p.reload();
  await click(p, "続きから");
  await expect(clock).toHaveText(/超過 00:0[12] \/ 00:01/);
  const keyFor = async () => {
    const line = await p.locator(".question").innerText();
    const q = demo.groups.flatMap((g) => g.items)
      .find((v) => v.stem.replace("{{gap}}", "_______") === line)!;
    return "ABCD".indexOf(q.key);
  };
  await ready(p);
  await press(p, String(1 + await keyFor()));
  await pos(p, 2);
  await expect(clock).toHaveText("00:00 / 00:01");
  await expect(clock).toHaveClass(/over/);
  await press(p, String(1 + ((await keyFor() + 1) % 4)));
  await pos(p, 3);
  await expect(clock).toHaveText("00:00 / 00:01");
  await expect(clock).toHaveClass(/over/);
  await press(p, "Space");
  await expect(p.locator("#feedback")).toBeEmpty();
  for (const n of [3, 4]) {
    await pos(p, n);
    await expect(clock).toHaveText("00:00 / 00:01");
    await ready(p);
    await press(p, "1");
  }
  await pos(p, 5);
  await expect(p.locator(".progress")).toContainText("保留再挑戦");
  await expect(clock).toHaveClass(/over/);
  await ready(p);
  await press(p, "1");
  await expect(p.locator(".results")).toBeVisible();
});

test("direct question count, presets, optional goal and persistence", async ({ page: p }) => {
  await p.goto("/?demo");
  const count = p.locator("#count");
  const goal = p.locator("#goal");
  await expect(count).toHaveValue("10");
  await click(p,"条件");
  await p.locator(".count-0").click();
  await expect(count).toHaveValue("");
  await expect(p.locator(".count-0")).toHaveAttribute("aria-pressed", "true");
  await p.locator(".count-30").click();
  await expect(count).toHaveValue("30");
  await count.fill("7");
  await goal.fill("20");
  await goal.fill("");
  await p.reload();
  await expect(count).toHaveValue("7");
  await expect(goal).toHaveValue("");
  await click(p,"条件");
  await count.fill("0");
  await click(p, "通常演習");
  await expect(p.locator(".home")).toBeVisible();
  await count.fill("7");
  await click(p, "通常演習");
  await expect(p.locator(".progress")).toContainText("1 / 7");
  await expect(p.locator(".clock")).toHaveText("00:00");
  await expect(p.locator(".clock")).toHaveText("00:01");
  await expect(p.locator(".clock")).not.toHaveClass(/over/);
});

test("reset learning status from settings", async ({ page: p }) => {
  await p.goto("/?demo");
  await click(p, "通常演習");
  await ready(p);
  await press(p, "1");
  await press(p, "Escape");
  await click(p, "セットを中止");
  await p.locator("summary").click();
  await expect(p.locator("details")).toContainText("/ 1 正解");

  p.once("dialog", (dialog) => dialog.dismiss());
  await click(p, "学習状況をリセット");
  await expect(p.locator("details")).toContainText("/ 1 正解");

  const reset = p.getByRole("button", { name: "学習状況をリセット" });
  const box = await reset.boundingBox();
  const mainBox = await p.locator("main").boundingBox();
  expect(box!.x + box!.width).toBeGreaterThan(mainBox!.x + mainBox!.width - 2);

  p.once("dialog", (dialog) => dialog.accept());
  await reset.click();
  await expect(p.locator("#notice")).toContainText("学習状況をリセットしました");
  await expect(p.locator("details")).toContainText("記録なし");
  await expect(p.locator("main")).toContainText("未見 16 問");
  await p.reload();
  await expect(p.locator("main")).toContainText("未見 16 問");
});

test("export all results as markdown", async ({ page: p }) => {
  await p.goto("/?demo");
  await click(p,"条件");
  await p.locator(".count-5").click();
  await click(p, "通常演習");
  for (let i = 1; i <= 5; i++) {
    await pos(p, i);
    await ready(p);
    await press(p, "1");
  }
  await expect(p.locator(".results")).toBeVisible();
  const downloadPromise = p.waitForEvent("download");
  await click(p, "この結果をエクスポート");
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/^kabosu-result-\d+\.md$/);
  const stream = await download.createReadStream();
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(chunk as Buffer);
  const text = Buffer.concat(chunks).toString("utf8");
  expect(text).toContain("# kabosu 通常 結果");
  expect(text.match(/^## \d+\./gm)).toHaveLength(5);
  expect(text).toContain("回答時間:");
  expect(text).toMatch(/✓ 正解|× 誤答/);
  expect(text).toContain("**解説:**");
});
