import { test, expect, type Page } from "@playwright/test";
import { pilot } from "./fixtures/pilot";
import type { Records } from "./study";
import { relatedVoice } from "./listen";

const click = (p: Page, name: string) =>
  p
    .locator("dialog[open]")
    .or(p.locator("body:not(:has(dialog[open]))"))
    .getByRole("button", { name, exact: true })
    .click();
const message = (p: Page, text: string) =>
  p.waitForFunction(
    (value) =>
      document.querySelector("dialog[open]")?.textContent?.includes(value),
    text,
    { timeout: 6000 },
  );
type Progress = {
  time: number;
  elapsed: number;
  trial: Records["audio"][number];
};
function stored<K extends "listen" | "records">(p: Page, key: K) {
  return p.evaluate(
    (key) =>
      new Promise<K extends "listen" ? Progress : Records>(
        (resolve, reject) => {
          const req = indexedDB.open("kabosu-demo");
          req.onerror = () => reject(req.error);
          req.onsuccess = () => {
            const db = req.result;
            const get = db.transaction("data").objectStore("data").get(key);
            get.onsuccess = () => resolve(get.result);
            get.onerror = () => reject(get.error);
            db.close();
          };
        },
      ),
    key,
  );
}
function silence(seconds: number) {
  const bytes = seconds * 16000,
    wav = Buffer.alloc(44 + bytes);
  wav.write("RIFF");
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(8000, 24);
  wav.writeUInt32LE(16000, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(bytes, 40);
  return "data:audio/wav;base64," + wav.toString("base64");
}
async function start(p: Page, count = 1, long = false) {
  // Keep native audio and the real clock. Capture where playback was requested.
  await p.addInitScript(() => {
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
      (window as any).playing = this;
      sessionStorage.setItem("startedAtMs", String(this.currentTime * 1000));
      return play.call(this);
    };
  });
  await p.goto("/?demo");
  const data = pilot(2, silence(long ? 4 : 1));
  data.groups.splice(count);
  data.feedback.splice(count);
  const q = data.groups[0].items[0];
  if (long && "audio" in q)
    Object.assign(q.audio, {
      Q: [250, 500],
      A: [500, 1000],
      B: [1000, 2100],
      C: [2100, 3995],
    });
  await p.getByLabel("教材追加").setInputFiles({
    name: "speech.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(data)),
  });
  await expect(p.locator("#notice")).toContainText("取込完了");
  await click(p, "Part 2");
  await click(p, "通常演習　Enter");
  await message(p, "再生中");
  return data;
}
async function reopen(p: Page) {
  await p.evaluate(() => sessionStorage.removeItem("startedAtMs"));
  await p.reload();
  await click(p, "通常演習　Enter");
  await message(p, "中断した音声演習");
  expect(
    await p.evaluate(() => sessionStorage.getItem("startedAtMs")),
  ).toBeNull();
  const start = await p.evaluate(() => Date.now());
  await p.keyboard.press("Enter");
  return start;
}

test("F02: resume from the selected response, preserving one exposure and one trial", async ({
  page: p,
}) => {
  await start(p, 1, true);
  await click(p, "(A)");
  await p.keyboard.press("f");
  await expect(p.getByRole("button", { name: "(B)", exact: true })).toHaveClass(
    /speaking/,
  );
  await p.keyboard.press("Escape");
  await message(p, "一時停止");
  const paused = await stored(p, "listen");
  expect(paused.time).toBeGreaterThanOrEqual(990);
  expect(paused.trial).toMatchObject({
    first: true,
    choice: "A",
    flag: true,
    full: false,
  });
  await reopen(p);
  await message(p, "再生中");
  const resumed = await p.evaluate(() =>
    Number(sessionStorage.getItem("startedAtMs")),
  );
  expect(Math.abs(resumed - paused.time)).toBeLessThan(60);
  await expect(p.locator("dialog .responses button").first()).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await p.keyboard.press("Space");
  await message(p, "正解 0 / 1");
  const { audio, shown } = await stored(p, "records");
  expect(shown).toHaveLength(1);
  expect(audio).toHaveLength(1);
  expect(audio[0]).toMatchObject({
    uid: paused.trial.uid,
    flag: true,
    choice: null,
    first: true,
    replay: false,
    interrupted: true,
    wait: null,
    reactionMs: null,
    autoConfirmed: false,
  });
  console.log("F02 playback times (ms)", paused.time, resumed);
});

test("F02: only remaining grace runs after reload and automatic delay is not reaction time", async ({
  page: p,
}) => {
  await start(p);
  await click(p, "(A)");
  await message(p, "変更可");
  await p.waitForTimeout(285);
  await p.keyboard.press("Escape");
  await message(p, "一時停止");
  const paused = await stored(p, "listen");
  expect(paused.trial).toMatchObject({ choice: "A", full: true });
  expect(paused.elapsed).toBeGreaterThanOrEqual(270);
  expect(paused.elapsed).toBeLessThan(800);
  await p.waitForTimeout(850);
  expect((await stored(p, "records")).audio).toHaveLength(0);
  const at = await reopen(p);
  await p.keyboard.press("1");
  await message(p, "正解 1 / 1");
  const { audio } = await stored(p, "records");
  expect(audio).toHaveLength(1);
  expect(audio[0]).toMatchObject({
    choice: "A",
    full: true,
    changes: 0,
    first: true,
    replay: false,
    autoConfirmed: true,
    reactionMs: 0,
  });
  expect(
    await p.evaluate(() => sessionStorage.getItem("startedAtMs")),
  ).toBeNull();
  expect(audio[0].wait).toBeGreaterThanOrEqual(800);
  const active = audio[0].at - at + paused.elapsed;
  expect(active).toBeGreaterThanOrEqual(795);
  expect(active).toBeLessThan(1000);
  console.log(
    "F02 grace (ms) before pause, after resume, auto, reaction",
    paused.elapsed,
    audio[0].at - at,
    audio[0].wait,
    audio[0].reactionMs,
  );
});

test("F02: change within remaining grace preserves active reaction and cannot grade twice", async ({
  page: p,
}) => {
  await start(p);
  await click(p, "(A)");
  await message(p, "変更可");
  await p.waitForTimeout(270);
  await p.keyboard.press("Escape");
  await message(p, "一時停止");
  const paused = await stored(p, "listen");
  await p.waitForTimeout(850);
  await p.keyboard.press("Enter");
  await p.keyboard.press("3");
  await message(p, "正解 0 / 1");
  const { audio } = await stored(p, "records");
  expect(audio).toHaveLength(1);
  expect(audio[0]).toMatchObject({
    choice: "C",
    initialChoice: "A",
    changes: 1,
    finalPhase: "猶予",
    autoConfirmed: false,
    replay: false,
  });
  expect(audio[0].reactionMs).toEqual(audio[0].wait);
  expect(audio[0].reactionMs).toBeGreaterThanOrEqual(
    Math.round(paused.elapsed),
  );
  expect(audio[0].reactionMs).toBeLessThanOrEqual(800);
  console.log(
    "F02 changed after resume (ms)",
    paused.elapsed,
    audio[0].reactionMs,
  );
});

test("F02: unselected response resumes as an unbounded, silent wait", async ({
  page: p,
}) => {
  await start(p);
  await message(p, "回答待ち");
  await p.waitForTimeout(320);
  await p.evaluate(() =>
    window.dispatchEvent(new PageTransitionEvent("pagehide")),
  );
  await message(p, "一時停止");
  const paused = await stored(p, "listen");
  expect(paused.trial).toMatchObject({ choice: null, full: true });
  await reopen(p);
  await message(p, "回答待ち");
  await p.waitForTimeout(920);
  expect((await stored(p, "records")).audio).toHaveLength(0);
  await p.keyboard.press("2");
  await message(p, "正解 0 / 1");
  expect(
    await p.evaluate(() => sessionStorage.getItem("startedAtMs")),
  ).toBeNull();
  const { audio } = await stored(p, "records");
  expect(audio[0]).toMatchObject({
    choice: "B",
    finalPhase: "回答待ち",
    autoConfirmed: false,
    replay: false,
  });
  expect(audio[0].reactionMs).toBeGreaterThanOrEqual(
    Math.round(paused.elapsed) + 880,
  );
  console.log("F02 answer wait (ms)", paused.elapsed, audio[0].reactionMs);
});

test("F05: two right arrows reach the third miss without visiting held or correct answers", async ({
  page: p,
}) => {
  const data = await start(p, 5);
  for (let i = 0; i < 5; i++) {
    await message(p, "回答待ち");
    const { trial } = await stored(p, "listen");
    const n = "ABC".indexOf(trial.answer);
    if (i === 3) await p.keyboard.press("f");
    await p.keyboard.press(
      i === 1 ? "Space" : String(i === 3 ? n + 1 : ((n + 1) % 3) + 1),
    );
    await expect(p.locator("dialog")).not.toContainText("回答待ち");
  }
  await message(p, "正解 1 / 5");
  const { audio } = await stored(p, "records");
  const wrong = audio.filter((a) => a.choice !== null && a.choice !== a.answer);
  expect(wrong).toHaveLength(3);
  const check = async (id: string) => {
    const q = data.groups.find((g) => g.id === id)!.items[0];
    await expect(p.locator(".utterance-q .script-copy")).toContainText(q.stem);
  };
  await click(p, "誤答のみ");
  await click(p, "解説を見る");
  await check(wrong[0].id);
  for (const item of wrong.slice(1)) {
    await p.keyboard.press("ArrowRight");
    await check(item.id);
  }
  await p.keyboard.press("ArrowRight");
  await check(wrong[2].id);
  await click(p, "結果に戻る");
  await click(p, "保留のみ");
  await click(p, "解説を見る");
  await check(audio[1].id);
  await expect(
    p.getByRole("button", { name: "終了", exact: true }),
  ).toBeVisible();
  expect((await stored(p, "records")).audio).toHaveLength(5);
});

test("F06: Part 2 requires an unplayed question in another family with the same decision", () => {
  const q = {
    id: "source",
    skillId: "indirect",
    familyId: "family-a",
    transferId: "solve",
  };
  const match = { ...q, id: "match", familyId: "family-b" };
  const seen = new Set([q.id, "played"]);
  const redirect = { ...match, id: "redirect", transferId: "refer" };
  const unavailable = [
    { ...q, id: "same-family" },
    { ...match, id: "played" },
    { ...match, id: "other-skill", skillId: "another" },
    redirect,
    { ...match, id: "legacy", transferId: undefined },
  ];
  expect(relatedVoice(unavailable, q, seen)).toBeUndefined();
  expect(relatedVoice([...unavailable, match], q, seen)).toBe(match);
  expect(relatedVoice(unavailable, { ...q, transferId: undefined }, seen)).toBe(
    unavailable[4],
  );
});
test("P16: rejected play, loading failure, premature ended leave a single ungraded recoverable trial", async ({
  page: p,
}) => {
  await start(p, 1, true);
  await click(p, "(A)");
  await p.keyboard.press("f");
  await p.waitForTimeout(210);
  await p.keyboard.press("Escape");
  await message(p, "一時停止");
  const s = await stored(p, "listen");
  await p.evaluate(() => {
    const original = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
      HTMLMediaElement.prototype.play = original;
      return Promise.reject(
        new DOMException("Rejected play", "NotAllowedError"),
      );
    };
  });
  await p.keyboard.press("Enter");
  await message(p, "再生または提示保存に失敗しました");
  expect((await stored(p, "records")).audio).toHaveLength(0);
  console.log(
    "P16 reject saved/after",
    s.time,
    (await stored(p, "listen")).time,
  );
  await p.keyboard.press("Enter");
  await message(p, "再生中");
  for (const mode of ["error", "ended"]) {
    await p.waitForTimeout(260);
    await p.evaluate((mode) => {
      const m = (window as any).playing as HTMLMediaElement;
      if (mode === "ended") Object.defineProperty(m, "ended", { value: true });
      m.dispatchEvent(new Event(mode));
    }, mode);
    await message(
      p,
      mode === "error" ? "音声を取得できません" : "音声が途中で終了しました",
    );
    expect((await stored(p, "records")).audio).toHaveLength(0);
    const a = await stored(p, "listen");
    expect(a.trial).toMatchObject({
      choice: "A",
      flag: true,
      uid: s.trial.uid,
      full: false,
    });
    await p.keyboard.press("Enter");
    await message(p, "再生中");
    const current = await p.evaluate(() =>
      Number(sessionStorage.getItem("startedAtMs")),
    );
    console.log("P16", mode, a.time, current);
    expect(Math.abs(current - a.time)).toBeLessThan(60);
  }
  await message(p, "変更可");
  await p.keyboard.press("2");
  await message(p, "初見・再聴なし");
  const { audio, shown } = await stored(p, "records");
  expect(audio).toHaveLength(1);
  expect(shown).toHaveLength(1);
  expect(audio[0]).toMatchObject({
    uid: s.trial.uid,
    first: true,
    replay: false,
    choice: "B",
    flag: true,
  });
});
test("P14: direct reload with no explicit pause commits the actual pagehide snapshot", async ({
  page: p,
}) => {
  await start(p, 1, true);
  await click(p, "(A)");
  await p.evaluate(() => {
    document.addEventListener("visibilitychange", () =>
      sessionStorage.setItem("lastVisibility", document.visibilityState),
    );
    window.addEventListener("pagehide", () =>
      sessionStorage.setItem("lastPagehide", "yes"),
    );
  });
  await message(p, "変更可");
  await p.waitForTimeout(330);
  const t = await reopen(p);
  await message(p, "初見・再聴なし");
  const obs = await p.evaluate(() => [
    sessionStorage.getItem("lastVisibility"),
    sessionStorage.getItem("lastPagehide"),
    sessionStorage.getItem("startedAtMs"),
  ]);
  const { audio, shown } = await stored(p, "records");
  console.log("P14 reload events and time remaining", obs, audio[0].at - t);
  expect(obs).toEqual(["hidden", "yes", null]);
  expect(audio).toHaveLength(1);
  expect(shown).toHaveLength(1);
  expect(audio[0]).toMatchObject({
    first: true,
    replay: false,
    choice: "A",
    interrupted: true,
    autoConfirmed: true,
    reactionMs: 0,
  });
  expect(audio[0].at - t).toBeLessThan(700);
});
