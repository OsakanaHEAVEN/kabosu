import { combineRecords, markSeen } from "./records";
import {review as audioReview,clearSelection,study,card,spoken,records,audioBook,type Item,type Records} from "./study"
import {listen,listeningConditions} from "./listen"
import icon from "./kabosu.webp?inline";
import { followSystem, setMotion, decision, beforeHome, enterStudy, fillResults, guide } from "./motion";
import { volume, skillName, status } from "./shelf";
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
  readingBatch,
  readingCount,
  readingScope,
  readingTransfer,
  buckets,
  median,
  correct,
} from "./core";
document.querySelector<HTMLImageElement>("#logo img")!.src = icon;
const favicon = document.createElement("link");
favicon.rel = "icon";
favicon.href = icon;
document.head.append(favicon);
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
let rec: Records = records.parse(
  (await get("records")) ?? { shown: [], practice: [], audio: [] },
);
let voices: Awaited<ReturnType<typeof audioBook>>[] =
  (await get("voices")) ?? [];
const order = new Map<string, string[]>((await get("order")) ?? []);
markSeen(seen,rec);
const persist = async () => {
  await db.put("data", rec, "records");
};
let pendingPresentation: Promise<void> | undefined;
async function present(q: Item, path: string) {
  if (!seen.has(q.id)) {
    rec.shown.push({
      book: q.book,
      id: q.id,
      revision: q.revision,
      at: Date.now(),
      path,
    });
    seen.add(q.id);
  }
  await persist();
  if (path !== "閲覧") return;
  refreshCounts();
}
let refreshCounts=()=>{},disposeMap=()=>{},closeMap=()=>false;
const cfg = (await get("settings")) ?? {
  count: 10,
  strategy: "混合",
  skill: "",
  part: 0,
  delay: [250, 900, 150],
  audioLead: 200,
};
followSystem(() => cfg.motion);
const pendingKey = (dev ? "demo" : "pc") + "-pending-settings";
function storeSettings() {
  const pending = JSON.stringify(cfg);
  sessionStorage.setItem(pendingKey, pending);
  void db
    .put("data", cfg, "settings")
    .then(() => {
      if (sessionStorage.getItem(pendingKey) === pending)
        sessionStorage.removeItem(pendingKey);
    })
    .catch(report);
}
const pendingSettings = sessionStorage.getItem(pendingKey);
if (pendingSettings) {
  Object.assign(cfg, JSON.parse(pendingSettings));
  storeSettings();
}
const uid = () => crypto.randomUUID();
type Slot = {
  id: string;
  visit: string;
  ms: number;
  flag: boolean;
  first?:boolean;
  deferred?: boolean;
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
  transferId?: string;
  offset: number;
};
let run: Run | undefined = await get("run");
if(run&&sessionStorage.getItem("kabosu-ended")===run.id)run=undefined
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
const personal = import.meta.env.MODE === "personal" ? await import("./personal/app") : undefined;
let personalPack: import("./personal/pack").Pack | undefined;
if (personal) {
  try {
    const loaded = await personal.load(db, voices, new Set(questions.keys()));
    personalPack = loaded.pack;
    voices = loaded.voices;
  } catch (e) {
    materialError = "個人教材を更新できませんでした。 " + String(e);
    try {
      personalPack = await personal.restore(db);
      if (personalPack) materialError += " 保存済みの版で再開できます。";
    } catch (restoreError) {
      materialError += " " + String(restoreError);
    }
  }
}
function identity(books=voices) {
  return personal && personalPack
    ? personal.audioIdentity(personalPack,books)
    : {visible:books,convert:(value:Records)=>value};
}
let activeVoices=voices;
try {
  const catalogue=identity();
  const normalized=combineRecords(catalogue.convert(rec));
  if(JSON.stringify(rec)!==JSON.stringify(normalized)) await db.put("data",normalized,"records");
  rec=normalized;
  activeVoices=catalogue.visible;
  markSeen(seen,rec);
} catch(error) {
  materialError+=" 音声履歴の移行を見送りました。"+String(error);
  activeVoices=[];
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
    label.replace(/　(Enter|Esc|Space|F)$/,'　<kbd>$1</kbd>') +
    "</button>"
  );
}
function clear() {
  disposeMap();disposeMap=()=>{};closeMap=()=>false;
  main.className = "";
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
  if (b?.dataset.i !== undefined && !document.hidden && e.detail < 2)
    actions[Number(b.dataset.i)]?.();
};
document.onkeydown = (e) => {
  if(document.querySelector("dialog.viewer[open]"))return
  if(e.key==="Escape" && !e.repeat && !e.isComposing && main.classList.contains("home")){
    if(!main.querySelector(".map-detail") && main.querySelector("#conditions:not([hidden])")){main.querySelector<HTMLButtonElement>(".conditions-toggle")?.click();return}
    if((main.querySelector(".map-detail")&&window.history.state?.viewer)||(cfg.volume&&window.history.state?.zoom)){e.preventDefault();window.history.back();return}
    if(closeMap()){e.preventDefault();return}
  }
  if(main.querySelector(".map-detail"))return
  const el = e.target as HTMLElement;
  if (
    e.isComposing ||
    e.keyCode === 229 ||
    e.altKey ||
    (e.shiftKey && !/^[A-DF]$/i.test(e.key)) ||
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
  const letter = main.classList.contains("quiz") && /^[a-d]$/i.test(e.key);
  const fn = hot.get(
    letter
      ? String(keys.indexOf(e.key.toUpperCase() as Key) + 1)
      : /^Numpad[1-4]$/.test(e.code)
        ? e.code.slice(-1)
        : e.key.toLowerCase(),
  );
  if (fn && !main.inert) {
    e.preventDefault();
    fn();
  }
};
const optionLabel = (key: Key | null) =>
  key ? "(" + key + ")" : "保留";
const active = () => history.filter((a) => !blocked.includes(a.itemId));
const enabled=(q:Question)=>!q.heldReason&&!blocked.includes(q.id)&&!(q.intent&&localStorage.getItem("kabosu.p5")==="off"&&q.group.part===5)
const available = () => [...questions.values()].filter(enabled);
const pool = () =>
  readingScope(available(),
    (q) =>
      (!cfg.part || q.group.part === cfg.part) &&
      (!cfg.volume || volume(q) === cfg.volume) &&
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
          esc(
            k === "skill" && v
              ? skillName(String(v))
              : v === "混合"
                ? "初見と復習"
                : v || (k === "count" ? "無制限" : "すべて"),
          ) +
          "</option>",
      )
      .join("") +
    "</select></label>"
  );
}
const mapView = { select: false, filter: "" };
let zoomOrigin: { part: number; name: string; y: number } | undefined;
function home(conditions = false) {
  const settle = beforeHome(main);
  clear();
  if (run) sessionStorage.setItem("kabosu-ended", run.id);
  run = undefined;
  save();
  if (cfg.part === 2 && localStorage.getItem("kabosu.audio") === "off") {
    cfg.part = 0;
    cfg.volume = "";
  }
  const all = available(),
    p = pool(),
    a = active();
  main.className = "home";
  const latest = new Map(a.map((x) => [x.itemId, x]));
  const audioEnabled = localStorage.getItem("kabosu.audio") !== "off";
  const parts = [
    ...(audioEnabled ? [2] : []),
    5,
    6,
    ...(all.some((q) => q.group.part === 7) ? [7] : []),
  ];
  const shown = all.filter((q) => !cfg.part || q.group.part === cfg.part);

  const audio = audioEnabled ? spoken(activeVoices) : [];
  const assigned = new Set([...order.values()].flat());
  for (const q of [...questions.values(), ...audio]) {
    const c = card(q);
    if (!order.has(c)) order.set(c, []);
    const ids = order.get(c)!;
    if (!assigned.has(q.id)) {
      ids.push(q.id);
      assigned.add(q.id);
    }
  }
  if ([...order.values()].some((ids) => ids.length))
    void db.put("data", [...order], "order").catch(report);
  const browser = study(
    [...all, ...audio],
    order,
    latest,
    seen,
    rec,
    present,
    persist,
    sentence,
  );
  const browse = localStorage.getItem("kabosu.slots") !== "off";
  const listening = cfg.part === 2;
  main.dataset.audioCount=String(audio.length);
  const scopeItems: Item[] = listening
    ? audio
    : !cfg.part && !cfg.volume && !cfg.skill
      ? [...p, ...audio]
      : p;
  const answered = new Set([...latest.keys(), ...rec.audio.map((t) => t.id)]);
  let audioIds: string[] = [];
  const addBook = () =>
    main.querySelector<HTMLInputElement>(".settings-tools input[type=file]")?.click();
  const startAudio = (previous = false) => {
    if (
      !previous &&
      !main
        .querySelector<HTMLInputElement>(".sound-options input")
        ?.reportValidity()
    )
      return;
    if (main.querySelector(".map-detail")) closeMap();
    if (audioIds.length)
      void listen(
        audio,
        rec,
        seen,
        db,
        () => home(),
        cfg.delay,
        audioIds,
        previous,
        cfg.audioLead ?? 200,
      );
  };

  const scope = (part: number, book = "") => {
    if (!book) {
      zoomOrigin = undefined;
      if (window.history.state?.zoom || window.history.state?.viewer)
        window.history.replaceState(null, "");
    }
    if(part!==cfg.part)mapView.filter="";
    cfg.part = part;
    cfg.volume = book;
    cfg.skill = "";
    storeSettings();
    home();
    window.scrollTo(0,0);
  };
  const selected = shown.filter((q) => volume(q) === cfg.volume);
  const skillIds = [
    ...new Set((selected.length ? selected : shown).map((q) => q.skillId)),
  ];
  const bySkill = buckets(
    all.filter((q) => q.group.part === 5),
    (q) => q.skillId,
  );
  const inventory = [...bySkill]
    .map(([id, qs]) => ({
      id,
      n: qs.length,
      f: new Set(qs.map((q) => q.familyId ?? q.id)).size,
      u: qs.filter((q) => !seen.has(q.id)).length,
    }))
    .sort((a, b) => a.f - b.f || a.n - b.n);
  const title = listening
    ? "応答問題"
    : cfg.strategy === "分野指定" && cfg.skill
      ? skillName(cfg.skill)
      : cfg.volume ||
        (cfg.part === 5
          ? "短文穴埋め"
          : cfg.part === 6
            ? "長文穴埋め"
            : cfg.part === 7
              ? "読解"
              : "全教材");
  main.innerHTML =
    '<div class="row parts"><nav aria-label="出題範囲">' +
    (personal && personalPack ? btn("個人教材", () => {
      void personal.openStudy(db, personalPack!, () => scope(2), cfg.delay).catch(report);
    }, "p", "primary") : "") +
    btn("すべて", () => scope(0), "", !cfg.part ? "current" : "") +
    parts
      .map((part) =>
        btn(
          "Part " + part,
          () => scope(part),
          "",
          cfg.part === part ? "current" : "",
        ),
      )
      .join("") +
    '</nav><small id="total">' +
    scopeItems.filter((q) => answered.has(q.id)).length +
    " / " +
    scopeItems.length +
    " 問</small></div>" +
    '<div class="desk"><div><h2>' +
    esc(title) +
    '</h2><small>未見 <span id="fresh"></span> 問</small></div>' +
    (listening && !audio.length
      ? '<div class="empty-audio">音声教材が未登録です。' +
        btn("教材を追加", addBook) +
        "</div>"
      : '<nav class="launch">' +
        (listening
          ? btn("通常演習 <kbd>Enter</kbd>", () => startAudio(), "enter", "primary")
          : p.length
            ? btn("通常演習 <kbd>Enter</kbd>", () => begin("通常"), "enter", "primary") +
              btn("実戦演習", () => begin("実戦"),"","secondary")
            : "この範囲の教材はありません") +
        btn("条件", toggleConditions, "", "conditions-toggle") +
        "</nav>") +
    '</div>' +
    (!listening&&p.length?'<small class="mode-help">'+(p.some(q=>q.group.items.length>1)?"共通資料の正誤はセット終了後に表示します。":"通常は1問ごとに判定し、実戦は最後にまとめて採点します。")+'</small>':"")+
    '<small id="set-summary"></small>' +
    '<div id="conditions" ' +
    (conditions ? "" : "hidden") +
    '><nav class="start" ' +
    (listening ? "hidden" : "") +
    ">" +
    '<div class="count-control"><span>問題数</span><div class="count-options">' +
    [5, 10, 30]
      .map((n) =>
        btn(String(n), () => setCount(n), "", "count-preset count-" + n),
      )
      .join("") +
    '<input id="count" aria-label="指定問題数" type="number" min="1" max="9999" placeholder="無制限" value="' +
    (cfg.count || "") +
    '"' +
    (cfg.count ? " required" : "") +
    ">" +
    btn("無制限", () => setCount(0), "", "count-preset count-0") +
    "</div></div>" +
    '<label>1問の目標（秒） <input id="goal" type="number" min="1" max="9999" placeholder="例 20" value="' +
    (cfg.secondsPerQuestion || "") +
    '"></label>' +
    select("出題順", "strategy", ["初見優先", "弱点優先", "分野指定", "混合"]) +
    (cfg.strategy === "分野指定"
      ? select("技能", "skill", ["", ...skillIds])
      : "") +
    '</nav><nav class="sound-options" ' +
    (listening ? "" : "hidden") +
    "></nav></div>" +
    (browse && scopeItems.length ? '<section id="atlas" aria-label="問題マップ"></section>' : "") +
    '<div class="row lower">' +
    btn("学習記録", analysis) +
    (listening && rec.audio.length
      ? btn("前回の結果", () => startAudio(true))
      : "") +
    "<small>" +
    (dev ? "開発専用 ・ 正式収録 0 問" : "") +
    "</small></div>" +
    "<details><summary>設定・教材情報</summary>" +
    "<p>" +
    [...books, ...activeVoices].map((b) => esc(b.id) + " v" + b.version).join(" / ") +
    "　除外 " +
    blocked.length +
    " 問</p>" +
    "初見（類題を除く）　" +
    stats(a.filter((x) => x.first && x.mode !== "類題")) +
    "<br>既出　" +
    stats(a.filter((x) => x.first === false)) +
    "<p>フィードバック時間</p><nav>" +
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
    '<label>Part 2 音声開始ディレイ <input id="audio-lead" type=number min=0 max=5000 value="' +
    (cfg.audioLead ?? 200) +
    '"> ms</label>' +
    "</nav><p>" +
    select("アニメーション", "motion", ["システムに従う", "オン", "オフ"]) +
    '<small id="motion-state" role="status"></small></p>' +
    '<div class="settings-tools">' +
    btn("教材追加", addBook, "", "file-action") +
    '<input type=file hidden aria-label="教材追加" accept=".json">' +
    btn("履歴を書き出す", download, "", "file-action") +
    btn(
      "履歴を復元",
      () =>
        main
          .querySelectorAll<HTMLInputElement>(".settings-tools input[type=file]")[1]
          ?.click(),
      "",
      "file-action",
    ) +
    '<input type=file hidden aria-label="履歴を復元" accept=".json">' +
    (blocked.length
      ? btn(
          "除外をすべて解除",
          async () => {
            blocked = [];
            await db.put("data", blocked, "blocked");
            home();
          },
          "",
          "file-action",
        )
      : "") +
    "</div>" +
    '<div class="reset-row">' +
    btn("学習状況をリセット", resetLearning, "", "reset") +
    "</div>" +
    (inventory.length
      ? "<section class=inventory><h3>Part 5 技能別の問題数</h3>" +
        inventory
          .map(
            (x) =>
              "<p>" +
              esc(skillName(x.id)) +
              "　" +
              x.n +
              " 問・" +
              x.f +
              " 系列・未見 " +
              x.u +
              "</p>",
          )
          .join("") +
        "</section>"
      : "") +
    "</details>";
  setMotion(cfg.motion);
  const panel = main.querySelector<HTMLElement>("#conditions")!;
  const trigger = main.querySelector<HTMLButtonElement>(".conditions-toggle");
  function toggleConditions() {
    if (!panel.hidden && panel.querySelector("input:invalid")) {
      panel.querySelector<HTMLInputElement>("input:invalid")!.reportValidity();
      return;
    }
    panel.hidden = !panel.hidden;
    trigger?.setAttribute("aria-expanded", String(!panel.hidden));
  }
  trigger?.setAttribute("aria-controls", "conditions");
  trigger?.setAttribute("aria-expanded", String(!panel.hidden));
  main
    .querySelectorAll(".parts button")
    .forEach((b) =>
      b.setAttribute("aria-pressed", String(b.classList.contains("current"))),
    );
  let updateAudio = () => {};
  refreshCounts = () => {
    if (!main.querySelector("#fresh")) return;
    updateAudio();
    main.querySelector("#fresh")!.textContent = String(
      scopeItems.filter((q) => !seen.has(q.id)).length,
    );
    main
      .querySelectorAll<HTMLElement>(".cell.empty")
      .forEach((b) => b.classList.toggle("viewed", seen.has(b.dataset.id!)));
  };
  if (listening && audio.length) {
    updateAudio = listeningConditions(
      main.querySelector(".sound-options")!,
      audio,
      rec,
      seen,
      (ids, summary) => {
        audioIds = ids;
        if(trigger)trigger.textContent="条件 "+(localStorage.getItem("kabosu.audio.count")??"10")+"問";
        main.querySelector("#set-summary")!.textContent = summary;
      },
    );
  }
  if (browse && scopeItems.length) {
    const map = browser.mount(
      main.querySelector("#atlas")!,
      new Set(scopeItems.map((q) => q.id)),
      cfg.volume,
      (part, name) => {
        zoomOrigin = { part: cfg.part, name, y: scrollY };
        scope(part, name);
        const region = main.querySelector<HTMLElement>(".zoomed .map-grid");
        region
          ?.querySelector<HTMLElement>("button:enabled")
          ?.focus({ preventScroll: true });
        window.scrollTo(0, 0);
      },
      () => {
        const origin = zoomOrigin;
        scope(origin?.part ?? 0);
        const target = Array.from(
          main.querySelectorAll<HTMLElement>(".district-title"),
        ).find((b) => b.dataset.name === origin?.name);
        window.scrollTo(0, origin?.y ?? 0);
        target?.focus({ preventScroll: true });
      },
      refreshCounts,
      mapView,
    );
    disposeMap = map.dispose;
    closeMap = () => {
      if (map.closeDetail()) return true;
      if (cfg.volume) return map.shrink();
      if (!panel.hidden) {
        toggleConditions();
        trigger?.focus();
        return true;
      }
      return false;
    };
  }
  refreshCounts();
  settle();
  const countInput = main.querySelector<HTMLInputElement>("#count")!;
  const goal = main.querySelector<HTMLInputElement>("#goal")!;
  function markCount(n: number) {
    if (!listening) {
      const actual = n > 0 ? readingCount(p, n) : n;
      main.querySelector("#set-summary")!.textContent = actual > 0 && (actual !== n || cfg.part === 6 || cfg.part === 7)
        ? "実施 " + actual + " 問　資料ごとに出題"
        : "";
    }
    if(!listening&&trigger&&n>=0)trigger.textContent="条件 "+(n?n+"問":"無制限");
    for (const el of main.querySelectorAll<HTMLButtonElement>(".count-preset"))
      el.setAttribute("aria-pressed", String(el.classList.contains("count-" + n)));
  }
  function setCount(n: number) {
    cfg.count = n;
    countInput.value = n ? String(n) : "";
    countInput.required = n !== 0;
    markCount(n);
    storeSettings();
  }
  markCount(cfg.count);
  countInput.oninput = () => {
    if (countInput.value !== "" || countInput.validity.badInput)
      countInput.required = true;
    if (!countInput.validity.valid || !Number.isFinite(countInput.valueAsNumber)) {
      markCount(countInput.value === "" && !countInput.required ? 0 : -1);
      return;
    }
    cfg.count = countInput.valueAsNumber;
    markCount(cfg.count);
    storeSettings();
  };
  goal.oninput = () => {
    if (!goal.validity.valid) return;
    cfg.secondsPerQuestion = goal.valueAsNumber || 0;
    storeSettings();
  };
  for (const field of [goal, countInput]) {
    field.onkeydown = (e) => {
      if (e.key === "Enter") {
        e.stopPropagation();
        if (field.reportValidity()) field.blur();
      }
    };
  }
  main.querySelectorAll<HTMLSelectElement>(".start select,#motion").forEach(
    (el) =>
      (el.onchange = () => {
        cfg[el.id] = el.id === "part"
          ? Number(el.value)
          : el.value;
        if (el.id === "strategy") cfg.skill = "";
        storeSettings();
        if (el.id === "motion") {
          setMotion(cfg.motion);
          return;
        }
        home(true);
      }),
  );
  main.querySelectorAll<HTMLInputElement>("main > details input").forEach(
    (el, i) => {
      if (el.id === "audio-lead") {
        el.onchange = () => {
          el.value = String(
            (cfg.audioLead = Math.max(0, Math.min(5000, Math.round(+el.value)))),
          );
          storeSettings();
        };
        return;
      }
      if (el.type === "file") return;
      el.onchange = () => {
        el.value = String(
          (cfg.delay[i] = Math.max(0, Math.min(10000, Math.round(+el.value)))),
        );
        storeSettings();
      };
    },
  );
  main.querySelectorAll<HTMLInputElement>(".settings-tools input[type=file]").forEach(
    (el, i) =>
      (el.onchange = async () => {
        const file = el.files?.[0];
        if (!file) return;
        try {
          main.inert = foot.inert = true;
          const raw = JSON.parse(await file.text());
          if (i) {
            const parsed = backup.parse(raw);
            const lr = personal && raw.lr !== undefined
              ? personal.mergeLog(personalPack, await get("lr-log"), raw.lr)
              : undefined;
            const incoming = records.parse(
              raw.records ?? { shown: [], practice: [], audio: [] },
            );
            const { convert }=identity();
            const mergedRec=combineRecords(convert(rec),convert(incoming));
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
                a.first === undefined ||
                  a.first === !known.has(a.itemId) ||
                  (!a.first && mergedRec.shown.some((r) => r.id === a.itemId)),
                "初見記録が矛盾しています",
              );
              known.add(a.itemId);
            }
            const exclusions = [...new Set([...blocked, ...parsed.blocked])];
            const t = db.transaction(["data", "answers"], "readwrite");
            for (const a of extra) void t.objectStore("answers").add(a);
            if (lr) void t.objectStore("data").put(lr, "lr-log");
            void t.objectStore("data").put(mergedRec, "records");
            void t.objectStore("data").put(exclusions, "blocked");
            await t.done;
            rec = mergedRec;
            markSeen(seen,rec);
            blocked = exclusions;
            history = merged;
            extra.forEach((a) => seen.add(a.itemId));
          } else {
            if (raw.part === 2) {
              check(
                !(await get("listen")),
                "中断した音声演習を終了してください",
              );
              const b = await audioBook(raw, dev);
              check(!personalPack || b.id!==personalPack.id+".p2","個人用音声は教材パックから更新してください");
              const rest = voices.filter((x) => x.id !== b.id);
              const old = voices.find((x) => x.id === b.id);
              const visible=identity([...rest,b]).visible;
              if(!visible.includes(b)) {
                home();
                notice.textContent="取込完了　同じ原典を登録済みのため出題を統合しました";
                return;
              }
              check(!old || b.version > old.version, "教材版が古いです");
              const audio = spoken([...rest, b]);
              const used = new Set(questions.keys());
              for (const q of audio) {
                check(!used.has(q.id), q.id + " ID重複");
                used.add(q.id);
              }
              for (const q of spoken(old ? [old] : [])) {
                const n = audio.find((x) => x.id === q.id);
                if (n)
                  check(
                    n.audio.src === q.audio.src ||
                      n.audio.version > q.audio.version,
                    q.id+" 音声版を更新してください",
                  );
              }
              await db.put("data", [...rest, b], "voices");
              voices = [...rest, b];
              activeVoices=visible;
              home();
              notice.textContent = "取込完了";
              return;
            }
            check(
              raw.schemaVersion !== 2 ||
                localStorage.getItem("kabosu.p5") !== "off",
              "Part 5 v2 は停止中です",
            );
            const next = update(books, parseBook(raw, dev));
            const index = indexBooks(next);
            check(
              spoken(voices).every((q) => !index.has(q.id)),
              "音声ID重複",
            );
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
async function resetLearning() {
  if (
    !confirm(
      "学習履歴、途中の演習、除外した問題をすべて削除します。教材と設定は残ります。元に戻せません。リセットしますか？",
    )
  )
    return;
  try {
    main.inert = foot.inert = true;
    const t = db.transaction(["data", "answers"], "readwrite");
    void t.objectStore("answers").clear();for(const k of ["records","listen"])void t.objectStore("data").delete(k);
    void t.objectStore("data").delete("run");
    if (personal) void t.objectStore("data").delete("lr-log");
    void t.objectStore("data").put([], "blocked");
    await t.done;
    history = [];
    blocked = [];
    rec={shown:[],practice:[],audio:[]};
    clearSelection();mapView.select=false;mapView.filter=""
    seen.clear();
    run = undefined;
    home();
    main.querySelector("details")?.setAttribute("open", "");
    notice.textContent = "学習状況をリセットしました";
  } catch (e) {
    report(e);
  } finally {
    main.inert = foot.inert = false;
  }
}
function download() {
  if (personal && personalPack) {
    const pack = personalPack;
    void get("lr-log").then(l => personal.downloadBackup(
      { format: "kabosu-1", history, blocked, records:rec }, personal.snapshotLog(pack, l)
    )).catch(report);
    return;
  }

  const link = document.createElement("a");
  link.href = URL.createObjectURL(
    new Blob([JSON.stringify({ format: "kabosu-1", history, blocked, records:rec })], {
      type: "application/json",
    }),
  );
  link.download = "kabosu-history-" + Date.now() + ".json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 2000);
}
function exportResults(rows: Attempt[], mode: string) {
  const plain = (t: string) =>
    t.replace(/\{\{(.*?)\}\}/g, (_, id) =>
      id === "gap" ? "_______" : "[" + id.replace(/^q(\d+)$/, "$1") + "]",
    );
  const documents = new Set<string>();
  const body = rows.map((x, i) => {
    const q = questions.get(x.itemId)!,
      f = q.feedback,
      mark = correct(x) ? "✓ 正解" : x.choice ? "× 誤答" : "− 保留";
    const docs = q.group.documents
      .filter((d) => !documents.has(d.id))
      .map((d) => {
        documents.add(d.id);
        return "\n" + plain(d.text) + "\n";
      })
      .join("");
    if(!canReview(q) || q.heldReason) return "## "+(i+1)+". "+(q.heldReason??"文書の全問回答後に共通解説を表示します");
    return [
      "## " + (i + 1) + ". " + mark,
      "",
      "- 回答時間: " + seconds(x.ms),
      "- 自分の答え: " + optionLabel(x.choice) + (x.choice ? " " + q.choices[x.choice] : ""),
      "- 正解: " + optionLabel(q.key) + " " + q.choices[q.key],
      "- 分野: " + skillName(q.skillId) + "（" + (x.first === undefined ? "不明" : x.first ? "初見" : "既出") + (x.flag ? "・印あり" : "") + "）",
      docs,
      (q.gapId ? "[" + q.gapId.replace(/^q(\d+)$/, "$1") + "] " : "") + plain(q.stem),
      "",
      ...keys.map((k) => "- " + optionLabel(k) + " " + q.choices[k]),
      "",
      "**解説:** " + f.summary,
      ...(x.choice && !correct(x) && f.wrong[x.choice]
        ? ["", "**選んだ語:** " + f.wrong[x.choice]]
        : []),
      "",
      ...f.steps.map((step, j) => (j + 1) + ". " + step.why),
      "",
      "**次の初見問題では:** " + f.transfer,
    ].join("\n");
  });
  const text = [
    "# kabosu " + mode + " 結果",
    "",
    rows.filter(correct).length + " / " + rows.length + " 正解",
    "",
    ...body,
    "",
  ].join("\n\n");
  const link = document.createElement("a");
  link.href = URL.createObjectURL(
    new Blob([text], { type: "text/markdown;charset=utf-8" }),
  );
  link.download = "kabosu-result-" + Date.now() + ".md";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 2000);
}
function analysis() {
  guardBack();
  clear();
  const all = active(),
    a = all.filter((x) => x.mode !== "類題");
  const day = (x: { at: number }) => new Date(x.at).toLocaleDateString("sv-SE");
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
        ([k, v]) =>
          "<tr><td>" +
          esc(skillName(k)) +
          "</td><td>" +
          stats(v) +
          "</td></tr>",
      )
      .join("") +
    "</table>";
  const audio = localStorage.getItem("kabosu.audio") === "off" ? [] : rec.audio;
  const tracks = new Map(spoken(activeVoices).map((q) => [q.id, q]));
  const heading = btn("ホーム", home, "escape") + "<h2>学習記録</h2>";
  if (!all.length && !audio.length) {
    main.innerHTML =
      heading +
      '<p class="record-empty">まだ解答の記録がありません。演習を終えると、ここから誤答と保留を復習できます。</p>';
    return;
  }
  const missed = [
    ...all.filter((x) => !correct(x)),
    ...audio.filter((x) => x.choice !== x.answer),
  ].sort((a, b) => b.at - a.at);
  const entries = missed
    .map((x) => {
      const stamp = day(x) + "　" + (x.choice ? "誤答" : "保留");
      const link = (part: number, stem: string, action: Action) =>
        btn(
          "<small>" +
            stamp +
            "　Part " +
            part +
            '</small><span lang="en">' +
            esc(stem.replace(/\{\{.*?\}\}/g, "_______")) +
            "</span><strong>復習する →</strong>",
          action,
          "",
          "record-link",
        );
      const unavailable = "<p>" + stamp + "　この版の教材がありません。</p>";
      if ("itemId" in x) {
        const q = questions.get(x.itemId);
        if (!q || (q.revision !== x.revision && !(q.compatibleFrom && q.compatibleFrom<=x.revision && q.revision>x.revision && q.key===x.answer && q.book===x.book))) return unavailable;
        const passage = q.group.documents.map((d) => d.text).join(" ");
        const gap = passage.indexOf("{{" + q.gapId + "}}");
        const excerpt = passage.slice(
          Math.max(0, gap - 65),
          Math.max(0, gap) + 75,
        );
        return link(q.group.part, q.stem || excerpt, () => review(x, analysis));
      }
      const q = tracks.get(x.id);
      if (
        !q ||
        q.revision !== x.revision ||
        q.book !== x.book ||
        q.audio.version !== x.version
      )
        return unavailable;
      return link(2, q.stem, () => {
        const dialog = document.createElement("dialog"),
          back = document.createElement("button");
        dialog.className = "viewer";
        back.textContent = "学習記録へ戻る";
        back.onclick = () => dialog.close();
        dialog.append(back);
        document.body.append(dialog);
        dialog.showModal();
        const dispose = audioReview(q, dialog, rec, seen, persist, x);
        dialog.onclose = () => {
          dispose();
          dialog.remove();
        };
      });
    })
    .join("");
  main.innerHTML =
    heading +
    (audio.length
      ? "<p>Part 2　" +
        audio.filter((x) => x.choice === x.answer).length +
        " / " +
        audio.length +
        " 正解</p>"
      : "") +
    (all.length
      ? "通常・実戦　" +
        stats(a) +
        "<br>初見　" +
        stats(a.filter((x) => x.first)) +
        "<br>既出　" +
        stats(a.filter((x) => x.first === false)) +
        "<br>誤答・保留の翌日以降の同技能初見　" +
        stats(later) +
        "<br>類題練習　" +
        stats(all.filter((x) => x.mode === "類題")) +
        "<h3>技能別（類題を除く）</h3>" +
        table(buckets(a, (x) => x.skillId)) +
        "<h3>日別（類題を含む）</h3>" +
        table(buckets(all, day))
      : "") +
    "<h3>誤答・保留</h3><div class=grid>" +
    (entries || "<p>誤答・保留はまだありません。</p>") +
    "</div>";
}
// A single same-document entry gives Back an in-app destination during study.
function guardBack() {
  if (!window.history.state?.kabosu)
    window.history.pushState({ kabosu: true }, "");
}
function leaveSet() {
  if (!run || run.phase === "result") return home();
  if (run.phase === "quiz") pause();
  if (run.mode !== "実戦" || !run.slots.some((s) => s.choice != null))
    return home();
  clear();
  run.phase = "pause";
  save();
  main.innerHTML =
    '<section class="break"><h2>未採点の回答を破棄しますか？</h2><nav>' +
    btn("続きに戻る", paused, "escape") +
    btn("破棄してホームへ", home) +
    "</nav></section>";
}
document.querySelector<HTMLButtonElement>("#logo")!.onclick = leaveSet;
window.addEventListener("popstate", () => {
  if (!run && main.classList.contains("home")) {if(!document.querySelector("dialog[open]"))closeMap();return;}
  if (main.classList.contains("review")) hot.get("escape")?.();
  else if (run?.phase === "quiz") pause();
  else if (run?.phase === "check") paused();
  else if (run?.phase === "pause") leaveSet();
  else home();
  if (!main.classList.contains("home")) guardBack();
});
function begin(mode: Run["mode"], similar?: Question, offset = 0) {
  if (!similar && !offset) {
    const fields = main.querySelectorAll<HTMLInputElement>(".start input:not([hidden])");
    for (const field of fields) if (!field.reportValidity()) return;
  }
  const p = similar
    ? similar.group.items.map((q) => questions.get(q.id)!)
    : pool();
  if (!p.length) return home();
  const slots: Slot[] = [],
    limit = similar ? p.length : readingCount(p, cfg.count || 100);
  let last = history.at(-1)?.itemId || "";
  while (slots.length < limit) {
    let group = "",
      visit = "";
    const ordered = cycle(p, active(), cfg.strategy, last, seen);
    for (const q of readingBatch(ordered, limit - slots.length)) {
      if (group !== q.group.id) {
        visit = uid();
        group = q.group.id;
      }
      slots.push({ id: q.id, ms: 0, flag: false, visit });
      last = q.id;
    }
  }
  guardBack();
  run = {
    id: uid(),
    mode,
    slots,
    rows: [],
    pos: 0,
    phase: "quiz",
    back: similar ? run : undefined,
    transferId: similar?.id,
    offset,
  };
  quiz();
}
function clock(seconds: number) {
  return String(Math.floor(seconds / 60)).padStart(2, "0") + ":" +
    String(seconds % 60).padStart(2, "0");
}
function paintClock(display: HTMLElement, ms: number, goal: number) {
  const over = goal > 0 && ms > goal * 1000;
  const value = (over ? "超過 " : "") + clock(Math.floor(ms / 1000)) +
    (goal ? " / " + clock(goal) : "");
  if (display.textContent !== value) display.textContent = value;
  display.classList.toggle("over", over);
}
function tick() {
  if (start && run) {
    const s = run.slots[run.pos];
    s.ms += performance.now() - start;
    const display = main.querySelector<HTMLElement>(".clock");
    if (display) paintClock(display, s.ms, cfg.secondsPerQuestion || 0);
  }
  start = 0;
}
function pause() {
  if (run?.phase !== "quiz") return;
  tick();
  if (locked) {
    clearTimeout(timer);
    if (run.slots[run.pos].choice === undefined) paused();
    else advance(true);
    return;
  }
  paused();
}
function canGradePartial(r: Run) {
  const visits = new Set(r.slots.filter((s) => s.choice !== undefined).map((s) => s.visit));
  return visits.size > 0 && !r.slots.some((s) => s.choice === undefined && visits.has(s.visit));
}
function paused() {
  clear();
  run!.phase = "pause";
  save();
  main.innerHTML =
    '<section class="break"><h1>一時停止</h1><nav>' +
    btn("続きから　Enter", quiz, "enter", "primary") +
    (run!.rows.length && canGradePartial(run!) ? btn("ここまでの結果", () => finish()) : "") +
    btn("セットを中止", leaveSet, "", "stop") +
    "</nav>" +
    "<small>採点済みの記録は残ります。</small>" +
    "</section>";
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
  const compact = (s: string) => s.replace(/\s+(?=[,.;:!?])/g, "");
  t = compact(t);
  if (typeof focus === "string") focus = compact(focus);
  const i = typeof focus === "string" ? t.indexOf(focus) : -1;
  const format = (s: string) =>
    esc(s).replace(/\{\{(.*?)\}\}/g, (_, id) =>
      id === "gap"
        ? '<span class="gap">_______</span>'
        : (id === q.gapId ? "<u>" : "") +
          "[" +
          esc(id.replace(/^q(\d+)$/, "$1")) +
          "]" +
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
    (q.gapId ? "[" + esc(q.gapId.replace(/^q(\d+)$/, "$1")) + "] " : "") +
    line(q.stem, q, focus) +
    "</div>"
  );
}
function quiz() {
  const fromHome = main.matches(".home");
  const origin = fromHome
    ? main.querySelector(".desk .primary")?.getBoundingClientRect()
    : undefined;
  const r = run!,
    s = r.slots[r.pos],
    q = questions.get(s.id)!,
    exam = r.mode === "実戦";
  s.first ??= !seen.has(q.id);
  const scroll = main.querySelector<HTMLElement>(".docs")?.scrollTop ?? 0,
    same = main.dataset.visit === s.visit;
  clear();
  r.phase = "quiz";
  if (document.hidden) return paused();
  save();
  const saving = present(q, r.mode);
  pendingPresentation = saving;
  saving.then(
    () => {
      if (pendingPresentation === saving) pendingPresentation = undefined;
    },
    (e) => {
      if (pendingPresentation === saving) {
        pause();
        report("提示保存失敗。再開して再試行 " + e);
      }
    },
  );
  main.className = "study quiz";
  main.dataset.visit = s.visit;
  main.innerHTML =
    (q.group.part===6 && cfg.count?'<progress class="part-progress" aria-label="演習の進み具合" value="'+(r.pos+1)+'" max="'+r.slots.length+'"></progress>':"")+
    '<div class="tools"><b class="progress">' +
    (s.deferred ? "保留再挑戦" : r.mode) +
    "　" +
    (r.offset + r.pos + 1) +
    " / " +
    (!cfg.count && r.mode !== "類題" ? "∞" : r.slots.length) +
    '</b><b id="feedback" aria-live="polite"></b>' +
    '<span role="timer" aria-label="この問題の解答時間" class="clock"></span>' +
    btn("一時停止　Esc", pause, "escape") +
    "</div>" +
    sentence(q) +
    "<div class=grid>" +
    keys
      .map((k, i) =>
        btn(
          '<span class="letter">(' + k + ")</span> " + esc(q.choices[k]),
          () => answer(k),
          String(i + 1),
          "option" + (s.choice === k ? " selected" : ""),
        ),
      )
      .join("") +
    "</div>";
  if (fromHome) enterStudy(main, origin);
  main.onpointermove = () => {
    main.classList.add("pointer");
    main.onpointermove = null;
  };
  if (same && q.group.documents.length)
    main.querySelector(".docs")!.scrollTop = scroll;
  const canDefer=!s.deferred && r.mode!=="類題" && r.slots.length>1;
  const flagLabel = () => (s.flag ? "★ 印を外す　F" : "☆ 印を付ける　F");
  foot.innerHTML =
    btn(
      canDefer ? "保留して後回し　Space" : "保留を確定　Space",
      () => answer(null),
      " ",
    ) +
    btn(
      flagLabel(),
      () => {
        if (!locked) {
          s.flag = !s.flag;
          foot.querySelector(".flag")!.innerHTML = flagLabel().replace("　F","　<kbd>F</kbd>");
          save();
        }
      },
      "f",
      "flag",
    ) +
    '<small class="hold-note">'+(canDefer?(q.group.items.length > 1 ? "この資料の最後にもう一度出題します。" : "最後にもう一度出題します。")+"再び保留すると結果に「保留」として残ります。":"結果に「保留」として残り、復習の対象になります。")+"</small>"+
    (exam
      ? btn("回答一覧", () => list())
      : !cfg.count && r.rows.length && canGradePartial(r)
        ? btn("ここまでで終了", () => {
            if (!locked) finish();
          })
        : "");
  const display = main.querySelector<HTMLElement>(".clock")!;
  const goal = cfg.secondsPerQuestion || 0;
  paintClock(display, s.ms, goal);
  frame = requestAnimationFrame(() => {
    if (document.hidden || locked) return;
    start = performance.now();
    let previous = -1;
    let wasOver = false;
    function refresh() {
      if (!start) return;
      // Periodic saves rebase start and s.ms; use the same clock as tick().
      const ms = s.ms + performance.now() - start;
      const seconds = Math.floor(ms / 1000);
      const over = goal > 0 && ms > goal * 1000;
      if (seconds !== previous || over !== wasOver) paintClock(display, ms, goal);
      previous = seconds;
      wasOver = over;
      frame = requestAnimationFrame(refresh);
    }
    refresh();
  });
}
function makeRows(r: Run, slots: Slot[], order: number) {
  return slots.map((s, i) => {
    const q = questions.get(s.id)!,
      first = s.first??!seen.has(q.id);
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
  if(pendingPresentation){
 const saving=pendingPresentation,slot=run!.slots[run!.pos]
 void saving.then(()=>{if(run?.slots[run.pos]===slot&&run.phase==="quiz")answer(choice)},()=>{})
 return
 }
 lastAnswer = performance.now();
  tick();
  locked = true;
  const r = run!,
    s = r.slots[r.pos],
    q = questions.get(s.id)!;
  // Defer once, without revealing the answer or counting a second attempt.
  if (
    choice === null &&
    !s.deferred &&
    r.mode !== "類題" &&
    r.slots.length > 1
  ) {
    main.querySelector(".grid")?.classList.add("deferred");
    s.deferred = true;
    delete s.choice;
    r.slots.splice(r.pos, 1);
    // A document hold stays in this visit, even in a mixed or repeated set.
    const end = q.group.items.length > 1
      ? r.slots.findIndex((next, i) => i >= r.pos && next.visit !== s.visit)
      : -1;
    r.slots.splice(end < 0 ? r.slots.length : end, 0, s);
    if (r.mode === "実戦") {
      const next = r.slots.findIndex((t) => t.choice === undefined);
      r.pos = next < 0 ? r.slots.length - 1 : next;
    }
    save();
    main.querySelector("#feedback")!.textContent =
      r.slots[r.pos] === s
        ? "再挑戦 · Spaceで保留を確定"
        : q.group.items.length > 1 ? "保留　この資料の最後にもう一度" : "保留　最後にもう一度";
    timer = window.setTimeout(quiz, cfg.delay[2]);
    return;
  }
  s.choice = choice;
  s.at = Date.now();
  if (r.mode === "実戦") {
    advance();
    return;
  }
  commit(makeRows(r, [s], r.pos + 1));
  if (q.group.items.length > 1) {
    // Do not signal correctness (including via feedback duration) mid-passage.
    advance();
    return;
  }
  const state = choice === null ? 2 : choice === q.key ? 0 : 1;
  main.querySelector("#feedback")!.textContent =
    state === 0
      ? "正解"
      : (state === 1 ? "不正解" : "保留") +
        "　正解 " +
        optionLabel(q.key) +
        " · 復習に追加";
  main.querySelectorAll(".option").forEach((el, i) => {
    if (keys[i] === q.key) el.classList.add("correct");
    else if (keys[i] === choice) el.classList.add("error");
  });
  if (choice) decision(main, state === 0, keys.indexOf(choice));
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
  const taken = new Set(r.slots.map((s) => questions.get(s.id)!.group.id));
  const all = pool(),
    remaining = all.filter((q) => !taken.has(q.group.id));
  const batch = cycle(
    remaining.length ? remaining : all,
    active(),
    cfg.strategy,
    last,seen,
  );
  r.pos = r.slots.length;
  let group = "",
    visit = "";
  for (const q of readingBatch(batch, 100)) {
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
            (s.choice === undefined ? "未回答" : optionLabel(s.choice)) +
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
    canGradePartial(r) &&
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
  fillResults(main);
}
function canReview(q:Question) {
  return q.group.items.length===1 || q.group.items.every(i=>history.some(a=>a.itemId===i.id));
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
  const target = rows.find((x) => x.itemId === r.transferId);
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
  const queue: Attempt[] = [];
  const ids = new Set<string>();
  for (const { x, rank } of sorted) {
    if (rank < 4 && !ids.has(x.itemId)) {
      ids.add(x.itemId);
      queue.push(x);
    }
  }
  main.className = "results";
  main.innerHTML =
    "<div class=tag>" +
    r.mode +
    "　結果</div><h1>" +
    rows.filter(correct).length +
    " <small>/ " +
    rows.length +
    "</small></h1>" +
    (target && canReview(questions.get(target.itemId)!)
      ? "<p>確認対象　" + target.order + "問目　" +
        esc(questions.get(target.itemId)!.feedback.summary) + "</p>"
      : "") +
    '<div class="slots">' +
    rows
      .map((x, i) =>
        btn(
          "<i></i><span>" +
            (i + 1) +
            " " +
            (correct(x) ? "✓" : x.choice ? "×" : "−") +
            "</span>",
          () => review(x, result),
          "",
          status(x),
        ),
      )
      .join("") +
    '</div><small class="legend"><span>✓ 正解</span>　<span>× 誤答</span>　− 保留</small><nav>' +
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
    (queue.length
      ? btn(
          "復習 " + queue.length + "問　誤答・保留・印・遅い正解を確認",
          () => review(queue[0], result, 0, queue),
          "r",
        )
      : "") +
    ([["誤答のみ", queue.filter(x=>x.choice && !correct(x))],
      ["保留のみ",queue.filter(x=>!x.choice)],
      ["保存のみ",rows.filter(x=>x.flag)]] as const)
      .map(([label,list])=> list.length ? btn(label+" "+list.length+"問",()=>review(list[0],result,0,list)):"").join("") +
    btn("この結果をエクスポート", () => exportResults(rows, r.mode)) +
    btn("ホーム", home, "escape") +
    "</nav><details><summary>詳細　" +
    stats(rows) +
    "</summary><div class=grid>" +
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
            optionLabel(x.choice) +
            " → " +
            optionLabel(x.answer) +
            "<small>" +
            (x.first === undefined ? "不明" : x.first ? "初見" : "既出") +
            "　" +
            seconds(x.ms) +
            (mid ? "（基準 " + seconds(mid) + " / " + n + "件）" : "") +
            doc +
            "</small></span>" +
            (canReview(questions.get(x.itemId)!) ? esc(questions.get(x.itemId)!.feedback.summary) : ""),
          () => review(x, result),
        );
      })
      .join("") +
    "</div></details>";
}
function review(x: Attempt, back: Action, step = 0, queue: Attempt[] = [x]) {
  const entering = main.matches(".results");
  const origin = entering
    ? main.querySelectorAll(".slots i")[run!.rows.filter(row => !blocked.includes(row.itemId)).indexOf(x)]?.getBoundingClientRect()
    : undefined;
  const scroll = main.matches(".review") && main.dataset.review === x.itemId
    ? main.querySelector(".docs")?.scrollTop
    : undefined;
  clear();
  main.dataset.review = x.itemId;
  main.className = "study review";
  const q = questions.get(x.itemId)!,
    f = q.feedback,
    focus = f.steps[step]?.focus;
  const at = queue.indexOf(x);
  const jump = (delta:number)=>{if(queue[at+delta]) review(queue[at+delta],back,0,queue)};
  hot.set("arrowright",()=>jump(1));
  hot.set("arrowleft",()=>jump(-1));
  const moveButtons=queue.length>1
    ? (at ? btn("← 前の問題",()=>jump(-1)):"")+
      (at+1<queue.length ? btn("次の問題 →",()=>jump(1)):"")
    : "";
  if(q.heldReason || !canReview(q)) {
    main.innerHTML=sentence(q)+"<p>"+esc(q.heldReason??"文書の全問回答後に共通解説を表示します")+"</p>"+
      moveButtons+btn("戻る　Esc",back,"escape");
    return;
  }
  const similar = readingTransfer(available(), q, seen);
  const forward = () =>
    at + 1 < queue.length ? review(queue[at + 1], back, 0, queue) : back();
  const next = () =>
    step < f.steps.length ? review(x, back, step + 1, queue) : forward();
  const prev = () => review(x, back, Math.max(0, step - 1), queue);
  main.innerHTML =
    '<div class="tools"><b>復習 ' +
    (at + 1) +
    " / " +
    queue.length +
    "　" +
    (step < f.steps.length
      ? "手がかり " + (step + 1) + " / " + f.steps.length
      : "解き方のまとめ") +
    "</b>" +
    btn("戻る　Esc", back, "escape") +
    "</div>" +
    sentence(q, focus) +
    "<div class=grid>" +
    keys
      .map((k, i) => {
        const word = '<span class="letter">(' + k + ")</span> " + esc(q.choices[k]);
        return (
          '<span class="option ' +
          (k === q.key ? "correct" : k === x.choice ? "missed" : "") +
          '">' +
          (Array.isArray(focus) && focus.includes(k)
            ? "<mark><u>" + word + "</u></mark>"
            : word) +
          "</span>"
        );
      })
      .join("") +
    "</div><section>選択 " +
    optionLabel(x.choice) +
    "　正解 " +
    optionLabel(q.key) +
    "　" +
    esc(f.summary) +
    (x.choice && !correct(x)
      ? "<p>選んだ語　" + esc(f.wrong[x.choice]) + "</p>"
      : "") +
    "</section><p>" +
    esc(f.steps[step]?.why ?? "次の初見問題では　" + f.transfer) +
    "</p><details><summary>全選択肢の理由と転用"+(q.basis?"　"+esc(q.basis):"")+"</summary>"+
    keys.map(k=>"<p>("+k+") "+esc(k===q.key?f.summary:f.wrong[k]!)+"</p>").join("")+
    "<p>"+esc(f.transfer)+"</p></details>"+
    (q.translation?"<details><summary>訳</summary><p>"+esc(q.translation)+"</p></details>":"")+
    "<nav>" + moveButtons +
    (step ? btn("前へ", prev) : "") +
    btn(
      step < f.steps.length
        ? step + 1 === f.steps.length
          ? "解き方のまとめ　Space"
          : "次の手がかり　Space"
        : at + 1 < queue.length
          ? "次の問題　Space"
          : "復習を終了　Space",
      next,
      " ",
      "primary",
    ) +
    (step < f.steps.length && queue.length > 1
      ? btn(at + 1 < queue.length ? "次の問題" : "復習を終了", forward, "enter")
      : "") +
    (similar
      ? btn(similar.group.items.length > 1 ? "別の資料で確認" : "別の1問", () => begin("類題", similar), "n")
      : "未見の類題なし") +
    "</nav>";
  guide(main, scroll);
  if (entering) enterStudy(main, origin);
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
if (run) guardBack();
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
