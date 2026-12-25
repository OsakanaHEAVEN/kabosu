import { z } from "zod";

import { keys, type Question, type Attempt, check } from "./core";
import { volume } from "./shelf";

const text = z.string().trim().min(1),
  id = text.regex(/^[\w.-]+$/),
  pos = z.int().positive();
const abc = z.enum(["A", "B", "C"]),
  span = z.tuple([z.int().nonnegative(), pos]);
const track = z.object({
  id,
  version: pos,
  src: text.regex(/^data:audio\/(wav|mpeg|mp4|ogg);base64,[A-Za-z0-9+/=]+$/),
  Q: span,
  A: span,
  B: span,
  C: span,
});
const speech = z.object({
  transferId: id.optional(),
  id,
  revision: pos,
  intent: text,
  skillId: id,
  familyId: id,
  stem: text,
  choices: z.record(abc, text),
  key: abc,
  translation: z.record(z.enum(["Q", "A", "B", "C"]), text),
  highlights: z
    .array(
      z.object({
        target: z.enum(["Q", "A", "B", "C"]),
        text: z.string().refine((s) => !!s.trim(), "空の語句"),
        occurrence: pos,
        role: z.enum(["focus", "evidence", "distractor"]),
      }),
    )
    .optional(),
  audio: track,
});
const pack = z.object({
  schemaVersion: z.literal(2),
  part: z.literal(2),
  id,
  version: pos,
  status: z.enum(["approved", "development"]),
  approval: z
    .object({
      version: pos,
      reviewer: z.enum(["Muse", "ChatGPT"]),
      audioChecked: z.literal(true),
      proofread: z.literal(true),
      sourcesChecked: z.literal(true),
      unique: z.literal(true),
    })
    .optional(),
  groups: z
    .array(z.object({ id, part: z.literal(2), items: z.tuple([speech]) }))
    .min(1),
  feedback: z.array(
    z.object({
      id,
      summary: text,
      wrong: z.partialRecord(abc, text),
      steps: z.array(z.object({ focus: text, why: text })).min(2),
      transfer: text,
    }),
  ),
});
type AudioBook = z.infer<typeof pack>;
export type Spoken = z.infer<typeof speech> & {
  book: string;
  feedback: AudioBook["feedback"][number];
};
export type Item = Question | Spoken;
export const isAudio = (q: Item): q is Spoken => "audio" in q;
export const card = (q: Item) => (isAudio(q) ? "Part 2" : volume(q));
export async function audioBook(raw: unknown, dev: boolean) {
  const parsed = pack.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0],
      [section, i] = issue.path;
    const row = (raw as Partial<AudioBook>)?.[
      section as "groups" | "feedback"
    ]?.[Number(i)];
    throw Error(
      [
        (row && "items" in row ? row.items?.[0]?.id : row?.id) ?? "",
        issue.path.join("."),
        issue.message,
      ].join(" "),
    );
  }
  const b = parsed.data;
  check(
    dev
      ? b.status === "development"
      : b.status === "approved" && b.approval?.version === b.version,
    "音声の承認記録が必要です",
  );
  const ids = new Set(),
    groups = new Set();

  for (const g of b.groups) {
    const [q] = g.items,
      f = b.feedback.find((x) => x.id === q.id);
    const marks = ranges(q);
    if (q.highlights)
      check(
        marks.some((x) => x.role === "focus") &&
          marks.some((x) => x.role === "evidence"),
        q.id + " focus と evidence が必要です",
      );
    check(
      !ids.has(q.id) &&
        !groups.has(g.id) &&
        f &&
        new Set(Object.values(q.choices)).size === 3 &&
        abc.options.every((k) => !!f.wrong[k] === (k !== q.key)),
      q.id + " 音声設問・解説の不整合",
    );
    ids.add(q.id);
    groups.add(g.id);
    const a = q.audio;
    let end = 0;
    for (const [s, e] of [a.Q, a.A, a.B, a.C]) {
      check(s >= end && s < e, q.id + " 音声区間の重複・逆転");
      end = e;
    }
    const el = new Audio();
    await new Promise<void>((resolve, reject) => {
      el.onloadedmetadata = () => resolve();
      el.onerror = () => reject(Error(q.id + " 音声を読み込めません"));
      el.src = a.src;
    });
    check(el.duration * 1000 >= end - 0.5, q.id + " 音声区間が長すぎます");
  }
  for (const f of b.feedback)
    check(
      ids.has(f.id) && ids.delete(f.id),
      f.id + " 解説IDの重複または不一致",
    );
  return b;
}
const source = z.object({ book: id, id, revision: pos.optional(), version: pos.optional(), first: z.boolean().optional() }).optional();
const stamp = z.object({ book: id, id, revision: pos, at: pos, path: text, source });
const trial = z.object({
  source,
  id,
  at: pos,
  choice: z.enum(keys).nullable(),
  uid: id,
  original: id.optional(),
  segments: z.array(text).optional(),
  afterReveal: z.boolean().optional(),
  event: z.enum(["retry", "reveal", "play", "bookmark"]).optional(),
  book: id.optional(),
  revision: pos.optional(),
  flag: z.boolean().optional(),
  correct: z.boolean().optional(),
  firstBlind: z.boolean().optional(),
});
const result = trial.extend({
  sessionId: id,
  part: z.literal(2),
  book: id,
  revision: pos,
  answer: abc,
  first: z.boolean(),
  replay: z.boolean(),
  full: z.boolean(),
  flag: z.boolean(),
  interrupted: z.boolean(),
  version: pos,
  initialChoice: abc.optional(),
  finalChoice: abc.optional(),
  initialPhase: text.optional(),
  finalPhase: text.optional(),
  changes: z.int().nonnegative().optional(),
  initial: z.number().nullable(),
  final: z.number().nullable(),
  wait: z.number().nullable(),
  reactionMs: z.int().nonnegative().nullable().optional(),
  autoConfirmed: z.boolean().optional(),
});
export const records = z.object({
  shown: z.array(stamp),
  practice: z.array(z.union([result, trial.strict()])),
  audio: z.array(result),
});
export type Records = z.infer<typeof records>;
export function spoken(books: AudioBook[]): Spoken[] {
  return books.flatMap((b) =>
    b.groups.map(({ items: [q] }) => ({
      ...q,
      book: b.id,
      feedback: b.feedback.find((f) => f.id === q.id)!,
    })),
  );
}
const label = { empty: "未回答", held: "保留", won: "正解", missed: "誤答" };
const symbol = { empty: "·", held: "△", won: "○", missed: "×" };
const num = (i: number) => String(i + 1).padStart(3, "0");
const el = <T extends keyof HTMLElementTagNameMap>(
  tag: T,
  t = "",
  cls = "",
) => {
  const n = document.createElement(tag);
  n.textContent = t;
  n.className = cls;
  return n;
};
function button(t: string, action: () => void, cls = "") {
  const b = el("button", t, cls);
  b.onclick = action;
  return b;
}

const lines = ["Q", "A", "B", "C"] as const;
type Line = (typeof lines)[number];
function ranges(q: z.infer<typeof speech>) {
  const found: { target: Line; start: number; end: number; role: string }[] =
    [];
  for (const { target, text, occurrence, role } of q.highlights ?? []) {
    const line = target === "Q" ? q.stem : q.choices[target];
    check(
      role === "focus" ||
        (role === "evidence"
          ? target === q.key
          : target !== "Q" && target !== q.key),
      q.id + " " + role + " の対象が不正です",
    );
    let start = 0,
      end = 0;
    for (let i = 0; i < occurrence; i++) {
      start = line.indexOf(text, end);
      check(
        start >= 0,
        q.id + " " + target + " に指定語句がありません " + text,
      );
      end = start + text.length;
    }
    check(
      !found.some((x) => x.target === target && x.start < end && start < x.end),
      q.id + " 着色範囲の重複",
    );
    found.push({ target, start, end, role });
  }
  return found.sort((x, y) => x.start - y.start);
}
export function bookmark(rec: Records, q: Spoken) {
  const mark = [...rec.practice]
    .reverse()
    .find((x) => x.event === "bookmark" && x.id === q.id && x.book === q.book);
  const answer = [...rec.audio]
    .reverse()
    .find((x) => x.id === q.id && x.book === q.book);
  return mark && (!answer || mark.at >= answer.at)
    ? !!mark.flag
    : !!answer?.flag;
}
export function review(
  q: Spoken,
  box: HTMLElement,
  rec: Records,
  seen: Set<string>,
  save: () => Promise<void>,
  original?: Records["audio"][number],
) {
  const dialog = box.closest<HTMLElement>("dialog,.map-detail")!,
    panel = el("section", "", "transcript"),
    bar = el("div", "", "transport"),
    msg = el("small");
  box.append(panel);
  panel.append(bar, msg);
  let revealed = false,
    loop = false,
    speed = 1,
    translation = localStorage.getItem("kabosu.translation") === "on",
    highlight = true,
    scriptHidden = false,
    marked = bookmark(rec, q);
  let context: AudioContext | undefined,
    buffer: Promise<AudioBuffer> | undefined,
    source: AudioBufferSourceNode | undefined,
    token = 0,
    frame = 0,
    playing = false;
  const rows = new Map<Line, HTMLElement>();
  const stamp = { book: q.book, id: q.id, revision: q.revision };
  function record(event: "play" | "reveal" | "bookmark", segment?: string) {
    if (event !== "bookmark") {
      seen.add(q.id);
      rec.shown.push({
        ...stamp,
        path: event === "play" ? "再聴" : "解説",
        at: Date.now(),
      });
    }
    rec.practice.push({
      ...stamp,
      at: Date.now(),
      uid: crypto.randomUUID(),
      original: original?.uid,
      choice: null,
      event,
      segments: segment ? [segment] : [],
      flag: marked,
    });
    for (const cell of document.querySelectorAll<HTMLElement>(".voice")) {
      if (cell.dataset.id !== q.id) continue;
      cell.classList.toggle("flagged", marked);
      cell.classList.toggle(
        "viewed",
        seen.has(q.id) && cell.classList.contains("empty"),
      );
    }
    void save().catch(() => (msg.textContent = "復習記録の保存失敗"));
  }
  type Mode = Line | "全体" | "組";
  let mode: Mode = "全体";
  function stop() {
    token++;
    playing = false;
    cancelAnimationFrame(frame);
    if (source) {
      source.onended = null;
      source.stop();
      source = undefined;
    }
    rows.forEach((r) => r.classList.remove("active"));
  }
  async function play(next: Mode, second = false) {
    stop();
    mode = next;
    playing = true;
    const task = token,
      a = q.audio,
      key = next === "組" ? (second ? q.key : "Q") : next;
    const [start, end] = key === "全体" ? [a.Q[0], a.C[1]] : a[key];
    try {
      const ctx = (context ??= new AudioContext());
      await ctx.resume();
      if (task !== token) return;
      const data = await (buffer ??= fetch(a.src)
        .then((r) => r.arrayBuffer())
        .then((b) => ctx.decodeAudioData(b)));
      if (task !== token) return;
      const node = (source = ctx.createBufferSource()),
        gain = ctx.createGain();
      gain.gain.value = Number(localStorage.getItem("kabosu.volume") ?? "0.8");
      node.buffer = data;
      node.playbackRate.value = speed;
      node.connect(gain).connect(ctx.destination);
      node.onended = () => {
        if (task !== token) return;
        if (next === "組" && !second) void play(next, true);
        else if (loop) void play(next);
        else stop();
      };
      const at = ctx.currentTime;
      node.start(0, start / 1000, (end - start) / 1000);
      record("play", start + "-" + end);
      function paint() {
        if (task !== token) return;
        const ms = start + (ctx.currentTime - at) * 1000 * speed;
        rows.forEach((row, k) =>
          row.classList.toggle("active", ms >= a[k][0] && ms < a[k][1]),
        );
        frame = requestAnimationFrame(paint);
      }
      paint();
    } catch {
      if (task === token) {
        buffer = undefined;
        stop();
        msg.textContent = "再生できません。再試行してください";
      }
    }
  }
  const toggle = () => (playing ? stop() : void play(mode));
  const repeat = button("反復", () => {
    loop = !loop;
    repeat.classList.toggle("current", loop);
  });
  const rate = button("1倍", () => {
    speed = speed === 1 ? 0.75 : 1;
    rate.textContent = speed + "倍";
    if (playing) void play(mode);
  });
  const flag = button("保存", () => {
    marked = !marked;
    flag.classList.toggle("current", marked);
    record("bookmark");
  });
  flag.append(el("kbd", "F"));
  flag.classList.toggle("current", marked);
  const tr = button("訳 T", () => {
    translation = !translation;
    localStorage.setItem("kabosu.translation", translation ? "on" : "off");
    paintOptions();
  });
  const hi = button("着色 H", () => {
    highlight = !highlight;
    paintOptions();
  });
  const sh = button("原文 S", () => {
    scriptHidden = !scriptHidden;
    paintOptions();
  });
  function paintOptions() {
    panel.classList.toggle("script-hidden", scriptHidden);
    sh.classList.toggle("current", scriptHidden);
    sh.setAttribute("aria-pressed", String(scriptHidden));
    for (const [k, row] of rows) {
      const script = row.querySelector(".script");
      if (scriptHidden) script?.setAttribute("aria-label", k + " を再生");
      else script?.removeAttribute("aria-label");
    }
    panel.classList.toggle("translated", translation);
    panel.classList.toggle("colored", highlight);
    tr.classList.toggle("current", translation);
    hi.classList.toggle("current", highlight);
  }
  const reveal = () => {
    revealed = true;
    stop();
    const primaryControls = el("div", "", "transport-primary");
    primaryControls.append(
      button("▶ 全体", () => play("全体"), "btn-play-main"),
      button("質問＋正答", () => play("組")),
      button("停止", stop),
      repeat,
    );
    const secondaryControls = el("div", "", "transport-secondary");
    secondaryControls.append(rate, tr, hi, sh, flag);
    bar.replaceChildren(primaryControls, secondaryControls);
    paintOptions();
    const marks = ranges(q);
    for (const k of lines) {
      const isKey = q.key === k,
        isYours = original?.choice === k;
      const row = el(
          "div",
          "",
          "utterance" +
            (k === "Q" ? " utterance-q" : "") +
            (isKey ? " is-key" : "") +
            (isYours ? " is-yours" : ""),
        ),
        line = k === "Q" ? q.stem : q.choices[k],
        run = () => play(k);
      const script = button("", run, "script");
      const copy = el("span", "", "script-copy");
      let offset = 0;
      for (const x of marks.filter(
        (x) =>
          x.target === k && (x.role !== "distractor" || original?.choice === k),
      )) {
        copy.append(
          line.slice(offset, x.start),
          el("span", line.slice(x.start, x.end), x.role),
        );
        offset = x.end;
      }
      copy.append(
        line.slice(offset),
        el("small", q.translation[k], "translation"),
      );
      script.append(copy);
      const status = el("div", "", "utterance-status");
      if (isKey) status.append(el("span", "✓ 正答", "badge-key"));
      if (isYours)
        status.append(
          el("span", isKey ? "あなたの回答" : "× あなたの回答", "badge-yours"),
        );
      row.append(
        button(k === "Q" ? "▶ Q" : "▶ (" + k + ")", run, "utterance-play"),
        script,
        status,
      );
      rows.set(k, row);
      panel.append(row);
    }
    if (original?.choice === null)
      panel.append(el("p", "あなたの回答：保留", "hold-summary"));
    const pointCard = el("div", "", "point-card");
    const details = el("details");
    details.append(
      el("summary", "詳しい解説を見る"),
      el("p", q.feedback.summary),
      ...q.feedback.steps.map((s) => el("p", s.focus + "　" + s.why)),
      ...Object.entries(q.feedback.wrong).map(([k, v]) =>
        el("p", "(" + k + ")　" + v),
      ),
    );
    pointCard.append(
      el("h3", "聞き取りのポイント"),
      el("p", q.feedback.transfer, "point-text"),
      details,
    );
    panel.append(pointCard);
    dialog.focus({ preventScroll: true });
    record("reveal");
  };
  if (original) reveal();
  else {
    const primaryControls = el("div", "", "transport-primary");
    primaryControls.append(
      button("▶ 全体", () => play("全体"), "btn-play-main"),
      button("停止", stop),
    );
    const secondaryControls = el("div", "", "transport-secondary");
    secondaryControls.append(flag, button("解説を見る", reveal));
    bar.replaceChildren(primaryControls, secondaryControls);
  }
  function key(e: KeyboardEvent) {
    if (
      e.target instanceof HTMLInputElement ||
      e.ctrlKey ||
      e.altKey ||
      e.metaKey
    )
      return;
    const actions: Record<string, () => void> = {
      " ": toggle,
      a: () => play("全体"),
      q: () => play("Q"),
      f: () => flag.click(),
      "1": () => play("A"),
      "2": () => play("B"),
      "3": () => play("C"),
    };
    if (revealed)
      Object.assign(actions, {
        r: () => play("組"),
        t: () => tr.click(),
        h: () => hi.click(),
        s: () => sh.click(),
      });
    const action = actions[e.key.toLowerCase()];
    if (action) {
      e.preventDefault();
      if (!e.repeat) action();
    }
  }
  const hide = () => {
    if (document.hidden) stop();
  };
  document.addEventListener("visibilitychange", hide);
  dialog.addEventListener("keydown", key);
  return () => {
    stop();
    void context?.close();
    dialog.removeEventListener("keydown", key);
    document.removeEventListener("visibilitychange", hide);
  };
}

const chosen = new Set<string>();
export function clearSelection() {
  chosen.clear();
}
export function study(
  items: Item[],
  order: Map<string, string[]>,
  latest: Map<string, Attempt>,
  seen: Set<string>,
  rec: Records,
  show: (q: Item, path: string) => Promise<void>,
  save: () => Promise<void>,
  sentence: (q: Question) => string,
) {
  const by = new Map(items.map((q) => [q.id, q])),
    cards = new Map<string, Item[]>();
  for (const q of items) {
    const c = card(q);
    if (!cards.has(c)) cards.set(c, []);
    cards.get(c)!.push(q);
  }
  const latestAudio = new Map(rec.audio.map((x) => [x.id, x]));
  const marked = (q: Item) =>
    isAudio(q) ? bookmark(rec, q) : latest.get(q.id)?.flag;
  const prior = (q: Item) =>
    isAudio(q) ? latestAudio.get(q.id) : latest.get(q.id);
  const state = (q: Item) => {
    const a = prior(q);
    return !a
      ? "empty"
      : !a.choice
        ? "held"
        : a.choice === a.answer
          ? "won"
          : "missed";
  };
  const missing = [...chosen].filter((id) => !by.has(id));
  if (missing.length) {
    if (
      confirm(
        "教材の変更で " +
          missing.length +
          " 件が選択対象から外れました。残りの選択を維持しますか？",
      )
    )
      missing.forEach((id) => chosen.delete(id));
    else chosen.clear();
  }
  function output() {
    const list = items.filter((q) => chosen.has(q.id)),
      done = list.filter((q) => prior(q)).length;
    if (
      !confirm(
        "非表示分を含む " +
          list.length +
          " 問。音声本体は含みません。未回答 " +
          (list.length - done) +
          " 問は問題のみ。",
      )
    )
      return;
    const answers =
      done &&
      confirm(
        "回答済み " + done + " 問に解答を付けますか？ キャンセルで問題のみ",
      );
    const docs = new Set<string>(),
      lines: string[] = [],
      solutions: string[] = [];
    for (const q of list) {
      const title = card(q) + " " + num(order.get(card(q))!.indexOf(q.id));
      if (!isAudio(q) && !docs.has(q.group.id)) {
        docs.add(q.group.id);
        lines.push(...q.group.documents.map((x) => x.text));
      }
      lines.push(
        "### " + title,
        isAudio(q)
          ? "音声 " + q.audio.id + " v" + q.audio.version
          : [
              q.gapId,
              q.stem,
              ...Object.entries(q.choices).map(([k, v]) => k + ". " + v),
            ]
              .filter(Boolean)
              .join("\n"),
      );
      if (answers && prior(q))
        solutions.push(
          title +
            " " +
            q.key +
            " " +
            (q.choices as Record<string, string>)[q.key],
          ...(isAudio(q)
            ? [
                q.stem,
                ...Object.values(q.choices),
                ...Object.values(q.translation),
              ]
            : []),
        );
    }
    const a = el("a");
    a.download = "kabosu.md";
    a.href = URL.createObjectURL(
      new Blob([[...lines, ...solutions].join("\n\n")], {
        type: "text/markdown",
      }),
    );
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  function mount(
    root: HTMLElement,
    scope: Set<string>,
    zoom: string,
    enlarge: (part: number, c: string) => void,
    restore: () => void,
    refresh: () => void,
    view: { select: boolean; filter: string },
  ) {
    let { select, filter } = view;
    let stop = () => {},
      returnTo: (() => void) | undefined;
    const tools = el("nav", "", "map-tools"),
      land = el("div", "", "land"),
      legend = el("aside", "", "map-key");
    const layout = el("div", "", "map-layout");
    layout.append(land, legend);
    const empty = el("div", "", "map-empty"),
      message = el("p");
    message.setAttribute("role", "status");
    empty.append(
      message,
      button("全問へ戻る", () => {
        filters[0].click();
        filters[0].focus();
      }),
    );
    root.append(tools, layout, empty);
    for (const [cls, name] of [
      ["empty", "未見"],
      ["viewed", "閲覧"],
      ["won", "正解"],
      ["missed", "誤答"],
      ["held", "保留"],
      ["flagged", "印"],
    ]) {
      const sample = el("span", name);
      sample.prepend(el("i", "", cls));
      legend.append(sample);
    }
    const cells = new Map<string, HTMLButtonElement>();
    const compact = window.matchMedia("(max-width: 680px)");
    const colCount = () => (compact.matches ? 5 : 10);
    const padRow = (n: number) => String(n).padStart(2, "0");
    const gridRows: { grid: HTMLElement; count: number; isFirst: boolean }[] = [];
    function applyCoords() {
      const cols = colCount();
      root.style.setProperty("--cols", String(cols));
      for (const entry of gridRows) {
        entry.grid.querySelectorAll(".col-head,.row-head").forEach((n) => n.remove());
        if (entry.isFirst) {
          const corner = el("span", "", "col-head corner");
          corner.setAttribute("aria-hidden", "true");
          entry.grid.prepend(corner);
          for (let col = 1; col <= cols; col++) {
            const h = el("span", String(col), "col-head");
            h.setAttribute("aria-hidden", "true");
            h.style.gridRow = "1";
            h.style.gridColumn = String(col + 1);
            entry.grid.append(h);
          }
        }
        const rowOffset = entry.isFirst ? 1 : 0;
        const totalRows = Math.ceil(entry.count / cols);
        for (let r = 0; r < totalRows; r++) {
          const rh = el("span", padRow(r * cols + 1), "row-head");
          rh.setAttribute("aria-hidden", "true");
          rh.style.gridRow = String(r + 1 + rowOffset);
          rh.style.gridColumn = "1";
          entry.grid.append(rh);
        }
        const dataCells = Array.from(
          entry.grid.querySelectorAll<HTMLElement>(":scope > .cell, :scope > .cell-gap"),
        );
        dataCells.forEach((cell, idx) => {
          cell.style.gridRow = String(Math.floor(idx / cols) + 1 + rowOffset);
          cell.style.gridColumn = String((idx % cols) + 2);
        });
      }
    }
    const onResize = () => applyCoords();
    compact.addEventListener("change", onResize);
    const eligible = (id: string) =>
      scope.has(id) && (!filter || state(by.get(id)!) === filter);
    const selection = button("選択", () => {
      select = !select;
      update();
    });
    const batch = button("絞り込み全件", () => {
      for (const id of cells.keys()) if (eligible(id)) chosen.add(id);
      update();
    });
    const reset = button("全解除", () => {
      chosen.clear();
      update();
    });
    const out = button("", output);
    const filters = [
      ["", "全問"],
      ["missed", "誤答のみ"],
      ["held", "保留のみ"],
    ].map(([k, name]) =>
      button(name, () => {
        filter = k;
        update();
      }),
    );
    if (zoom) tools.append(button("← 全体に戻る", exitZoom));
    function exitZoom() {
      if (history.state?.zoom) history.back();
      else shrink();
    }
    tools.append(...filters, selection, batch, reset, out);
    function update() {
      Object.assign(view, { select, filter });
      filters.forEach((b, i) =>
        b.setAttribute(
          "aria-pressed",
          String(["", "missed", "held"][i] === filter),
        ),
      );
      selection.textContent = select ? "選択終了" : "選択";
      selection.setAttribute("aria-pressed", String(select));
      batch.hidden = reset.hidden = out.hidden = !select;
      out.textContent = "Markdown 出力 " + chosen.size + "件";
      out.disabled = !chosen.size;
      const noMatches = !!filter && ![...cells.keys()].some(eligible);
      layout.hidden = noMatches;
      empty.hidden = !noMatches;
      message.textContent =
        filter === "held" ? "保留はまだありません" : "誤答はまだありません";
      for (const [id, b] of cells) {
        b.disabled = !eligible(id);
        b.classList.toggle("picked", select && chosen.has(id));
        if (select) b.setAttribute("aria-pressed", String(chosen.has(id)));
        else b.removeAttribute("aria-pressed");
      }
    }
    function shrink() {
      if (!zoom) return false;
      restore();
      return true;
    }
    function closeDetail() {
      if (!returnTo) return false;
      returnTo();
      return true;
    }
    const names = [
      "Part 2",
      ...Array.from(order.keys()).filter((c) => c !== "Part 2"),
    ];
    for (const c of names) {
      const group = cards.get(c)?.filter((q) => scope.has(q.id));
      if (!group?.length) continue;
      const isFirst = gridRows.length === 0;
      const first = group[0],
        part = isAudio(first) ? 2 : first.group.part;
      const ids = order.get(c) ?? [];
      const area = el("section", "", "district"),
        grid = el("div", "", "map-grid");
      const heading = button(
        "",
        () => {
          if (zoom) exitZoom();
          else {
            history.pushState({ zoom: c }, "");
            enlarge(part, c);
          }
        },
        "district-title",
      );
      heading.dataset.name = c;
      heading.append(
        el("small", "Part " + part),
        el("strong", part === 2 ? "応答問題" : c),
        el("span", group.filter((q) => prior(q)).length + " / " + group.length),
      );
      heading.title = zoom ? "全体に戻る" : "この分野を表示";
      area.append(heading, grid);
      land.append(area);
      gridRows.push({ grid, count: ids.length, isFirst });
      ids.forEach((id, i) => {
        const q = by.get(id);
        if (!q) {
          grid.append(el("span", "", "cell-gap"));
          return;
        }
        const st = state(q);
        const b = button(
          "",
          () => {
            if (select) {
              if (chosen.has(id)) chosen.delete(id);
              else chosen.add(id);
              update();
              return;
            }
            detail(c, ids, i, ids.filter(eligible), area, grid, b);
          },
          "cell " +
            st +
            (marked(q) ? " flagged" : "") +
            (isAudio(q) ? " voice" : ""),
        );
        b.dataset.id = id;
        b.setAttribute("aria-label", c + " " + num(i) + " " + label[st]);
        b.title = c + " " + num(i) + " (" + id + ") " + label[st];
        cells.set(id, b);
        grid.append(b);
      });
      grid.onkeydown = (e) => {
        const b = e.target as HTMLButtonElement;
        if (!b.dataset.id) return;
        const cols = colCount();
        const step = (
          {
            ArrowLeft: -1,
            ArrowRight: 1,
            ArrowUp: -cols,
            ArrowDown: cols,
          } as Record<string, number>
        )[e.key];
        if (!step) return;
        e.preventDefault();
        for (
          let j = ids.indexOf(b.dataset.id) + step;
          j >= 0 && j < ids.length;
          j += step
        ) {
          const target = cells.get(ids[j]);
          if (target && !target.disabled) {
            target.focus();
            break;
          }
        }
      };
    }
    applyCoords();
    root.classList.toggle("zoomed", !!zoom);
    update();
    function detail(
      c: string,
      ids: string[],
      i: number,
      opts: string[],
      area: HTMLElement,
      grid: HTMLElement,
      origin: HTMLButtonElement,
    ) {
      closeDetail();
      const y = scrollY,
        v = el("section", "", "map-detail"),
        body = el("div");
      v.tabIndex = -1;
      history.pushState({ viewer: true }, "");
      grid.hidden = true;
      land
        .querySelectorAll<HTMLElement>(".district-title,.map-grid")
        .forEach((x) => (x.inert = true));
      tools.inert = true;
      area.append(v);
      v.append(
        button("← 戻る", () => history.back()),
        body,
      );
      returnTo = () => {
        returnTo = undefined;
        stop();
        stop = () => {};
        v.remove();
        grid.hidden = false;
        land
          .querySelectorAll<HTMLElement>(".district-title,.map-grid")
          .forEach((x) => (x.inert = false));
        tools.inert = false;
        root.querySelector(".recent")?.classList.remove("recent");
        cells.get(ids[i])?.classList.add("recent");
        refresh();
        window.scrollTo(0, y);
        origin.focus({ preventScroll: true });
      };
      function draw() {
        stop();
        stop = () => {};
        body.replaceChildren();
        const q = by.get(ids[i])!,
          a = prior(q);
        const pos = opts.indexOf(q.id);
        const move = (step: number) => {
          if (opts[pos + step]) {
            i = ids.indexOf(opts[pos + step]);
            draw();
          }
        };
        const now = el("strong", c + " " + num(i));
        const qid = el("small", q.id, "detail-id");
        now.tabIndex = -1;
        const prev = button("前", () => move(-1)),
          next = button("次", () => move(1));
        prev.disabled = pos === 0;
        next.disabled = pos === opts.length - 1;
        body.append(now, qid, prev, next);
        v.onkeydown = (e) => {
          if (e.key === "Escape") return;
          e.stopPropagation();
          if (e.target instanceof HTMLInputElement) return;
          if (e.repeat) {
            e.preventDefault();
            return;
          }
          if (e.key === "ArrowLeft") move(-1);
          if (e.key === "ArrowRight") move(1);
        };
        const err = el("p"),
          answers = el("div"),
          solution = el("div");
        const segments: string[] = [];
        const expose = () =>
          show(q, "閲覧").catch(() =>
            err.replaceChildren(
              button("提示の保存失敗・再試行", () => {
                err.replaceChildren();
                void expose();
              }),
            ),
          );
        if (isAudio(q)) {
          const previous = latestAudio.get(q.id);
          stop = review(
            q,
            body,
            rec,
            seen,
            save,
            previous?.revision === q.revision ? previous : undefined,
          );
          now.focus();
          v.scrollIntoView({ block: "nearest" });
          return;
        } else {
          const t = el("div");
          t.innerHTML = sentence(q);
          body.append(t);
          void expose();
        }
        body.append(err, answers, solution);
        let pick: string | null = null,
          submitted = false;
        const reveal = async (old = false) => {
          if (submitted) return;
          if (!old) {
            submitted = true;
            answers
              .querySelectorAll("button")
              .forEach((b) => (b.disabled = true));
            rec.practice.push({
              id: q.id,
              uid: crypto.randomUUID(),
              at: Date.now(),
              original: a ? ("uid" in a ? a.uid : a.attemptId) : undefined,
              segments: [...segments],
              choice: pick as Attempt["choice"],
            });
            try {
              await save();
            } catch {
              err.textContent = "練習記録の保存失敗";
            }
          }
          if (!answers.isConnected) return;
          answers.replaceChildren();
          now.focus({ preventScroll: true });
          solution.append(
            el(
              "p",
              (old ? "前回" : "今回") +
                " " +
                ((old ? a?.choice : pick)
                  ? "(" + (old ? a?.choice : pick) + ")"
                  : "保留") +
                "　正答 (" +
                q.key +
                ") " +
                (q.choices as Record<string, string>)[q.key],
            ),
          );
          if (
            q.group.items.every((x) => latest.has(x.id) || rec.practice.some(t=>t.id===x.id && !t.event))
          ) {
            if (q.basis) solution.append(el("p",q.basis));
            if (q.completed) solution.append(el("p",q.completed));
            solution.append(
              el("p", q.feedback.summary),
              ...q.feedback.steps.map((x) => el("p", x.why)),
              ...Object.entries(q.feedback.wrong).map(([k, t]) =>
                el("p", "(" + k + ")　" + t),
              ),
              el("p", q.feedback.transfer),
            );
            if (q.translation) {
              const details=el("details");
              details.append(el("summary","訳"),el("p",q.translation));
              solution.append(details);
            }
          } else
            solution.append(el("p", "文書の全問回答後に共通解説を表示します"));
        };
        const check = button("答え合わせ", () => void reveal());
        check.disabled = true;
        for (const [k, t] of Object.entries(q.choices)) {
          const b = button("(" + k + ") " + t, () => {
            pick = k;
            check.disabled = false;
            answers.querySelector(".current")?.classList.remove("current");
            b.classList.add("current");
          });
          b.classList.add("map-answer");
          answers.append(b);
        }
        answers.append(
          check,
          button("わからない", () => {
            pick = null;
            void reveal();
          }),
        );
        if (a)
          answers.append(button("前回の解答と解説", () => void reveal(true)));
        now.focus();
        v.scrollIntoView({ block: "nearest" });
      }

      draw();
    }
    return {
      dispose: () => {
        stop();
        compact.removeEventListener("change", onResize);
      },
      closeDetail,
      shrink,
    };
  }
  return { mount };
}
