import { test, expect, type Page } from "@playwright/test";
import demo from "./fixtures/demo.json" with { type: "json" };
const upload = (p: Page, data: unknown) =>
  p
    .locator("input[type=file]")
    .first()
    .setInputFiles({
      name: "fixture.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(data)),
    });
const click = (p: Page, name: string) =>
  p.getByRole("button", { name, exact: true }).click();
const mapQuestion = (p: Page, number: string) =>
  p.getByRole("button", { name: new RegExp(`\\b${number} 未回答$`) });
test("stable addresses, first exposure, disclosure and return", async ({
  page: p,
}) => {
  await p.goto("/");
  const groups = Array.from({ length: 63 }, (_, i) => ({
    ...demo.groups[0],
    id: "g" + i,
    items: [
      {
        ...demo.groups[0].items[0],
        id: "q" + i,
        stem: i + " " + demo.groups[0].items[0].stem,
      },
    ],
  }));
  await upload(p, {
    id: "slot",
    version: 1,
    status: "approved",
    approval: {
      editor: "test",
      reviewer: "Muse",
      unique: true,
      proofread: true,
      version: 1,
      sourcesChecked: true,
    },
    groups,
    feedback: groups.map((g, i) => ({ ...demo.feedback[0], id: "q" + i })),
  });
  const mini = p.locator(".district-title").last();
  await expect(p.locator(".cell")).toHaveCount(63);
  await mini.click();
  await expect(p.locator(".cell")).toHaveCount(63);
  await mapQuestion(p, "037").click();
  await expect(p.locator(".map-detail")).not.toContainText(
    demo.feedback[0].summary,
  );
  await click(p, "わからない");
  await expect(p.locator(".map-detail")).toContainText(
    demo.feedback[0].summary,
  );
  await p.keyboard.press("ArrowRight");
  await p.keyboard.press("ArrowRight");
  await expect(p.locator(".map-detail")).not.toContainText(
    demo.feedback[0].summary,
  );
  await p.keyboard.press("Escape");
  await expect(p.getByLabel("037 未回答")).toBeFocused();
  await expect(p.locator(".recent")).toHaveAccessibleName(/\b039\b/);
  await mapQuestion(p, "050").click();
  await p.keyboard.press("ArrowRight");
  await expect(p.locator(".map-detail")).toContainText("051");
  await p.goBack();
  await expect(p.getByLabel("050 未回答")).toBeFocused();
  await p.goBack();
  await expect(mini).toBeFocused();
  await p.reload();
  await expect(p.locator("#fresh")).toHaveText("58");
  await expect(p.locator(".cell")).toHaveCount(63);
  const box = await p.locator(".cell").first().boundingBox();
  await click(p, "誤答のみ");
  await expect(p.locator(".cell:enabled")).toHaveCount(0);
  await expect(p.locator(".cell")).toHaveCount(63);
  await expect(p.locator(".map-layout")).toBeHidden();
  await expect(p.locator(".map-empty")).toContainText("誤答はまだありません");
  await click(p, "全問へ戻る");
  expect(await p.locator(".cell").first().boundingBox()).toEqual(box);
  await click(p, "選択");
  await mapQuestion(p, "001").click();

  await mapQuestion(p, "026").click();
  await expect(p.locator(".picked[aria-pressed=true]")).toHaveCount(2);
  p.once("dialog", (d) => d.accept());
  const download = p.waitForEvent("download");
  await click(p, "Markdown 出力 2件");
  const { readFileSync } = await import("node:fs");
  const md = readFileSync(await (await download).path(), "utf8");
  expect(md).toContain("026");
  expect(md).not.toContain("002");
  expect(md).not.toContain(demo.feedback[0].summary);
});
function sound() {
  const b = Buffer.alloc(44 + 16000);
  b.write("RIFF");
  b.writeUInt32LE(b.length - 8, 4);
  b.write("WAVEfmt ", 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(8000, 24);
  b.writeUInt32LE(16000, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write("data", 36);
  b.writeUInt32LE(16000, 40);
  return "data:audio/wav;base64," + b.toString("base64");
}
test("audio selection change and pause, no text leakage", async ({
  page: p,
}) => {
  await p.goto("/?demo");
  const q = {
    id: "aud",
    skillId: "skill",
    revision: 1,
    familyId: "fam",
    stem: "SECRET",
    intent: "test",
    key: "B",
    choices: { A: "one", B: "two", C: "three" },
    translation: { Q: "語", A: "一", B: "二", C: "三" },
    audio: {
      id: "audio",
      version: 1,
      Q: [0, 100],
      A: [100, 300],
      B: [300, 600],
      C: [600, 995],
      src: sound(),
    },
  };
  await upload(p, {
    id: "listening",
    version: 1,
    status: "development",
    schemaVersion: 2,
    part: 2,
    groups: [{ id: "grp", part: 2, items: [q] }],
    feedback: [
      {
        id: q.id,
        summary: "summary",
        steps: [
          { focus: "a", why: "b" },
          { focus: "b", why: "c" },
        ],
        wrong: { A: "no", C: "no" },
        transfer: "next",
      },
    ],
  });
  await click(p, "Part 2");
  await click(p, "通常演習　Enter");
  await expect(p.locator("dialog")).not.toContainText("SECRET");
  await click(p, "(A)");
  await p.keyboard.press("Escape");
  await click(p, "再開　Enter");
  await click(p, "(B)");
  await p.keyboard.press("4");
  await expect(p.locator("dialog")).toContainText("正解 1 / 1");
  expect((await recordsOf(p)).audio[0].wait).toBeGreaterThanOrEqual(800);
  await click(p, "ホーム");
  await expect(p.locator("#fresh")).toHaveText("0");
  await click(p, "すべて");
  await expect(p.locator("#fresh")).toHaveText("16");
});

import { pilot } from "./fixtures/pilot";
test("reject overlapping audio; abort and retry one transaction without double grading", async ({
  page: p,
}) => {
  await p.goto("/?demo");
  const errors: string[] = [];
  p.on("pageerror", (err) => errors.push(err.message));
  const data = pilot(2, sound());
  const broken = structuredClone(data);
  const item = broken.groups[0].items[0];
  if ("audio" in item) item.audio.A = [50, 300];
  await upload(p, broken);
  await expect(p.locator("#notice")).toContainText("重複");
  await expect(p.locator(".voice")).toHaveCount(0);
  await upload(p, data);
  await click(p, "Part 2");
  await p.locator(".conditions-toggle").click();
  await p.getByLabel("音声問題数").fill("1");
  await click(p, "通常演習　Enter");
  await expect(p.locator("dialog")).toContainText("回答待ち");
  await p.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (value, key) {
      const req = put.call(this, value, key);
      if (key === "records" && value.audio.length) {
        IDBObjectStore.prototype.put = put;
        this.transaction.abort();
      }
      return req;
    };
  });
  await p.keyboard.press("1");
  await p.keyboard.press("2");
  await click(p, "同じ回答を再保存");
  expect(errors).toEqual([]);
  await expect(p.locator("dialog")).toContainText("全編 1 / 1");
  await click(p, "ホーム");
  await expect(p.locator("#total")).toContainText("1 / 10");
});
test("Part 6 shows one question with the common blanks", async ({
  page: p,
}) => {
  await p.goto("http://127.0.0.1:5190/");
  // One ambiguous Part 5 item stays in the catalogue for historical attempts.
  await expect(p.locator(".cell")).toHaveCount(195);
  await expect(p.locator('[data-id="K600-P5-0024"]')).toHaveCount(0);
  await expect(p.locator(".empty-audio,.add-voice")).toHaveCount(0);
  await click(p, "Part 6");
  await expect(p.locator(".district")).toHaveCount(1);
  await expect(p.locator(".cell")).toHaveCount(16);
  await expect(p.locator(".district-title")).toContainText("Part 6");
  await click(p, "Part 5");
  await expect(p.locator(".cell")).toHaveCount(179);
  await click(p, "すべて");
  await p.locator(".district-title").filter({ hasText: "長文穴埋め" }).click();
  await mapQuestion(p, "001").click();
  await expect(p.locator(".map-detail .docs u")).toHaveCount(1);
  await expect(p.locator(".map-answer").first()).toContainText("(A)");
  await click(p, "わからない");
  await expect(p.locator(".map-detail")).toContainText("共通解説");
  await p.keyboard.press("ArrowRight");
  await expect(p.locator(".map-detail")).not.toContainText("正答");
});

const recordsOf = (p: Page) =>
  p.evaluate(async () => {
    return new Promise<any>((resolve) => {
      const r = indexedDB.open("kabosu-demo");
      r.onsuccess = () => {
        const req = r.result
          .transaction("data")
          .objectStore("data")
          .get("records");
        req.onsuccess = () => {
          r.result.close();
          resolve(req.result);
        };
      };
    });
  });
test("Part 2 grace, saved selection, hidden retry and reveal history", async ({
  page: p,
}) => {
  await p.goto("/?demo");
  const data = pilot(2, sound());
  data.groups.splice(1);
  data.feedback.splice(1);
  const item = data.groups[0].items[0];
  const highlights = [
    { target: "B", text: "Near", occurrence: 1, role: "focus" },
    { target: "Q", text: "When", occurrence: 1, role: "focus" },
    { target: "A", text: "At noon", occurrence: 1, role: "evidence" },
    { target: "C", text: "chairs", occurrence: 1, role: "distractor" },
  ];
  Object.assign(item, { highlights });
  const chooser = p.waitForEvent("filechooser");
  await click(p, "Part 2");
  await p.locator(".empty-audio button").click();
  await (
    await chooser
  ).setFiles({
    name: "test.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(data)),
  });
  await expect(p.locator("#notice")).toContainText("取込完了");
  data.version++;
  highlights.push(highlights[0]);
  await upload(p, data);
  await expect(p.locator("#notice")).toContainText(item.id);
  await click(p, "Part 2");
  await click(p, "通常演習　Enter");
  await click(p, "(A)");
  await p.keyboard.press("f");
  await expect(p.locator(".current.speaking")).toHaveCount(0);
  await expect(p.locator("dialog")).toContainText("変更可");
  await p.waitForTimeout(250);
  await p.keyboard.press("Escape");
  await expect(p.locator("dialog")).toContainText("一時停止");
  await p.reload();
  await click(p, "通常演習　Enter");
  await expect(p.locator("dialog")).toContainText("中断した音声演習");
  await p.keyboard.press("Enter");
  await expect(p.locator("dialog")).toContainText("変更可");
  await p.keyboard.press("1");
  await p.keyboard.press("3");
  await expect(p.locator("dialog")).toContainText("正解 0 / 1");
  const first = await recordsOf(p);
  expect(first.audio[0]).toMatchObject({
    choice: "C",
    flag: true,
    initialChoice: "A",
    changes: 1,
    finalPhase: "猶予",
  });
  expect(first.audio[0].wait).toBeGreaterThanOrEqual(240);
  await click(p, "誤答・保留");
  await click(p, "聞き直す");
  await expect(p.locator("dialog")).not.toContainText(item.stem);
  await expect(p.locator("dialog")).toContainText("回答待ち");
  await p.keyboard.press("1");
  await click(p, "解説を見る");
  await expect(p.locator(".evidence")).toHaveText("At noon");
  await expect(p.locator(".distractor")).toHaveText("chairs");
  await p.keyboard.press("t");
  await expect(p.locator(".translation").first()).toBeVisible();
  await p.keyboard.press("r");
  await expect
    .poll(
      async () =>
        (await recordsOf(p)).practice.filter((x: any) => x.event === "play")
          .length,
    )
    .toBe(2);
  await p.reload();
  await click(p, "前回の結果");
  await click(p, "保存");
  await click(p, "聞き直す");
  await expect(p.locator("dialog")).toContainText("再生中");
  await p.keyboard.press("Space");
  await click(p, "解説を見る");
  const rec = await recordsOf(p);
  expect(rec.audio).toHaveLength(1);
  expect(
    rec.practice
      .filter((x: any) => x.event === "retry")
      .map((x: any) => [x.afterReveal, x.firstBlind]),
  ).toEqual([
    [false, true],
    [true, false],
  ]);
});

test("Part 2 slots and review stay within three held items out of ten", async ({
  page: p,
}) => {
  await p.goto("/?demo");
  const data = pilot(2, sound());
  await upload(p, data);
  await expect(p.locator("#fresh")).toHaveText("26");
  const mini = p.locator('.district-title[data-name="Part 2"]');
  await mini.click();
  await expect(p.locator(".cell")).toHaveCount(10);
  await mapQuestion(p, "001").click();
  const dialog = p.locator("dialog");
  await expect(p.locator(".map-detail")).not.toContainText(
    data.groups[0].items[0].stem,
  );
  await click(p, "解説を見る");
  await p.keyboard.press("f");
  await p.keyboard.press("Escape");
  await expect(p.getByLabel("001 未回答")).toBeFocused();
  await expect(p.locator(".cell.flagged.viewed")).toHaveCount(1);
  await p.keyboard.press("Escape");
  await expect(mini).toBeFocused();
  await click(p, "Part 2");
  await click(p, "通常演習　Enter");
  for (let i = 0; i < 10; i++) {
    await expect(dialog).toContainText("回答待ち");
    const records = await recordsOf(p);
    const id = records.shown.at(-1).id;
    const item = data.groups.find((g) => g.items[0].id === id)!.items[0];
    await p.keyboard.press(
      i < 3 ? "Space" : String(1 + "ABC".indexOf(item.key)),
    );
    await expect(dialog).not.toContainText("回答待ち");
  }
  await expect(dialog).toContainText("正解 7 / 10");
  await click(p, "誤答・保留");
  await click(p, "解説を見る");
  const held = (await recordsOf(p)).audio.slice(0, 3);
  for (let i = 0; i < 3; i++) {
    if (i) await p.keyboard.press("ArrowRight");
    await expect(dialog).toContainText(
      data.groups.find((g) => g.items[0].id === held[i].id)!.items[0].stem,
    );
    if (!i) {
      await click(p, "反復");
      await p.keyboard.press("a");
      await expect(p.locator(".utterance.active")).toHaveCount(1);
    }
  }
  await expect(
    p.getByRole("button", { name: "終了", exact: true }),
  ).toBeVisible();
  await p.keyboard.press("ArrowRight");
  expect((await recordsOf(p)).audio).toHaveLength(10);
});

test("Part tabs scope totals, preserve addresses and start with saved conditions", async ({
  page: p,
}) => {
  await p.goto("/?demo");
  await expect(p.locator(".parts button")).toHaveText([
    "すべて",
    "Part 2",
    "Part 5",
    "Part 6",
  ]);
  await expect(p.locator("#conditions")).toBeHidden();
  await click(p, "Part 2");
  await expect(p.locator(".empty-audio")).toContainText("教材を追加");
  await expect(p.locator(".launch")).toHaveCount(0);
  await upload(p, pilot(2, sound()));
  await expect(p.locator("#total")).toContainText("0 / 10");
  await expect(p.locator("#fresh")).toHaveText("10");
  await p.locator(".conditions-toggle").click();
  await click(p, "5問");
  await click(p, "弱点優先");
  await click(p, "Part 6");
  await expect(p.locator(".launch")).not.toContainText("Part 2");
  await expect(p.locator(".launch")).toContainText(
    "この範囲の教材はありません",
  );
  await click(p, "Part 5");
  await expect(p.locator(".launch")).toContainText("実戦演習");
  await expect(p.locator(".voice.cell")).toHaveCount(0);
  await click(p, "すべて");
  await expect(p.locator("#total")).toContainText("0 / 26");
  await click(p, "Part 2");
  await p.reload();
  await expect(p.locator("#conditions")).toBeHidden();
  await expect(p.locator("#set-summary")).toContainText("5問");
  await expect(p.locator(".conditions-toggle")).toHaveText("条件 5問");
  await p.locator(".conditions-toggle").click();
  await expect(p.locator(".sound-options .current")).toHaveText("弱点優先");
  await p.locator(".conditions-toggle").click();
  await click(p, "通常演習　Enter");
  await expect(p.locator(".exercise")).toBeVisible();
});

test("mobile Part 6 shows the full passage, labels and persistent controls", async ({
  page: p,
}) => {
  await p.setViewportSize({ width: 375, height: 740 });
  await p.goto("http://127.0.0.1:5190/");
  await click(p, "Part 6");
  await expect(p.locator(".launch kbd")).toBeHidden();
  await p.locator(".launch .primary").click();
  await expect(p.locator(".part-progress")).toBeVisible();
  await expect(p.locator(".letter")).toHaveText(["(A)", "(B)", "(C)", "(D)"]);
  await expect(p.locator("footer")).toHaveCSS("opacity", "1");
  await expect(p.locator("footer .flag")).toBeInViewport();
  await expect(p.locator("footer kbd").first()).toBeHidden();
  expect(
    await p
      .locator(".docs")
      .evaluate(
        (e) =>
          e.scrollWidth <= e.clientWidth + 1 &&
          e.scrollHeight <= e.clientHeight + 1,
      ),
  ).toBe(true);
  expect(
    await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
  ).toBe(true);
});
test("record empty state and audio review link", async ({ page: p }) => {
  await p.goto("/?demo");
  await click(p, "学習記録");
  await expect(p.locator(".record-empty")).toContainText("記録がありません");
  await click(p, "ホーム");
  const data = pilot(2, sound());
  await upload(p, data);
  await expect(p.locator(".cell.voice")).toHaveCount(10);
  await click(p, "Part 2");
  await p.locator(".conditions-toggle").click();
  await p.getByLabel("音声問題数").fill("1");
  await p.locator(".launch .primary").click();
  await expect(p.locator(".exercise")).toContainText("再生中");
  await p.keyboard.press("Space");
  await click(p, "ホーム");
  const before = await p.locator(".cell.held").boundingBox();
  await click(p, "保留のみ");
  expect(await p.locator(".cell.held").boundingBox()).toEqual(before);
  await expect(p.locator(".cell:disabled")).toHaveCount(9);
  await click(p, "学習記録");
  const link = p.locator(".record-link");
  await expect(link).toContainText("復習する");
  await expect(link).not.toContainText("pilot-2-");
  await link.click();
  await expect(p.locator(".utterance")).toHaveCount(4);
  await click(p, "学習記録へ戻る");
  await expect(p.locator("dialog")).toHaveCount(0);
});

test("Part 2 script visibility is independent of audio and history", async ({ page: p }) => {
  await p.goto("/?demo");
  await upload(p, pilot(2, sound()));
  await click(p, "Part 2");
  await p.locator(".cell").first().click();
  await click(p, "解説を見る");
  await expect(p.locator(".point-card")).toBeVisible();
  await p.keyboard.press("t");
  await expect(p.locator(".translation").first()).toBeVisible();
  const before = await recordsOf(p);
  const bounds = await p.locator(".utterance").first().boundingBox();
  await p.keyboard.press("s");
  await expect(p.locator(".script-copy").first()).toBeHidden();
  await expect(p.locator(".badge-key")).toBeHidden();
  await expect(p.locator(".point-card")).toBeHidden();
  await expect(p.locator(".utterance-play").first()).toBeVisible();
  expect(await p.locator(".utterance").first().boundingBox()).toEqual(bounds);
  expect(await recordsOf(p)).toEqual(before);
  await p.keyboard.press("h");
  await p.keyboard.press("h");
  await p.keyboard.press("s");
  await expect(p.locator(".translation").first()).toBeVisible();
  await expect(p.locator(".point-card")).toBeVisible();
  expect(await recordsOf(p)).toEqual(before);
});
