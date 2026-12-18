import { catalog, mergeBooks } from "./bundled";
import { openDB } from "idb";
import {
  type Book,
  type Attempt,
  type Question,
  type Key,
  keys,
  backup,
  check,
  parseBook,
  indexBooks,
  update,
  cycle,
  buckets,
  median,
  correct,
} from "./core";
const dev = import.meta.env.DEV && location.search === "?demo";
const db = await openDB(dev ? "kabosu-demo" : "kabosu-pc", 1, {
  upgrade(d) {
    d.createObjectStore("data");
    d.createObjectStore("answers", { keyPath: "attemptId" });
  },
});
const get = (k: string) => db.get("data", k);
let books: Book[] = (await get("books")) ?? [];
if (dev && !books.length)
  books = [parseBook((await import("./fixtures/demo.json")).default, true)];
let questions = indexBooks(books);
let history: Attempt[] = (await db.getAll("answers")).sort(
  (a, b) => a.at - b.at,
);
let blocked: string[] = (await get("blocked")) ?? [];
const seen = new Set(history.map((a) => a.itemId));
const cfg = (await get("settings")) ?? {
  count: 30,
  strategy: "混合",
  skill: "",
  part: 0,
  delay: [250, 450, 150],
};
const uid = () => crypto.randomUUID();
type Slot = {
  id: string;
  visit: string;
  ms: number;
  flag: boolean;
  choice?: Key | null;
  at?: number;
};
type Run = {
  id: string;
  slots: Slot[];
  pos: number;
  mode: Attempt["mode"];
  rows: Attempt[];
  phase: "quiz" | "pause" | "check" | "result";
  back?: Run;
  offset: number;
};
let run: Run | undefined = await get("run");
let materialError = "";
if (!dev && !(import.meta.env.DEV && import.meta.env.VITE_EMPTY_TEST === "1")) {
  try {
    const next = mergeBooks(books, catalog(), history, !!run);
    if (next !== books) {
      await db.put("data", next, "books");
      books = next;
      questions = indexBooks(books);
    }
  } catch (error) {
    materialError = "教材の自動更新を見送りました。 " + String(error);
  }
}
const main = document.querySelector("main")!,
  foot = document.querySelector("footer")!,
  notice = document.querySelector<HTMLElement>("#notice")!;
function report(e: unknown) {
  notice.textContent = String(e);
}
function save(rows: Attempt[] = []) {
  const t = db.transaction(["data", "answers"], "readwrite");
  void t.objectStore("data").put(run, "run");
  for (const a of rows) void t.objectStore("answers").add(a);
  t.done.catch((e) => {
    pause();
    report("保存失敗。履歴を書き出してください " + e);
  });
}
const esc = (s: unknown) =>
  String(s)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
type Action = () => void;
let actions: Action[] = [],
  hot = new Map<string, Action>(),
  start = 0,
  timer = 0,
  frame = 0,
  locked = false,
  lastAnswer = -Infinity;
function btn(label: string, fn: Action, key = "", cls = "") {
  if (key) hot.set(key, fn);
  return (
    '<button class="' +
    cls +
    '" data-i="' +
    (actions.push(fn) - 1) +
    '">' +
    label +
    "</button>"
  );
}
function clear() {
  actions = [];
  hot.clear();
  foot.innerHTML = "";
  notice.textContent = "";
  cancelAnimationFrame(frame);
  clearTimeout(timer);
  locked = false;
  start = 0;
}
document.onclick = (e) => {
  const b = (e.target as Element).closest("button");
  if (b && !document.hidden && e.detail < 2) actions[Number(b.dataset.i)]?.();
};
document.onkeydown = (e) => {
  const el = e.target as HTMLElement;
  if (
    e.isComposing ||
    e.keyCode === 229 ||
    e.altKey ||
    e.shiftKey ||
    e.ctrlKey ||
    e.metaKey ||
    document.hidden ||
    ["INPUT", "SELECT"].includes(el.tagName)
  )
    return;
  if (e.repeat) {
    e.preventDefault();
    return;
  }
  if (el.tagName === "BUTTON" && e.key === "Enter") return;
  const fn = hot.get(
    /^Numpad[1-4]$/.test(e.code) ? e.code.slice(-1) : e.key.toLowerCase(),
  );
  if (fn && !main.inert) {
    e.preventDefault();
    fn();
  }
};
const active = () => history.filter((a) => !blocked.includes(a.itemId));
const available = () =>
  [...questions.values()].filter((q) => !blocked.includes(q.id));
const pool = () =>
  available().filter(
    (q) =>
      (!cfg.part || q.group.part === cfg.part) &&
      (cfg.strategy !== "分野指定" || !cfg.skill || cfg.skill === q.skillId),
  );
const seconds = (n: number) => (n / 1000).toFixed(2) + "秒";
function stats(a: Attempt[]) {
  const n = a.filter(correct).length;
  return a.length
    ? n +
        " / " +
        a.length +
        " 正解　" +
        Math.round((n / a.length) * 100) +
        "%　中央値 " +
        seconds(median(a.map((x) => x.ms)))
    : "記録なし";
}
function select(label: string, k: string, values: (string | number)[]) {
  return (
    "<label>" +
    label +
    ' <select id="' +
    k +
    '">' +
    values
      .map(
        (v) =>
          '<option value="' +
          esc(v) +
          '" ' +
          (v === cfg[k] ? "selected" : "") +
          ">" +
          esc(v || (k === "count" ? "無制限" : "すべて")) +
          "</option>",
      )
      .join("") +
    "</select></label>"
  );
}
function home() {
  clear();
  run = undefined;
  save();
  const all = available(),
    p = pool(),
    a = active(),
    fresh = p.filter((q) => !seen.has(q.id)).length;
  main.innerHTML =
    "<div class=tag>" +
    (dev ? "開発専用 ・ 正式収録 0 問" : "承認済み教材") +
    "　" +
    books.map((b) => esc(b.id) + " v" + b.version).join(" / ") +
    "</div><h1>演習を始める</h1><nav>" +
    select("Part", "part", [0, 5, 6, 7]) +
    select("問題数", "count", [10, 30, 50, 100, 0]) +
    select("出題", "strategy", ["初見優先", "弱点優先", "分野指定", "混合"]) +
    (cfg.strategy === "分野指定"
      ? select("技能", "skill", ["", ...new Set(all.map((q) => q.skillId))])
      : "") +
    "</nav><p>対象 " +
    p.length +
    " 問　未見 " +
    fresh +
    " 問　除外 " +
    blocked.length +
    " 問<br><small>未見不足時は既出を含めて継続します。弱点優先・混合では復習も出題します。</small></p><nav>" +
    (p.length
      ? btn("通常演習　Enter", () => begin("通常"), "enter", "primary") +
        btn("実戦演習", () => begin("実戦"))
      : "下の教材追加から承認済みJSONを読み込むか、条件を変更してください。") +
    btn("学習記録", analysis) +
    "</nav><section>初見（類題を除く）　" +
    stats(a.filter((x) => x.first && x.mode !== "類題")) +
    "<br>既出　" +
    stats(a.filter((x) => !x.first)) +
    "</section>" +
    "<details><summary>設定 ・ フィードバック時間</summary><nav>" +
    ["正解", "誤答", "保留"]
      .map(
        (v, i) =>
          "<label>" +
          v +
          ' <input type=number min=0 max=10000 value="' +
          cfg.delay[i] +
          '"> ms</label>',
      )
      .join("") +
    "</nav></details>";
  main.querySelectorAll("select").forEach(
    (el) =>
      (el.onchange = () => {
        cfg[el.id] = ["part", "count"].includes(el.id)
          ? Number(el.value)
          : el.value;
        void db.put("data", cfg, "settings");
        home();
      }),
  );
  main.querySelectorAll("input").forEach(
    (el, i) =>
      (el.onchange = () => {
        el.value = String(
          (cfg.delay[i] = Math.max(0, Math.min(10000, Math.round(+el.value)))),
        );
        void db.put("data", cfg, "settings");
      }),
  );
  foot.innerHTML =
    '<label>教材追加 <input type=file accept=".json"></label>' +
    btn("履歴を書き出す", download) +
    '<label>履歴を復元 <input type=file accept=".json"></label>' +
    (blocked.length
      ? btn("除外をすべて解除", async () => {
          blocked = [];
          await db.put("data", blocked, "blocked");
          home();
        })
      : "");
  foot.querySelectorAll("input").forEach(
    (el, i) =>
      (el.onchange = async () => {
        const file = el.files?.[0];
        if (!file) return;
        try {
          main.inert = foot.inert = true;
          const raw = JSON.parse(await file.text());
          if (i) {
            const parsed = backup.parse(raw);
            const ids = new Map(history.map((a) => [a.attemptId, a]));
            const extra = parsed.history.filter((a) => {
              const old = ids.get(a.attemptId);
              check(
                !old || JSON.stringify(old) === JSON.stringify(a),
                "同じ履歴IDの内容が異なります",
              );
              ids.set(a.attemptId, a);
              return !old;
            });
            for (const x of extra) {
              const q = questions.get(x.itemId);
              if (q)
                check(
                  q.book === x.book &&
                    q.skillId === x.skillId &&
                    q.revision >= x.revision &&
                    (q.revision !== x.revision || q.key === x.answer),
                  "先に該当教材の最新版を読み込んでください",
                );
            }
            const merged = [...ids.values()].sort((a, b) => a.at - b.at);
            const known = new Set<string>();
            for (const a of merged) {
              check(
                a.first === !known.has(a.itemId),
                "初見記録が矛盾しています",
              );
              known.add(a.itemId);
            }
            const exclusions = [...new Set([...blocked, ...parsed.blocked])];
            const t = db.transaction(["data", "answers"], "readwrite");
            for (const a of extra) void t.objectStore("answers").add(a);
            void t.objectStore("data").put(exclusions, "blocked");
            await t.done;
            blocked = exclusions;
            history = merged;
            extra.forEach((a) => seen.add(a.itemId));
          } else {
            const next = update(books, parseBook(raw, dev));
            const index = indexBooks(next);
            for (const x of history) {
              const q = index.get(x.itemId);
              if (q)
                check(
                  q.book === x.book &&
                    q.skillId === x.skillId &&
                    q.revision >= x.revision &&
                    (q.revision !== x.revision || q.key === x.answer),
                  "履歴と問題の版が一致しません " + x.itemId,
                );
            }
            await db.put("data", next, "books");
            books = next;
            questions = index;
            cfg.skill = "";
          }
          home();
          notice.textContent = "取込完了";
        } catch (e) {
          report(e);
        } finally {
          main.inert = foot.inert = false;
          el.value = "";
        }
      }),
  );
}
function download() {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(
    new Blob([JSON.stringify({ format: "kabosu-1", history, blocked })], {
      type: "application/json",
    }),
  );
  link.download = "kabosu-history-" + Date.now() + ".json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 2000);
}
function analysis() {
  clear();
  const all = active(),
    a = all.filter((x) => x.mode !== "類題");
  const day = (x: Attempt) => new Date(x.at).toLocaleDateString("sv-SE");
  const misses = new Map<string, string>();
  const later = a.filter((x) => {
    const k = x.skillId;
    const retry = x.first && (misses.get(k) ?? "9999") < day(x);
    if (!correct(x) && !misses.has(k)) misses.set(k, day(x));
    return retry;
  });
  const table = (rows: Map<string, Attempt[]>) =>
    "<table>" +
    [...rows]
      .map(
        ([k, v]) => "<tr><td>" + esc(k) + "</td><td>" + stats(v) + "</td></tr>",
      )
      .join("") +
    "</table>";
  main.innerHTML =
    btn("ホーム", home, "escape") +
    "<h2>学習記録</h2>通常・実戦　" +
    stats(a) +
    "<br>初見　" +
    stats(a.filter((x) => x.first)) +
    "<br>既出　" +
    stats(a.filter((x) => !x.first)) +
    "<br>誤答・保留の翌日以降の同技能初見　" +
    stats(later) +
    "<br>類題練習　" +
    stats(all.filter((x) => x.mode === "類題")) +
    "<h3>技能別（類題を除く）</h3>" +
    table(buckets(a, (x) => x.skillId)) +
    "<h3>日別（類題を含む）</h3>" +
    table(buckets(all, day)) +
    "<h3>誤答・保留</h3><div class=grid>" +
    all
      .filter((x) => !correct(x))
      .reverse()
      .map((x) => {
        const label =
          day(x) +
          "　" +
          esc(x.itemId) +
          " v" +
          x.revision +
          "　" +
          (x.choice ?? "保留") +
          " → " +
          x.answer +
          "　" +
          seconds(x.ms);
        return questions.get(x.itemId)?.revision === x.revision
          ? btn(label, () => review(x, analysis))
          : "<span>" + label + "</span>";
      })
      .join("") +
    "</div>";
}
function begin(mode: Run["mode"], similar?: Question, offset = 0) {
  const p = similar ? [similar] : pool();
  if (!p.length) return home();
  const slots: Slot[] = [],
    limit = similar ? 1 : cfg.count || 100;
  let last = history.at(-1)?.itemId || "";
  while (slots.length < limit) {
    let group = "",
      visit = "";
    for (const q of cycle(p, active(), cfg.strategy, last)) {
      if (group !== q.group.id) {
        visit = uid();
        group = q.group.id;
      }
      slots.push({ id: q.id, ms: 0, flag: false, visit });
      last = q.id;
      if (slots.length === limit) break;
    }
  }
  run = {
    id: uid(),
    mode,
    slots,
    rows: [],
    pos: 0,
    phase: "quiz",
    back: similar ? run : undefined,
    offset,
  };
  quiz();
}
function tick() {
  if (start && run) run.slots[run.pos].ms += performance.now() - start;
  start = 0;
}
function pause() {
  if (run?.phase !== "quiz") return;
  tick();
  if (locked) {
    clearTimeout(timer);
    advance(true);
    return;
  }
  paused();
}
function paused() {
  clear();
  run!.phase = "pause";
  save();
  main.innerHTML =
    "<h1>一時停止</h1><nav>" +
    btn("続きから　Enter", quiz, "enter", "primary") +
    (run!.rows.length ? btn("ここまでの結果", () => finish()) : "") +
    btn("セットを中止", () => {
      if (confirm("未採点の回答は破棄されます。終了しますか？")) home();
    }) +
    "</nav>";
}
document.onvisibilitychange = () => {
  if (document.hidden) pause();
};
window.addEventListener("pagehide", pause);
setInterval(() => {
  if (start && run) {
    tick();
    start = performance.now();
    save();
  }
}, 2000);
function line(t: string, q: Question, focus?: string | readonly Key[]) {
  const i = typeof focus === "string" ? t.indexOf(focus) : -1;
  const format = (s: string) =>
    esc(s).replace(/\{\{(.*?)\}\}/g, (_, id) =>
      id === "gap"
        ? "_______"
        : (id === q.gapId ? "<u>" : "") +
          "［" +
          esc(id) +
          "］" +
          (id === q.gapId ? "</u>" : ""),
    );
  return i < 0
    ? format(t)
    : format(t.slice(0, i)) +
        "<mark>" +
        format(t.slice(i, i + focus!.length)) +
        "</mark>" +
        format(t.slice(i + focus!.length));
}
function sentence(q: Question, focus?: string | readonly Key[]) {
  return (
    (q.group.documents.length
      ? "<div class=docs lang=en>" +
        q.group.documents.map((d) => line(d.text, q, focus)).join("<hr>") +
        "</div>"
      : "") +
    "<div lang=en class=question " +
    (!q.stem ? 'style="min-height:0"' : "") +
    ">" +
    (q.gapId ? "［" + esc(q.gapId) + "］ " : "") +
    line(q.stem, q, focus) +
    "</div>"
  );
}
function quiz() {
  const r = run!,
    s = r.slots[r.pos],
    q = questions.get(s.id)!,
    exam = r.mode === "実戦";
  const scroll = main.querySelector<HTMLElement>(".docs")?.scrollTop ?? 0,
    same = main.dataset.visit === s.visit;
  clear();
  r.phase = "quiz";
  save();
  if (document.hidden) return paused();
  main.dataset.visit = s.visit;
  main.innerHTML =
    "<div class=row><b>" +
    r.mode +
    "　" +
    (r.offset + r.pos + 1) +
    " / " +
    (!cfg.count && r.mode !== "類題" ? "∞" : r.slots.length) +
    '</b><b id="feedback"></b>' +
    btn("一時停止　Esc", pause, "escape") +
    '</div><progress value="' +
    r.pos +
    '" max="' +
    r.slots.length +
    '"></progress>' +
    sentence(q) +
    "<div class=grid>" +
    keys
      .map((k, i) =>
        btn(
          "<kbd>" + (i + 1) + "　" + k + "</kbd>" + esc(q.choices[k]),
          () => answer(k),
          String(i + 1),
          "option" + (s.choice === k ? " selected" : ""),
        ),
      )
      .join("") +
    "</div>";
  if (same && q.group.documents.length)
    main.querySelector(".docs")!.scrollTop = scroll;
  foot.innerHTML =
    btn("保留　Space", () => answer(null), " ") +
    btn(
      s.flag ? "★ 印を外す　F" : "☆ 印を付ける　F",
      () => {
        if (!locked) {
          tick();
          s.flag = !s.flag;
          quiz();
        }
      },
      "f",
    ) +
    (exam
      ? btn("回答一覧", () => list())
      : !cfg.count && r.rows.length
        ? btn("ここまでで終了", () => {
            if (!locked) finish();
          })
        : "");
  frame = requestAnimationFrame(() => {
    if (!document.hidden) start = performance.now();
  });
}
function makeRows(r: Run, slots: Slot[], order: number) {
  return slots.map((s, i) => {
    const q = questions.get(s.id)!,
      first = !seen.has(q.id);
    seen.add(q.id);
    return {
      attemptId: uid(),
      sessionId: r.id,
      groupId: q.group.id,
      itemId: q.id,
      book: q.book,
      version: q.version,
      revision: q.revision,
      skillId: q.skillId,
      level: q.level,
      order: order + i,
      choice: s.choice ?? null,
      answer: q.key,
      ms: Math.round(s.ms),
      flag: s.flag,
      at: r.mode === "実戦" ? Date.now() : s.at!,
      mode: r.mode,
      first,
      visit: s.visit,
    };
  });
}
function commit(rows: Attempt[]) {
  history.push(...rows);
  run!.rows.push(...rows);
  save(rows);
}
function answer(choice: Key | null) {
  if (
    !start ||
    locked ||
    document.hidden ||
    performance.now() - lastAnswer < 85
  )
    return;
  lastAnswer = performance.now();
  tick();
  locked = true;
  const r = run!,
    s = r.slots[r.pos],
    q = questions.get(s.id)!;
  s.choice = choice;
  s.at = Date.now();
  if (r.mode === "実戦") {
    advance();
    return;
  }
  commit(makeRows(r, [s], r.pos + 1));
  const state = choice === null ? 2 : choice === q.key ? 0 : 1;
  main.querySelector("#feedback")!.textContent =
    ["正解", "不正解", "保留"][state] +
    "　選択 " +
    (choice ?? "—") +
    "　正解 " +
    q.key;
  main.querySelectorAll(".option").forEach((el, i) => {
    if (keys[i] === q.key) el.classList.add("correct");
    else if (keys[i] === choice) el.classList.add("error");
  });
  timer = window.setTimeout(() => advance(), cfg.delay[state]);
}
function advance(stop = false) {
  const r = run!;
  if (r.mode === "実戦") {
    const next = r.slots.findIndex((s) => s.choice === undefined);
    if (next < 0 && !cfg.count) {
      extend(r);
      return quiz();
    }
    if (next < 0) return list();
    r.pos = next;
  } else if (r.pos + 1 >= r.slots.length) {
    if (!cfg.count && r.mode === "通常" && !stop)
      return begin("通常", undefined, r.offset + r.slots.length);
    return finish();
  } else r.pos++;
  if (stop) paused();
  else quiz();
}
function extend(r: Run) {
  const last = r.slots.at(-1)!.id;
  const taken = new Set(r.slots.map((s) => s.id));
  const all = pool(),
    remaining = all.filter((q) => !taken.has(q.id));
  const batch = cycle(
    remaining.length ? remaining : all,
    active(),
    cfg.strategy,
    last,
  );
  r.pos = r.slots.length;
  let group = "",
    visit = "";
  for (const q of batch.slice(0, 100)) {
    if (q.group.id !== group) {
      group = q.group.id;
      visit = uid();
    }
    r.slots.push({ id: q.id, ms: 0, flag: false, visit });
  }
}
function list() {
  tick();
  clear();
  const r = run!;
  r.phase = "check";
  save();
  main.innerHTML =
    "<h2>回答を確認</h2>番号を選んで修正できます。<nav>" +
    r.slots
      .map((s, i) =>
        btn(
          i +
            1 +
            "　" +
            (s.choice === undefined ? "未回答" : (s.choice ?? "保留")) +
            (s.flag ? " ★" : ""),
          () => {
            r.pos = i;
            quiz();
          },
        ),
      )
      .join("") +
    "</nav>" +
    (!cfg.count &&
    r.slots.some((s) => s.choice !== undefined) &&
    r.slots.some((s) => s.choice === undefined)
      ? btn("回答済みを採点", () => {
          r.slots = r.slots.filter((s) => s.choice !== undefined);
          finish();
        })
      : "") +
    (r.slots.every((s) => s.choice !== undefined)
      ? btn("採点する　Enter", () => finish(), "enter", "primary")
      : "") +
    btn("一時停止", paused, "escape");
}
function finish() {
  tick();
  const r = run!;
  r.phase = "result";
  if (r.mode === "実戦") commit(makeRows(r, r.slots, 1));
  result();
}
function result() {
  clear();
  const r = run!;
  r.phase = "result";
  save();
  const rows = r.rows.filter((x) => !blocked.includes(x.itemId));
  const baseline = buckets(
    active().filter((x) => x.first && correct(x) && x.mode !== "類題"),
    (x) => x.skillId + "/" + x.level,
  );
  const visits = buckets(r.rows, (x) => x.visit);
  const sorted = rows
    .map((x) => {
      const sample = baseline.get(x.skillId + "/" + x.level) ?? [];
      const mid = sample.length >= 5 ? median(sample.map((v) => v.ms)) : 0;
      const slow = correct(x) && mid && x.ms > mid * 1.5;
      return {
        x,
        mid,
        n: sample.length,
        slow,
        rank: !correct(x) ? (x.choice ? 0 : 1) : x.flag ? 2 : slow ? 3 : 4,
      };
    })
    .sort((a, b) => a.rank - b.rank);
  main.innerHTML =
    "<div class=tag>" +
    r.mode +
    "　結果</div><h2>" +
    stats(rows) +
    "</h2><nav>" +
    (r.back
      ? btn(
          "元の結果へ",
          () => {
            run = r.back;
            result();
          },
          "enter",
          "primary",
        )
      : pool().length
        ? btn(
            "次のセット　Enter",
            () => begin(r.mode === "類題" ? "通常" : r.mode),
            "enter",
            "primary",
          )
        : "") +
    (sorted[0]?.rank < 4
      ? btn(
          "誤答・保留・印・遅い正解を確認",
          () => review(sorted[0].x, result),
          "r",
        )
      : "") +
    btn("ホーム", home, "escape") +
    "</nav><div class=grid>" +
    sorted
      .map(({ x, mid, n, slow }) => {
        const doc =
          questions.get(x.itemId)!.group.part > 5
            ? "　文書 " +
              seconds(visits.get(x.visit)!.reduce((s, a) => s + a.ms, 0))
            : "";
        return btn(
          "<span class=row><b>" +
            x.order +
            "　" +
            (correct(x) ? "正解" : x.choice ? "不正解" : "保留") +
            (x.flag ? " ★" : "") +
            (slow ? " 遅め" : "") +
            "</b>" +
            (x.choice ?? "—") +
            " → " +
            x.answer +
            "<small>" +
            (x.first ? "初見" : "既出") +
            "　" +
            seconds(x.ms) +
            (mid ? "（基準 " + seconds(mid) + " / " + n + "件）" : "") +
            doc +
            "</small></span>" +
            esc(questions.get(x.itemId)!.feedback.summary),
          () => review(x, result),
        );
      })
      .join("") +
    "</div>";
}
function review(x: Attempt, back: Action, step = 0) {
  clear();
  const q = questions.get(x.itemId)!,
    f = q.feedback,
    focus = f.steps[step]?.focus;
  const similar = available().find(
    (v) =>
      v.skillId === q.skillId &&
      !seen.has(v.id) &&
      v.group.id !== q.group.id &&
      !v.group.items.some((item) => seen.has(item.id)),
  );
  const next = () => review(x, back, Math.min(f.steps.length, step + 1)),
    prev = () => review(x, back, Math.max(0, step - 1));
  main.innerHTML =
    "<div class=row><b>解説　" +
    (step + 1) +
    " / " +
    (f.steps.length + 1) +
    "</b>" +
    btn("戻る　Esc", back, "escape") +
    "</div>" +
    sentence(q, focus) +
    "<div class=row>" +
    keys
      .map((k) => {
        const word = k + "　" + esc(q.choices[k]);
        return (
          '<span class="' +
          (k === q.key ? "correct" : k === x.choice ? "error" : "") +
          '">' +
          (Array.isArray(focus) && focus.includes(k)
            ? "<mark><u>" + word + "</u></mark>"
            : word) +
          "</span>"
        );
      })
      .join("") +
    "</div><section>選択 " +
    (x.choice ?? "保留") +
    "　正解 " +
    q.key +
    "　" +
    esc(f.summary) +
    (x.choice && !correct(x)
      ? "<p>選んだ語　" + esc(f.wrong[x.choice]) + "</p>"
      : "") +
    "</section><p>" +
    esc(f.steps[step]?.why ?? "次の初見問題では　" + f.transfer) +
    "</p><nav>" +
    (step ? btn("前へ", prev) : "") +
    (step < f.steps.length ? btn("次へ　Space", next, " ", "primary") : "") +
    (similar
      ? btn("別の1問", () => begin("類題", similar), "n")
      : "未見の類題なし") +
    "</nav>";
  hot.set("arrowright", next);
  hot.set("arrowleft", prev);
  hot.set("arrowdown", next);
  hot.set("arrowup", prev);
  foot.innerHTML =
    esc(q.id) +
    "　rev." +
    q.revision +
    btn("問題を報告して除外", async () => {
      blocked.push(q.id);
      await db.put("data", blocked, "blocked");
      back();
    });
}
if (run?.phase === "result") result();
else if (run?.phase === "check") list();
else if (
  run?.phase === "quiz" &&
  run.mode !== "実戦" &&
  run.rows.length > run.pos
)
  advance(true);
else if (run) paused();
else home();
if (materialError) report(materialError);
