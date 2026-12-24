import { z } from "zod";
import { motionOff } from "./motion";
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
const stamp = z.object({ book: id, id, revision: pos, at: pos, path: text });
const trial = z.object({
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
});
export const records = z.object({
  shown: z.array(stamp),
  practice: z.array(z.union([result, trial])),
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
      role === "focus"
        ? target === "Q"
        : role === "evidence"
          ? target === q.key
          : target !== "Q" && target !== q.key,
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
  const dialog = box.closest("dialog")!,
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
  const flag = button("保存 F", () => {
    marked = !marked;
    flag.classList.toggle("current", marked);
    record("bookmark");
  });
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
  function paintOptions() {
    panel.classList.toggle("translated", translation);
    panel.classList.toggle("colored", highlight);
    tr.classList.toggle("current", translation);
    hi.classList.toggle("current", highlight);
  }
  const reveal = () => {
    revealed = true;
    stop();
    bar.replaceChildren(
      button("▶ 全体", () => play("全体")),
      button("質問＋正答", () => play("組")),
      button("停止", stop),
      repeat,
      rate,
      tr,
      hi,
      flag,
    );
    paintOptions();
    const marks = ranges(q);
    for (const k of lines) {
      const row = el("div", "", "utterance"),
        line = k === "Q" ? q.stem : q.choices[k],
        run = () => play(k);
      const script = button("", run, "script");
      let offset = 0;
      for (const x of marks.filter(
        (x) =>
          x.target === k && (x.role !== "distractor" || original?.choice === k),
      )) {
        script.append(
          line.slice(offset, x.start),
          el("span", line.slice(x.start, x.end), x.role),
        );
        offset = x.end;
      }
      script.append(
        line.slice(offset),
        el("small", q.translation[k], "translation"),
      );
      row.append(
        button("▶ " + k, run),
        script,
        el(
          "small",
          (q.key === k ? "✓ 正答 " : "") +
            (original?.choice === k ? "あなたの回答" : ""),
        ),
      );
      rows.set(k, row);
      panel.append(row);
    }
    if (original?.choice === null)
      panel.append(el("small", "あなたの回答　保留"));
    const details = el("details");
    details.append(
      el("summary", "詳しく見る"),
      el("p", q.feedback.summary),
      ...q.feedback.steps.map((s) => el("p", s.focus + "　" + s.why)),
      ...Object.entries(q.feedback.wrong).map(([k, v]) =>
        el("p", k + "　" + v),
      ),
    );
    panel.append(
      el("h3", "聞き取りのポイント"),
      el("p", q.feedback.transfer),
      details,
    );
    dialog.focus({ preventScroll: true });
    record("reveal");
  };
  if (original) reveal();
  else
    bar.append(
      button("▶ 全体", () => play("全体")),
      button("停止", stop),
      flag,
      button("解説を見る", reveal),
    );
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
  const counts = (qs: Item[]) => {
    const n = (s: string) => qs.filter((q) => state(q) === s).length;
    return (
      qs.length -
      n("empty") +
      " / " +
      qs.length +
      "　" +
      Object.entries(label)
        .map(([k, v]) => v + n(k))
        .join(" ")
    );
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
  let select = false,
    last = "",
    filter = "",
    stop = () => {};
  const stack: HTMLDialogElement[] = [];
  function modal(title: string) {
    const d = el("dialog", "", "viewer"),
      base = document.activeElement as HTMLElement,
      y = scrollY,
      parent = stack.at(-1),
      top = parent?.scrollTop;
    d.setAttribute("aria-label", title);
    d.append(
      button("← 戻る", () => history.back()),
      el("strong", title),
    );
    d.oncancel = (e) => {
      e.preventDefault();
      history.back();
    };
    d.onkeydown = (e) => {
      e.stopPropagation();
      if (e.repeat && e.key === "Enter") e.preventDefault();
    };
    document.body.append(d);
    stack.push(d);
    history.pushState({ viewer: true }, "");
    d.showModal();
    window.addEventListener(
      "popstate",
      function pop(e) {
        if (stack.at(-1) !== d) return;
        e.stopImmediatePropagation();
        window.removeEventListener("popstate", pop, true);
        stack.pop();
        stop();
        stop = () => {};
        const finish = () => {
          base.classList.remove("origin");
          d.close();
          d.remove();
          if (parent) parent.scrollTop = top!;
          window.scrollTo(0, y);
          base.focus({ preventScroll: true });
        };
        if (d.classList.contains("zoom") && !motionOff() && base.isConnected)
          animate(d, base, true).finished.then(finish, finish);
        else finish();
      },
      true,
    );
    return d;
  }
  function animate(d: HTMLElement, b: HTMLElement, reverse = false) {
    const a = b.getBoundingClientRect(),
      r = d.getBoundingClientRect();
    return d.animate(
      [
        {
          transform:
            "translate(" +
            (a.x + a.width / 2 - r.x - r.width / 2) +
            "px," +
            (a.y + a.height / 2 - r.y - r.height / 2) +
            "px) scale(" +
            a.width / r.width +
            "," +
            a.height / r.height +
            ")",
        },
        { transform: "none" },
      ],
      {
        duration: 200,
        easing: "ease-out",
        direction: reverse ? "reverse" : "normal",
      },
    );
  }
  function minis(c: string, box: Element) {
    const ids = order.get(c)!;
    for (let i = 0; i < ids.length; i += 25) {
      const b = button("", () => open(c, i, b), "mini");
      b.disabled = !ids.slice(i, i + 25).some((id) => by.has(id));
      b.setAttribute(
        "aria-label",
        c + " " + num(i) + "–" + num(Math.min(i + 24, ids.length - 1)),
      );
      for (const id of ids.slice(i, i + 25)) {
        const q = by.get(id);
        b.append(
          el(
            "i",
            "",
            q
              ? state(q) +
                  (marked(q) ? " flagged" : "") +
                  (seen.has(id) && !prior(q) ? " viewed" : "")
              : "hole",
          ),
        );
        (b.lastChild as HTMLElement).dataset.id = id;
        if (q && isAudio(q))
          (b.lastChild as HTMLElement).classList.add("voice");
      }
      box.append(b);
    }
  }
  function overview() {
    const d = modal("全体");
    d.append(el("p", counts(items)));
    for (const part of new Set(
      items.map((q) => (isAudio(q) ? 2 : q.group.part)),
    ))
      d.append(
        el(
          "p",
          "Part " +
            part +
            "　" +
            counts(
              items.filter((q) => (isAudio(q) ? 2 : q.group.part) === part),
            ),
        ),
      );
    for (const [c, qs] of cards) {
      const box = el("div", "", "minirow");
      d.append(el("p", c + "　" + counts(qs)), box);
      minis(c, box);
    }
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
  function open(c: string, start: number, base: HTMLElement) {
    if (document.querySelector(".zoom")) return;
    base.classList.add("origin");
    base.focus({ preventScroll: true });
    const ids = order.get(c)!,
      d = modal(c);
    d.classList.add("zoom");
    const top = el("div"),
      grid = el("div", "", "biggrid");
    d.append(top, grid);
    let index = start;
    const eligible = (id: string) =>
      by.has(id) && (!filter || state(by.get(id)!) === filter);
    function render() {
      const opts = ids.filter(eligible),
        chunk = ids.slice(index, index + 25);
      const prev = button("前の範囲", () => {
          index -= 25;
          render();
        }),
        next = button("次の範囲", () => {
          index += 25;
          render();
        });
      prev.disabled = !index;
      next.disabled = index + 25 >= ids.length;
      top.replaceChildren(
        el(
          "p",
          num(index) +
            "–" +
            num(index + chunk.length - 1) +
            "　対象 " +
            opts.length +
            "件",
        ),
        prev,
        next,
      );
      for (const [k, l] of [
        ["missed", "誤答のみ"],
        ["held", "保留のみ"],
        ["", "解除"],
      ])
        top.append(
          button(
            l,
            () => {
              filter = k;
              render();
            },
            filter === k ? "current" : "",
          ),
        );
      top.append(
        button(select ? "選択終了" : "選択", () => {
          select = !select;
          render();
        }),
      );
      if (select) {
        const batch = (arr: string[]) => {
          arr.filter(eligible).forEach((id) => chosen.add(id));
          render();
        };
        const out = button("出力 " + chosen.size + "件", output);
        out.disabled = !chosen.size;
        top.append(
          button("範囲一括", () => batch(chunk)),
          button("絞り込み全件", () => batch(opts)),
          button("全解除", () => {
            chosen.clear();
            render();
          }),
          out,
        );
      }
      grid.replaceChildren();
      d.focus({ preventScroll: true });
      for (let j = 0; j < 25; j++) {
        const id = chunk[j],
          q = by.get(id),
          i = index + j;
        if (!q) {
          grid.append(el("span"));
          continue;
        }
        const s = state(q),
          b = button(
            num(i) + " " + symbol[s] + (select && chosen.has(id) ? " ✓" : ""),
            () => {
              if (select) {
                if (chosen.has(id)) chosen.delete(id);
                else chosen.add(id);
                render();
                (grid.children[j] as HTMLElement).focus();
                return;
              }
              detail(i, opts);
            },
            "cell " +
              s +
              (marked(q) ? " flagged" : "") +
              (id === last ? " recent" : ""),
          );
        if (isAudio(q)) {
          b.dataset.id = id;
          b.classList.add("voice");
          b.classList.toggle("viewed", seen.has(id) && !prior(q));
        }
        b.setAttribute("aria-label", num(i) + " " + label[s]);
        if (select) b.setAttribute("aria-pressed", String(chosen.has(id)));
        b.disabled = !eligible(id);
        b.onkeydown = (e) => {
          const step: Record<string, number> = {
            ArrowLeft: -1,
            ArrowRight: 1,
            ArrowUp: -5,
            ArrowDown: 5,
          };
          const n = step[e.key];
          if (!n) return;
          e.preventDefault();
          for (let a = j + n; a >= 0 && a < 25; a += n) {
            const t = grid.children[a];
            if (t instanceof HTMLButtonElement && !t.disabled) {
              t.focus();
              break;
            }
          }
        };
        grid.append(b);
      }
    }
    function detail(i: number, opts: string[]) {
      const v = modal("個別"),
        body = el("section");
      v.append(body);
      v.addEventListener("close", () => {
        for (const item of grid.querySelectorAll(".cell"))
          item.classList.toggle(
            "recent",
            ids[index + Array.from(grid.children).indexOf(item)] === last,
          );
      });
      function draw() {
        stop();
        body.replaceChildren();
        const q = by.get(ids[i])!,
          a = prior(q);
        last = q.id;
        history.replaceState({ viewer: true, c, id: q.id, filter, index }, "");
        const move = (n: number) => {
          const id = opts[opts.indexOf(q.id) + n];
          if (id) {
            i = ids.indexOf(id);
            draw();
          }
        };
        const now = button(
          c +
            " " +
            num(Math.floor(i / 25) * 25) +
            "–" +
            num(Math.min(ids.length - 1, Math.floor(i / 25) * 25 + 24)) +
            "　" +
            num(i),
          () => {
            index = Math.floor(i / 25) * 25;
            render();
            v.addEventListener("close", () =>
              (grid.children[i % 25] as HTMLElement).focus(),
            );
            history.back();
          },
        );
        body.append(
          now,
          button("前", () => move(-1)),
          button("次", () => move(1)),
        );
        v.onkeydown = (e) => {
          e.stopPropagation();
          if (e.target instanceof HTMLInputElement) return;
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
          v.scrollTop = 0;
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
                ((old ? a?.choice : pick) ?? "保留") +
                "　正答 " +
                q.key +
                " " +
                (q.choices as Record<string, string>)[q.key],
            ),
          );
          if (q.completed)
            solution.append(el("p", q.completed), el("p", q.translation));
          if (
            q.group.part !== 6 ||
            q.group.items.every((x) => latest.has(x.id))
          )
            solution.append(
              el("p", q.feedback.summary),
              ...q.feedback.steps.map((x) => el("p", x.why)),
              ...Object.entries(q.feedback.wrong).map(([k, t]) =>
                el("p", k + "　" + t),
              ),
              el("p", q.feedback.transfer),
            );
          else
            solution.append(el("p", "文書の全問回答後に共通解説を表示します"));
        };
        const check = button("答え合わせ", () => void reveal());
        check.disabled = true;
        for (const [k, t] of Object.entries(q.choices)) {
          const b = button(k + " " + t, () => {
            pick = k;
            check.disabled = false;
            answers.querySelector(".current")?.classList.remove("current");
            b.classList.add("current");
          });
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
        v.scrollTop = 0;
      }
      draw();
    }

    render();
    const first = grid.querySelector<HTMLButtonElement>("button:enabled");
    first?.focus({ preventScroll: true });
    if (!motionOff()) {
      const motion = animate(d, base);
      const resize = () => motion.finish();
      window.addEventListener("resize", resize, { once: true });
      motion.finished.then(() => window.removeEventListener("resize", resize));
    }
  }
  return { minis, overview };
}
