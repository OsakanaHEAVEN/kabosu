import { spawn } from "node:child_process";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { chromium, expect } from "@playwright/test";

const [packageDir, browser = "chrome"] = process.argv.slice(2);
const origin = "http://127.0.0.1:52631";
const parts = [1, 3, 4, 5, 6, 7];
const timeout = 10_000;
const button = (root, name) => root.getByRole("button", { name, exact: true });
const normalized = (value) => value.replace(/\s+/g, " ").trim();

class CheckError extends Error {}
function check(condition, message) {
  if (!condition) throw new CheckError(message);
}

let server, serverClosed, context, profile, page, interrupted;
let phase = "起動";
let externalRequests = 0;
let pageErrors = 0;

async function startServer() {
  check(!interrupted, "試験が中断されました");
  server = spawn(
    process.execPath,
    [join(packageDir, "server.mjs"), "--no-open"],
    {
      cwd: packageDir,
      stdio: ["ignore", "pipe", "ignore"],
      windowsHide: true,
    },
  );
  const child = server;
  serverClosed = new Promise((resolve) => child.once("close", resolve));
  await new Promise((resolve, reject) => {
    let startup = "";
    const timer = setTimeout(
      () => fail("サーバーの起動待ちがタイムアウトしました"),
      30_000,
    );
    function fail(message) {
      clearTimeout(timer);
      reject(new CheckError(message));
    }
    child.once("error", () => fail("同梱サーバーを起動できませんでした"));
    child.once("exit", () =>
      fail(
        "同梱サーバーが停止しました。ポートの使用状況と配布物を確認してください",
      ),
    );
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      startup = (startup + chunk).slice(-1024);
      if (startup.includes(origin)) {
        clearTimeout(timer);
        resolve();
      }
    });
  });
}

async function stopServer() {
  if (!server) return;
  const child = server;
  const closed = serverClosed;
  server = undefined;
  child.kill();
  const force = setTimeout(() => child.kill("SIGKILL"), 3_000);
  try {
    await closed;
  } finally {
    clearTimeout(force);
  }
}

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.once(signal, () => {
    interrupted = true;
    process.exitCode = signal === "SIGINT" ? 130 : 143;
    server?.kill();
    void context?.close().catch(() => {});
  });
}

async function openBrowser() {
  const browserOptions = ["chrome", "msedge"].includes(browser)
    ? { channel: browser }
    : { executablePath: browser };
  context = await chromium.launchPersistentContext(profile, {
    ...browserOptions,
    headless: true,
    reducedMotion: "reduce",
    serviceWorkers: "block",
  });
  context.setDefaultTimeout(timeout);
  context.setDefaultNavigationTimeout(60_000);
  await context.route(/^https?:/, async (route) => {
    if (new URL(route.request().url()).origin === origin) {
      await route.continue();
    } else {
      externalRequests++;
      await route.abort();
    }
  });
  context.on("page", (newPage) => newPage.on("pageerror", () => pageErrors++));
  await context.addInitScript(() => {
    const played = [];
    Object.defineProperty(window, "__e2ePlayed", { value: played });
    // Keep references to detached Audio elements and use the native playback clock.
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function (...args) {
      played.push(this);
      return play.apply(this, args);
    };
  });
  page = await context.newPage();
  await page.goto(origin, { waitUntil: "domcontentloaded" });
  await button(page, "個人教材").waitFor({ state: "visible", timeout: 60_000 });
}

async function closeBrowser() {
  if (!context) return;
  const active = context;
  context = undefined;
  await active.close();
}

async function status(path, headers = {}, method = "GET") {
  return new Promise((resolve, reject) => {
    const req = request(origin + path, { headers, method, timeout }, (res) => {
      res.resume();
      res.on("end", () => resolve(res.statusCode));
      res.on("error", reject);
    });
    req.on("timeout", () => req.destroy());
    req.on("error", reject);
    req.end();
  });
}

async function checkDistribution(pack) {
  const results = await Promise.all([
    status("/local/manifest.json", {}, "HEAD"),
    status("/local/manifest.json", { host: "localhost:52631" }),
    status("/local/manifest.json", { origin: "https://example.invalid" }),
    status("/local/manifest.json", { "sec-fetch-site": "cross-site" }),
    status("/local/manifest.json", {}, "POST"),
    status("/server.mjs"),
    status("/local/"),
    status("/local/media/"),
  ]);
  check(
    results.join() === "200,403,403,403,405,404,404,404",
    "公開するローカル経路の制限が期待と異なります",
  );
  const titles = pack.groups.flatMap(({ items }) =>
    items.map(({ source }) => source.title),
  );
  const ids = pack.groups.flatMap(({ id, items }) => [
    id,
    ...items.map((q) => q.id),
  ]);
  const privateValues = new Set([
    ...titles,
    ...ids,
    ...pack.media.map((m) => m.file),
  ]);
  const appDir = join(packageDir, "app");
  const files = (await readdir(join(appDir, "assets")))
    .filter((file) => /\.(?:js|css)$/.test(file))
    .map((file) => join(appDir, "assets", file));
  files.push(join(appDir, "index.html"));
  for (const file of files) {
    const asset = await readFile(file, "utf8");
    check(
      ![...privateValues].some(
        (value) => value.length >= 8 && asset.includes(value),
      ),
      "アプリ資産に個人教材の出典名、ID、または素材名が含まれます",
    );
  }
}

async function stored(key) {
  return page.evaluate(
    (key) =>
      new Promise((resolve, reject) => {
        const open = indexedDB.open("kabosu-pc");
        open.onerror = () => reject(new Error("IndexedDB を開けません"));
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction("data");
          const get = tx.objectStore("data").get(key);
          tx.oncomplete = () => {
            db.close();
            resolve(get.result);
          };
          tx.onabort = () => {
            db.close();
            reject(new Error("IndexedDB を読み込めません"));
          };
        };
      }),
    key,
  );
}

function nearestCount(groups, target) {
  const sums = new Set([0]);
  const cap = target + Math.max(...groups.map(({ items }) => items.length));
  for (const { items } of groups) {
    for (const sum of [...sums]) {
      if (sum + items.length <= cap) sums.add(sum + items.length);
    }
  }
  return [...sums]
    .filter(Boolean)
    .sort((a, b) => Math.abs(a - target) - Math.abs(b - target) || a - b)[0];
}

async function openPersonal() {
  await button(page, "個人教材").click();
  return page.locator("dialog.lr[open]");
}

function questionLabel(group, question) {
  if (group.part === 1) return "";
  if (group.part === 6) return "〔" + question.gapId + "〕";
  return normalized(question.stem.replace("{{gap}}", " ______ "));
}

async function assertQuestion(dialog, group, question, review = false) {
  const options = dialog.locator(".opt");
  const choices = Object.entries(question.choices);
  await expect(options).toHaveCount(choices.length);
  const displayed = await options.allTextContents();
  check(
    choices.every(([key, choice]) =>
      displayed.some(
        (label) =>
          normalized(label) ===
          normalized(key + (group.part === 1 ? "" : choice)),
      ),
    ),
    "表示中の選択肢が対象の設問と一致しません",
  );

  const prompt = dialog.locator(".prompt").first();
  if (group.part !== 1) {
    check(
      normalized(await prompt.textContent()) === questionLabel(group, question),
      "別の設問が表示されています",
    );
  }
  const documents = await dialog.locator(".lr-doc").allTextContents();
  check(
    documents.length === group.documents.length &&
      documents.every(
        (text, index) =>
          normalized(text) ===
          normalized(
            group.documents[index].text.replace(/\{\{([\w.-]+)\}\}/g, "〔$1〕"),
          ),
      ),
    "共通文書が設問のグループと一致しません",
  );
  await expect(dialog.locator(".material img")).toHaveCount(
    group.images.length,
  );
  if (group.images.length) {
    await expect
      .poll(() =>
        dialog
          .locator(".material img")
          .evaluateAll((images) =>
            images.every((img) => img.complete && img.naturalWidth > 0),
          ),
      )
      .toBe(true);
  }
  if (!review) {
    await expect(dialog.locator(".lesson, .script-line, summary")).toHaveCount(
      0,
    );
    const text = normalized(await dialog.textContent());
    const visibleMaterial = normalized(
      [
        ...displayed,
        ...documents,
        ...(await dialog.locator(".prompt").allTextContents()),
        ...group.items.flatMap((q) =>
          Object.entries(q.choices).map(([key, choice]) => key + " " + choice),
        ),
      ].join(" "),
    );
    const hidden = group.items.flatMap((q) => [
      q.translation,
      q.feedback.summary,
      q.feedback.transfer,
      ...q.feedback.steps.map((step) => step.why),
      ...Object.values(q.feedback.wrong),
    ]);
    check(
      !/正答\s+[A-D]|訳と出典|判断手順と全選択肢の理由/.test(text) &&
        !hidden.some((value) => {
          const candidate = normalized(value);
          return (
            candidate.length >= 12 &&
            !visibleMaterial.includes(candidate) &&
            text.includes(candidate)
          );
        }),
      "回答前に解説または正答が表示されています",
    );
  }
}

async function checkUnansweredReview(dialog, groups) {
  const total = groups.reduce((sum, group) => sum + group.items.length, 0);
  await button(dialog, "1–" + Math.min(25, total)).click();
  await button(dialog, "1").click();
  await dialog
    .getByText("共通資料の解説は、全設問に回答した後に開けます。", {
      exact: true,
    })
    .waitFor();
  await expect(
    dialog.locator(".lesson h2, .lesson details, .script-line"),
  ).toHaveCount(0);
  await button(dialog, "← 戻る").click();
}

async function checkSavedBeforeAnswer(dialog, groups) {
  const group = groups[0],
    q = group.items[0];
  await button(dialog, "1–" + Math.min(25, groups.length)).click();
  await button(dialog, "1").click();
  await page.keyboard.press("f");
  await page.keyboard.press("Escape");
  await button(dialog, "保存 1").click();
  for (const key of ["s", "t", "1"]) await page.keyboard.press(key);
  await expect(
    dialog.locator(".lesson h2, .lesson details, .script-line"),
  ).toHaveCount(0);
  await expect(button(dialog, "解説を見る")).toBeVisible();
  const log = await stored("lr-log");
  check(
    log.saved.includes(q.id) &&
      !log.attempts.some((a) => a.id === q.id) &&
      !log.reveals.some((a) => a.id === q.id) &&
      (group.part !== 1 || !log.seen.includes(q.id)),
    "F04 未回答の保存だけで音声の初見または解説を消費しました",
  );
  await button(dialog, "解説を見る").click();
  await expect(dialog.locator(".lesson h2")).toHaveText("正答 " + q.key);
  if (group.part === 1) {
    const line = dialog.locator(".script-line").first();
    await expect(line).toBeVisible();
    await expect(line.locator("small")).toBeHidden();
    await page.keyboard.press("t");
    await expect(line.locator("small")).toBeVisible();
    await button(dialog, "訳 T").click();
    await expect(line.locator("small")).toBeHidden();
    await expect(line).toBeVisible();
  }
  const revealed = await stored("lr-log");
  check(
    revealed.seen.includes(q.id) &&
      revealed.reveals.filter((a) => a.id === q.id).length === 1 &&
      !revealed.attempts.some((a) => a.id === q.id),
    "F04 明示開示と確定回答を区別できません",
  );
  await button(dialog, "★ 保存済み F").click();
  await button(dialog, "← 戻る").click();
  console.log("F04 Part " + group.part + " OK");
}

async function checkRelatedReview(dialog, groups) {
  // A small pilot pack may have only one document. Find a real transfer
  // question that is not the first question of its document.
  const matches = (x, q) =>
    x.skillId === q.skillId && x.transferId === q.transferId;
  const source = groups.find((g) => {
    const q = g.items[1];
    const other = groups.find(
      (v) =>
        v.items.every((x) => x.familyId !== q.familyId) &&
        v.items.some((x) => matches(x, q)),
    );
    return other && other.items.findIndex((x) => matches(x, q)) > 0;
  });
  if (!source) return;
  const list = groups.flatMap((g) => g.items);
  const index = list.indexOf(source.items[0]);
  const offset = Math.floor(index / 25) * 25;
  await button(
    dialog,
    offset + 1 + "–" + Math.min(offset + 25, list.length),
  ).click();
  await button(dialog, String(index + 1)).click();
  await button(dialog, "この資料を解く").click();
  for (const [i, q] of source.items.entries()) {
    await assertQuestion(dialog, source, q);
    await page.keyboard.press(i === 2 ? "Space" : q.key === "A" ? "2" : "1");
  }
  await button(dialog, "誤答のみ 3").click();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await assertQuestion(dialog, source, source.items[3], true);
  await expect(button(dialog, "次 →")).toBeDisabled();
  await button(dialog, "← 戻る").click();
  await button(dialog, "誤答・保留 4").click();
  await page.keyboard.press("ArrowRight");
  const origin = source.items[1];
  await assertQuestion(dialog, source, origin, true);
  await page.keyboard.press("n");
  await expect(dialog.locator(".lesson")).toHaveCount(0);
  await expect(dialog.locator(".opt")).toHaveCount(4);
  const run = (await stored("lr-log")).run;
  const related = groups.find((v) => v.id === run.groupIds[0]);
  check(
    run.kind === "類題" &&
      run.first.length === 4 &&
      run.groupIds.length === 1 &&
      related.items.every((x) => x.familyId !== origin.familyId),
    "F06 類題が未見の別系列の全問になっていません",
  );
  const target = related.items.findIndex((x) => matches(x, origin));
  check(target >= 0, "F06 確認対象と技能が一致しません");
  for (const q of related.items) {
    await assertQuestion(dialog, related, q);
    await expect(dialog).not.toContainText("確認対象");
    await expect(dialog).not.toContainText(origin.skillId);
    await page.keyboard.press(q.key.toLowerCase());
  }
  await button(dialog, "確認対象 " + (target + 1) + "問目の根拠").click();
  await assertQuestion(dialog, related, related.items[target], true);
  await expect(dialog.locator(".lesson")).toContainText("確認対象の根拠");
  await page.reload();
  await openPersonal();
  await button(dialog, "前回の結果").click();
  await button(dialog, "元の復習へ").click();
  await assertQuestion(dialog, source, origin, true);
  await expect(
    dialog.getByRole("heading", { name: "Part 6 2 / 4" }),
  ).toBeVisible();
  await page.keyboard.press("ArrowRight");
  await assertQuestion(dialog, source, source.items[2], true);
  await button(dialog, "← 戻る").click();
  await button(dialog, "← 個人教材").click();
  console.log("F05/F06/F07 OK");
}

async function checkReview(dialog, part, label, rows) {
  const entry = button(dialog, label + " " + rows.length);
  if (!rows.length) {
    await expect(entry).toBeDisabled();
    return;
  }
  await entry.click();
  async function assertReview(index) {
    await dialog
      .getByRole("heading", {
        name: "Part " + part + " " + (index + 1) + " / " + rows.length,
        exact: true,
      })
      .waitFor();
    const { choice, group, question } = rows[index];
    await assertQuestion(dialog, group, question, true);
    const recorded = await dialog.locator(".lesson > p").first().textContent();
    check(
      normalized(recorded).split(" ")[1] === (choice ?? "保留"),
      "復習の回答区分が試験時と一致しません",
    );
  }
  await assertReview(0);
  await expect(button(dialog, "← 前")).toBeDisabled();
  await page.keyboard.press("ArrowLeft");
  await assertReview(0);
  for (let i = 1; i < rows.length; i++) {
    await page.keyboard.press("ArrowRight");
    await assertReview(i);
  }
  await expect(button(dialog, "次 →")).toBeDisabled();
  await page.keyboard.press("ArrowRight");
  await assertReview(rows.length - 1);
  if (rows.length > 1) {
    await page.keyboard.press("ArrowLeft");
    await assertReview(rows.length - 2);
  }
  await button(dialog, "← 戻る").click();
}

async function restartDuringRun(dialog, run) {
  await button(dialog, "← 中断 Esc").click();
  await button(dialog, "中断して戻る").click();
  await dialog.getByText(/^中断中\s+Part 7\s+1 問回答済み$/).waitFor();
  await closeBrowser();
  await stopServer();
  await startServer();
  await openBrowser();
  dialog = await openPersonal();
  await dialog.getByText(/^中断中\s+Part 7\s+1 問回答済み$/).waitFor();
  await expect(button(dialog, "通常演習 Enter")).toBeDisabled();
  const saved = (await stored("lr-log"))?.run;
  check(
    saved?.session === run.session &&
      saved.version === run.version &&
      saved.rows.length === 1 &&
      saved.index === 1 &&
      saved.rows[0].choice === null,
    "再起動後の版、進行位置、保留記録が一致しません",
  );
  await button(dialog, "再開 Enter").click();
  return dialog;
}

async function checkPart(pack, part) {
  let dialog = await openPersonal();
  await button(dialog, "Part " + part).click();
  const groups = pack.groups.filter(
    (group) => group.part === part && !group.items.some((q) => q.heldReason),
  );
  check(groups.length > 0, "対象 Part が配布物に含まれていません");
  const total = groups.reduce((sum, group) => sum + group.items.length, 0);
  await expect(dialog.locator("nav > small").first()).toHaveText(total + " 問");
  const order = dialog.getByLabel("出題順");
  const count = dialog.getByLabel("指定問題数");
  const launch = button(dialog, "通常演習 Enter");
  await order.selectOption("弱点復習");
  await expect(launch).toBeDisabled();
  await order.selectOption("初見優先");
  for (const target of [1, 4]) {
    const expected = nearestCount(groups, target);
    await count.fill(String(target));
    await dialog
      .getByText(
        "実施 " +
          expected +
          " 問 初見 " +
          expected +
          " 既出 0" +
          (expected === target ? "" : " 資料ごとに出題"),
        { exact: true },
      )
      .waitFor();
  }
  if (part === 1 || part === 5) await checkSavedBeforeAnswer(dialog, groups);
  if (part === 6) await checkRelatedReview(dialog, groups);
  if (part === 7) await checkUnansweredReview(dialog, groups);
  await order.selectOption("混合");
  const target = part === 7 ? 3 : 4;
  const expected = nearestCount(groups, target);
  await count.fill(String(target));
  const beforeLaunch = await stored("lr-log");
  await launch.click();
  await expect(dialog.locator(".opt")).toHaveCount(4);
  const run = (await stored("lr-log"))?.run;
  check(run?.version === pack.version, "新規演習の教材版が一致しません");
  const selected = run.groupIds.map((id) => groups.find((g) => g.id === id));
  check(
    selected.every(Boolean) &&
      new Set(run.groupIds).size === selected.length &&
      selected.reduce((sum, group) => sum + group.items.length, 0) === expected,
    "予定数でグループ全体を一度ずつ出題していません",
  );

  const rows = [];
  for (const group of selected) {
    for (const [index, question] of group.items.entries()) {
      const position = rows.length;
      await assertQuestion(dialog, group, question);
      if (index === 0 && (part === 3 || part === 4)) {
        await button(dialog, "▶ 再生 Enter").click();
      }
      const choice =
        position === 0
          ? null
          : position === 1 && expected >= 3
            ? Object.keys(question.choices).find((key) => key !== question.key)
            : question.key;
      if (position === 0) await button(dialog, "☆ 保存 F").click();
      if (choice === null) {
        await button(dialog, "わからない Space").click();
      } else {
        if (group.audio) {
          await page.waitForFunction(
            () => {
              const audio = window.__e2ePlayed.at(-1);
              const status = document.querySelector("dialog.lr .row");
              return (
                audio &&
                (!audio.paused || status?.textContent.includes("回答待ち"))
              );
            },
            undefined,
            { timeout },
          );
        }
        await dialog
          .locator(".opt")
          .filter({
            has: page
              .locator("b")
              .filter({ hasText: new RegExp("^" + choice + "$") }),
          })
          .click();
      }
      rows.push({ group, question, choice });
      if (part === 7 && position === 0)
        dialog = await restartDuringRun(dialog, run);
      const skip = button(dialog, "音声を終了して進む");
      if (await skip.isVisible()) await skip.click();
      if (rows.length < expected)
        await expect(dialog.locator(".opt")).toHaveCount(4);
    }
  }
  const correct = rows.filter(
    ({ question, choice }) => choice === question.key,
  ).length;
  await dialog
    .getByRole("heading", {
      name: "正解 " + correct + " / " + expected,
      exact: true,
    })
    .waitFor();
  const log = await stored("lr-log");
  const saved = log.attempts.filter((row) => row.session === run.session);
  check(
    !log.run &&
      saved.length === rows.length &&
      rows.every(
        ({ question, choice }, index) =>
          saved[index].id === question.id &&
          saved[index].revision === question.revision &&
          saved[index].choice === choice &&
          saved[index].key === question.key &&
          saved[index].afterReveal ===
            !!beforeLaunch?.reveals.some((r) => r.id === question.id) &&
          saved[index].first === !beforeLaunch?.seen.includes(question.id),
      ),
    "完了後の記録に設問、回答、順序、教材版の不一致があります",
  );

  await checkReview(
    dialog,
    part,
    "誤答・保留",
    rows.filter(({ question, choice }) => choice !== question.key),
  );
  await checkReview(
    dialog,
    part,
    "誤答のみ",
    rows.filter(
      ({ question, choice }) => choice !== null && choice !== question.key,
    ),
  );
  await checkReview(
    dialog,
    part,
    "保留のみ",
    rows.filter(({ choice }) => choice === null),
  );
  await checkReview(dialog, part, "保存", rows.slice(0, 1));
  await checkReview(dialog, part, "全問", rows);
  await button(dialog, "← 個人教材").click();
  await button(dialog, "← ホーム").click();
}

// Build a version-2 fixture with real recordings from the package being tested.
// This exercises the importer without committing any private text or identifiers.
async function checkLegacyVoice(pack) {
  if (!pack.aliases?.length) return;
  const { aliases } = pack;
  const original = (await stored("voices")).find(
    (v) => v.id === pack.id + ".p2",
  );
  const old = structuredClone(original);
  old.id = aliases[0].book;
  old.version = old.approval.version = 1;
  const lookup = new Map(aliases.map((a) => [a.target, a]));
  old.groups = old.groups.filter((g) => lookup.has(g.items[0].id));
  old.feedback = old.feedback.filter((f) => lookup.has(f.id));
  for (const g of old.groups) {
    const [q] = g.items;
    const pair = lookup.get(q.id);
    q.id = pair.id;
    q.revision = q.audio.version = 1;
    delete q.highlights;
    for (const [letter, variants] of Object.entries(pair.variants ?? {}))
      q.choices[letter] = variants[0];
  }
  for (const f of old.feedback) f.id = lookup.get(f.id).id;
  const sample = aliases[Math.min(6, aliases.length - 1)];
  const q = old.groups.find((g) => g.items[0].id === sample.id).items[0];
  const stamp = { book: old.id, id: q.id, revision: 1 };
  const trial = {
    ...stamp,
    uid: "prior-answer",
    sessionId: "prior-set",
    at: 2,
    choice: null,
    answer: q.key,
    part: 2,
    flag: true,
    full: true,
    first: true,
    interrupted: false,
    replay: false,
    version: 1,
    initial: null,
    final: null,
    wait: 300,
  };
  const backup = {
    format: "kabosu-1",
    history: [],
    blocked: [],
    records: {
      shown: [{ ...stamp, path: "演習", at: 1 }],
      audio: [trial],
      practice: [
        {
          ...trial,
          uid: "first-retry",
          event: "retry",
          original: trial.uid,
          choice: q.key,
          afterReveal: false,
          firstBlind: true,
          first: false,
          at: 3,
        },
        {
          ...stamp,
          uid: "old-disclosure",
          choice: null,
          event: "reveal",
          original: trial.uid,
          at: 4,
        },
        {
          ...stamp,
          uid: "old-bookmark",
          choice: null,
          event: "bookmark",
          flag: true,
          at: 5,
        },
      ],
    },
  };
  async function upload(label, data, expected) {
    await page.locator("#notice").evaluate((n) => (n.textContent = ""));
    await page
      .getByLabel(label, { exact: true })
      .setInputFiles({
        name: "test.json",
        mimeType: "application/json",
        buffer: Buffer.from(JSON.stringify(data)),
      });
    await expect(page.locator("#notice")).toContainText(expected);
  }
  async function verify() {
    await page.reload();
    await button(page, "Part 2").click();
    if (!(await page.getByLabel("音声問題数").isVisible()))
      await page.getByRole("button", { name: /^条件/ }).click();
    const count = original.groups.length;
    await page.getByLabel("音声問題数").fill(String(count));
    await expect(page.locator("#set-summary")).toHaveText(
      count + "問 初見 " + (count - 1) + " 既出 1 最大 " + count + " 問",
    );
    const log = await stored("records");
    check(
      log.audio.length === 1 &&
        log.audio[0].id === sample.target &&
        log.audio[0].source.id === sample.id &&
        log.audio[0].choice === null &&
        log.audio[0].first &&
        log.practice.length === 3 &&
        log.practice[0].firstBlind &&
        log.practice.every((x) => x.id === sample.target) &&
        log.practice[2].flag &&
        log.shown.length === 1,
      "旧版の履歴内容または初見数が変化しました",
    );
  }
  await upload("履歴を復元", backup, "取込完了");
  await verify();
  await upload("履歴を復元", backup, "取込完了");
  await upload("教材追加", old, "取込完了");
  await verify();
  q.choices.A += " altered";
  await upload("教材追加", old, "旧原稿");
  const conflict = structuredClone(backup);
  conflict.records.audio[0].choice = q.key;
  await upload("履歴を復元", conflict, "履歴ID");
  await verify();
  console.log(
    "F01 OK",
    original.groups.length,
    "items, one seen, backup replay, alias variants, conflicting history and modified script",
  );
}

async function checkPartTwo(pack) {
  const dialog = await openPersonal();
  await button(dialog, "Part 2").click();
  const groups = pack.groups.filter((group) => group.part === 2);
  check(groups.length > 0, "対象 Part が配布物に含まれていません");
  const conditions = page.getByLabel("音声問題数");
  if (!(await conditions.isVisible()))
    await page.getByRole("button", { name: /^条件/ }).click();
  await conditions.fill("1");
  await page
    .locator("#set-summary")
    .getByText(
      new RegExp("^1問\\s+初見 1\\s+既出 0\\s+最大 " + groups.length + " 問$"),
    )
    .waitFor();
  await page.evaluate(() => {
    window.__e2ePlayed.length = 0;
  });
  await button(page, "通常演習 Enter").click();
  const audio = page.locator("dialog.viewer[open]");
  await audio.getByText("再生中", { exact: true }).waitFor();
  const session = await stored("listen");
  const group = groups.find(({ items }) => items[0].id === session?.trial.id);
  check(group, "Part 2 の再生対象がパッケージの設問と一致しません");
  const start = group.lines[0].start / 1000;
  const end = group.lines.at(-1).end / 1000;
  await page.waitForFunction(
    ({ threshold }) => {
      const playing = window.__e2ePlayed[0];
      return (
        playing &&
        !playing.error &&
        playing.readyState >= 2 &&
        playing.currentTime >= threshold
      );
    },
    { threshold: start + Math.min(0.15, (end - start) / 4) },
    { timeout },
  );
  await audio.getByText("回答待ち", { exact: true }).waitFor({
    timeout: Math.ceil((end - start) * 1000) + timeout,
  });
  const stoppedAtEnd = await page.evaluate(
    ({ end }) => {
      const media = window.__e2ePlayed[0];
      return (
        !!media &&
        media.paused &&
        !media.error &&
        Math.abs(media.currentTime - end) <= 0.35
      );
    },
    { end },
  );
  check(stoppedAtEnd, "Part 2 の実音声が終端で停止していません");
  await expect(audio.locator(".responses button")).toHaveCount(4);
  const body = normalized(await audio.textContent());
  const question = group.items[0];
  check(
    ![
      question.stem,
      ...Object.values(question.choices),
      question.feedback.summary,
    ]
      .map(normalized)
      .some((value) => value.length >= 8 && body.includes(value)),
    "Part 2 の回答前に原稿または解説が表示されています",
  );
  await button(audio, "保留 Space").click();
  await audio.getByText(/^正解 0 \/ 1.*全編 1 \/ 1$/).waitFor();
  const records = await stored("records");
  const row = records.audio.find(
    (attempt) => attempt.sessionId === session.sessionId,
  );
  check(
    row?.id === group.items[0].id &&
      row.choice === null &&
      row.full &&
      row.wait !== null,
    "Part 2 の全編再生または保留が記録されていません",
  );
  await button(audio, "誤答・保留").click();
  await button(audio, "解説を見る").click();
  await expect(button(audio, "← 前")).toBeDisabled();
  await button(audio, "結果に戻る").click();
  await button(audio, "ホーム").click();
}

try {
  check(
    packageDir &&
      isAbsolute(packageDir) &&
      (["chrome", "msedge"].includes(browser) || isAbsolute(browser)),
    "使い方: node personal.e2e.mjs <パッケージ絶対パス> [chrome|msedge|実行ファイルの絶対パス]",
  );
  phase = "配布経路";
  const pack = JSON.parse(
    await readFile(join(packageDir, "local", "manifest.json"), "utf8"),
  );
  await startServer();
  await checkDistribution(pack);
  phase = "一時プロファイルでの起動";
  profile = await mkdtemp(join(tmpdir(), "kabosu-personal-e2e-"));
  await openBrowser();
  for (const part of parts) {
    phase = "Part " + part;
    await checkPart(pack, part);
    console.log(phase + " OK");
  }
  phase = "F01";
  await checkLegacyVoice(pack);
  phase = "Part 2";
  await checkPartTwo(pack);
  console.log(phase + " OK");
  phase = "ローカル実行";
  check(
    !externalRequests && !pageErrors,
    "外部通信またはブラウザ内の未処理例外を検出しました",
  );
  console.log("個人用PC版のパッケージ検証 OK");
} catch (error) {
  // Browser errors may include visible private question data in the call log.
  const line = error.stack?.match(/personal\.e2e\.mjs:(\d+):\d+/)?.[1];
  const detail = error instanceof CheckError ? error.message : error.name;
  console.error(phase + " NG — " + detail + (line ? " (行 " + line + ")" : ""));
  process.exitCode ||= 1;
} finally {
  try {
    await closeBrowser();
  } finally {
    await stopServer();
    if (profile)
      await rm(profile, { recursive: true, force: true, maxRetries: 3 });
  }
}
