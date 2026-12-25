import "./personal.css";
import { keys, type Key } from "../core";
import type { IDBPDatabase } from "idb";
import { type Entry, type Pack, type Group } from "./pack";
import {
  canPractice,
  compatibleAnswer,
  empty,
  hasRevealed,
  matchesSkill,
  plan,
  related,
  type Answer,
  type Log,
  type Mode,
  type ReviewLocation,
  type Run,
} from "./plan";
import { Player } from "./player";
import { url } from "./load";
export { load, restore, audioIdentity } from "./load";

type Action = () => void;
const el = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  text = "",
  cls = "",
) => {
  const node = document.createElement(tag);
  node.className = cls;
  node.textContent = text;
  return node;
};
const button = (text: string, action: Action, cls = "") => {
  const b = el("button", text, cls);
  b.onclick = action;
  return b;
};
const number = (name: string, n: number) => {
  const input = el("input");
  input.type = "number";
  input.min = "1";
  input.max = "9999";
  input.required = true;
  input.value = String(n);
  input.setAttribute("aria-label", name);
  return input;
};
const toggle = (list: string[], id: string) => {
  const i = list.indexOf(id);
  if (i < 0) list.push(id);
  else list.splice(i, 1);
};
const outcome = (a: Answer) =>
  a.choice === null ? "held" : a.choice === a.key ? "hit" : "miss";
const captions = [
  "",
  "写真描写",
  "応答",
  "会話",
  "説明文",
  "短文穴埋め",
  "長文穴埋め",
  "読解",
];
const uid = () => crypto.randomUUID();
type Pair = { q: Entry; g: Group };
export async function openStudy(
  db: IDBPDatabase,
  p: Pack,
  onAudio: Action,
  delay: number[],
) {
  if (document.querySelector("dialog[open]")) return;
  const log: Log = (await db.get("data", "lr-log")) ?? empty();
  const approved = p.groups.filter(canPractice);
  const groups = approved.filter((g) => g.part !== 2);
  const all = new Map<string, Pair>(
    groups.flatMap((g) => g.items.map((q) => [q.id, { q, g }] as const)),
  );
  const byId = new Map(groups.map((g) => [g.id, g]));
  const previous = (session?: string) =>
    log.trail?.find(
      (link) => link.child === session && all.has(link.ids[link.index]),
    );
  const dialog = el("dialog", "", "viewer lr"),
    body = el("section"),
    err = el("p", "", "err"),
    player = new Player();
  dialog.append(body);
  document.body.append(dialog);
  dialog.showModal();
  let hot: Record<string, Action> = {},
    leave: Action,
    onHide: Action = () => {},
    timer = 0,
    frame = 0,
    blocked = false;
  let part = Number(localStorage.getItem("lr.part") || 1);
  let mode = (localStorage.getItem("lr.mode") || "初見優先") as Mode;
  let count = Number(localStorage.getItem("lr.count") || 10);
  let goal = Number(localStorage.getItem("lr.goal") || 30);
  const latest = (q: Entry) =>
    [...log.attempts]
      .reverse()
      .find((t) => compatibleAnswer(q, t) && t.kind !== "再挑戦");
  function hide() {
    if (document.hidden) onHide();
  }
  function pagehide() {
    onHide();
  }
  document.addEventListener("visibilitychange", hide);
  window.addEventListener("pagehide", pagehide);
  function clear() {
    player.stop();
    clearTimeout(timer);
    cancelAnimationFrame(frame);
    hot = {};
    onHide = () => {};
    body.replaceChildren(err);
    err.textContent = "";
    dialog.scrollTop = 0;
    dialog.focus({ preventScroll: true });
  }
  function close() {
    clear();
    dialog.close();
    dialog.remove();
    document.removeEventListener("visibilitychange", hide);
    window.removeEventListener("pagehide", pagehide);
  }
  function save(then?: Action) {
    if (blocked) return;
    const pending = db.put("data", log, "lr-log");
    if (then) {
      blocked = true;
      body.inert = true;
    }
    pending
      .then(() => {
        if (then) {
          blocked = false;
          body.inert = false;
          then();
        }
      })
      .catch(() => {
        blocked = false;
        body.inert = false;
        player.stop();
        clear();
        err.textContent = "保存できませんでした。空き容量を確認してください。";
        body.append(button("保存を再試行", () => save(then ?? home)));
        leave = () => {};
      });
  }
  dialog.oncancel = (e) => {
    e.preventDefault();
    if (!blocked) leave();
  };
  dialog.onkeydown = (e) => {
    e.stopPropagation();
    if (
      e.isComposing ||
      e.ctrlKey ||
      e.altKey ||
      e.metaKey ||
      e.target instanceof HTMLInputElement ||
      e.target instanceof HTMLSelectElement
    )
      return;
    if (
      e.key === "Enter" &&
      (e.target instanceof HTMLButtonElement ||
        (e.target instanceof HTMLElement && e.target.tagName === "SUMMARY"))
    )
      return;
    const fn = hot[e.key.toLowerCase()];
    if (fn) {
      e.preventDefault();
      if (!e.repeat && !blocked) fn();
    }
  };
  function nav(...nodes: Node[]) {
    const n = el("nav");
    n.append(...nodes);
    return n;
  }
  function header(label: string, back: Action, caption = "戻る") {
    leave = back;
    const row = el("div", "", "row");
    row.append(button("← " + caption, back), el("h2", label));
    body.append(row);
    return row;
  }
  function mark(id: string, parent: HTMLElement, after?: Action) {
    const b = button("", () => {
      toggle(log.saved, id);
      paint();
      save();
      after?.();
    });
    const paint = () => {
      b.textContent = log.saved.includes(id) ? "★ 保存済み　F" : "☆ 保存　F";
      b.classList.toggle("held", log.saved.includes(id));
    };
    paint();
    parent.append(b);
    hot.f = () => b.click();
  }
  function home() {
    clear();
    header("個人教材", close, "ホーム");
    const tabs = nav();
    body.append(tabs);
    for (let i = 1; i <= 7; i++) {
      const b = button(
        "Part " + i,
        () => {
          if (i === 2) {
            close();
            onAudio();
            return;
          }
          part = i;
          localStorage.setItem("lr.part", String(part));
          home();
        },
        part === i ? "current" : "",
      );
      b.disabled = !approved.some((g) => g.part === i);
      tabs.append(b);
    }
    if (log.run) {
      const r = log.run,
        g = byId.get(r.groupIds[r.pos])!;
      const resume = () => exercise(r);
      body.append(
        nav(
          el(
            "p",
            "中断中　Part " + g.part + "　" + r.rows.length + " 問回答済み",
          ),
          button("再開　Enter", resume, "primary"),
        ),
      );
      hot.enter = resume;
    }
    const available = groups.filter((g) => g.part === part);
    const sourceKey = (g: Group) =>
      g.items[0].source.title + "　" + g.items[0].source.edition;
    const books = [...new Set(available.map(sourceKey))];
    const source = el("select");
    source.setAttribute("aria-label", "教材");
    source.add(new Option("全教材", ""));
    for (const b of books) source.add(new Option(b, b));
    const pref = "lr.book." + part;
    const before = localStorage.getItem(pref);
    if (before && books.includes(before)) source.value = before;
    source.onchange = () => {
      localStorage.setItem(pref, source.value);
      home();
    };
    if (books.length > 1) body.append(source);
    const pool = available.filter(
      (g) => !source.value || sourceKey(g) === source.value,
    );
    const list = pool.flatMap((g) => g.items);
    const n = number("指定問題数", count),
      seconds = number("1問の目標秒", goal);
    const order = el("select");
    order.setAttribute("aria-label", "出題順");
    for (const s of ["初見優先", "混合", "弱点復習"])
      order.add(new Option(s, s, false, s === mode));
    const summary = el("p"),
      launch = button("通常演習　Enter", () => begin(set, "通常"), "primary");
    let set: Group[] = [];
    const refresh = () => {
      if (!n.validity.valid || (part >= 5 && !seconds.validity.valid)) {
        launch.disabled = true;
        summary.textContent = "1〜9999 の整数を指定してください";
        return;
      }
      count = +n.value;
      goal = +seconds.value;
      mode = order.value as Mode;
      for (const [k, v] of Object.entries({ count, goal, mode }))
        localStorage.setItem("lr." + k, String(v));
      set = plan(pool, count, mode, log);
      const items = set.flatMap((g) => g.items),
        fresh = items.filter((q) => !log.seen.includes(q.id)).length;
      summary.textContent = items.length
        ? "実施 " +
          items.length +
          " 問　初見 " +
          fresh +
          "　既出 " +
          (items.length - fresh) +
          (items.length !== count ? "　資料ごとに出題" : "")
        : "該当する問題がありません";
      launch.disabled = !items.length || !!log.run;
    };
    const settings = nav(
      el("h2", captions[part]),
      el("small", list.length + " 問"),
      n,
      el("span", "問"),
      order,
    );
    if (part >= 5)
      settings.append(el("span", "1問の目標"), seconds, el("span", "秒"));
    else {
      const volume = el("input");
      volume.type = "range";
      volume.min = "0";
      volume.max = "1";
      volume.step = "0.05";
      volume.value = localStorage.getItem("kabosu.volume") ?? "0.8";
      volume.setAttribute("aria-label", "音量");
      volume.oninput = () =>
        localStorage.setItem("kabosu.volume", volume.value);
      settings.append(el("span", "音量"), volume);
    }
    settings.append(launch);
    body.append(settings, summary);
    n.oninput = seconds.oninput = order.onchange = refresh;
    refresh();
    if (!log.run) hot.enter = () => launch.click();
    for (const input of [n, seconds])
      input.onkeydown = (e) => {
        if (e.key === "Enter" && !e.repeat) {
          e.preventDefault();
          launch.click();
        }
      };
    const filter = nav();
    body.append(filter);
    if (
      log.result &&
      log.attempts.some((a) => a.session === log.result && all.has(a.id))
    )
      filter.append(button("前回の結果", () => result(log.result!)));
    const from = previous(log.result);
    if (from && !log.run)
      filter.append(button("元の復習へ", () => resumeReview(from)));
    const queue = (label: string, ids: string[]) => {
      const b = button(label + " " + ids.length, () => review(ids, 0, home));
      b.disabled = !ids.length || !!log.run;
      filter.append(b);
    };
    const mistakes = list
      .map(latest)
      .filter((a): a is Answer => !!a && a.choice !== a.key);
    queue(
      "誤答・保留",
      mistakes.map((a) => a.id),
    );
    queue(
      "誤答のみ",
      mistakes.filter((a) => a.choice !== null).map((a) => a.id),
    );
    queue(
      "保留のみ",
      mistakes.filter((a) => a.choice === null).map((a) => a.id),
    );
    queue(
      "保存",
      list.filter((q) => log.saved.includes(q.id)).map((q) => q.id),
    );
    if (log.run) return;
    const blocks = el("div", "", "rail"),
      slots = el("div", "", "rail");
    body.append(blocks, slots);
    for (let i = 0; i < list.length; i += 25) {
      const slice = list.slice(i, i + 25);
      const block = button(i + 1 + "–" + (i + slice.length), () => {
        slots.replaceChildren();
        for (const [j, q] of slice.entries()) {
          const a = latest(q);
          const slot = button(
            String(i + j + 1),
            () =>
              review(
                slice.map((x) => x.id),
                j,
                home,
              ),
            a ? outcome(a) : log.seen.includes(q.id) ? "seen" : "",
          );
          if (log.saved.includes(q.id)) slot.classList.add("marked");
          slots.append(slot);
        }
        slots.querySelector("button")?.focus();
      });
      blocks.append(block);
    }
  }
  function begin(set: Group[], kind: Answer["kind"], from?: ReviewLocation) {
    if (!set.length || log.run) return;
    const r: Run = {
      session: uid(),
      kind,
      groupIds: set.map((g) => g.id),
      pos: 0,
      index: 0,
      version: p.version,
      goal,
      rows: [],
      first: [],
      elapsed: [],
      flags: [],
      playhead: 0,
      finishedAudio: false,
      started: false,
    };
    if (from) {
      // Keep the selected subset and the exact parent attempt through a restart.
      const trail = log.trail ?? [];
      const at = trail.findIndex((link) => link.child === from.session);
      log.trail = [...trail.slice(0, at + 1), { ...from, child: r.session }];
    } else delete log.trail;
    log.run = r;
    save(() => exercise(r));
  }
  function material(g: Group, node: HTMLElement, active?: Entry) {
    for (const src of g.images) {
      const img = el("img");
      img.src = url(src);
      img.alt = g.part === 1 ? "設問の写真" : "設問の図表";
      node.append(img);
    }
    for (const doc of g.documents) {
      const d = el("div", "", "lr-doc");
      for (const segment of doc.text.split(/(\{\{[\w.-]+\}\})/g)) {
        if (!segment.startsWith("{{")) d.append(segment);
        else {
          const k = segment.slice(2, -2);
          const gap = el(
            k === active?.gapId ? "mark" : "span",
            "〔" + k + "〕",
          );
          gap.dataset.gap = k;
          d.append(gap);
        }
      }
      node.append(d);
    }
  }
  function prompt(
    q: Entry,
    g: Group,
    parent: HTMLElement,
    choose?: (k: Key) => void,
  ) {
    if (g.part >= 3)
      parent.append(
        el(
          "p",
          g.part === 6
            ? "〔" + q.gapId + "〕"
            : q.stem.replace("{{gap}}", " ______ "),
          "prompt",
        ),
      );
    for (const k of keys) {
      const b = button("", () => choose?.(k), "opt");
      if (!choose) b.disabled = true;
      b.append(el("b", k), g.part === 1 ? "" : q.choices[k]!);
      parent.append(b);
    }
  }
  function exercise(r: Run) {
    clear();
    const g = byId.get(r.groupIds[r.pos])!,
      list = g.items,
      audio = !!g.audio;
    if (!r.started) {
      r.started = true;
      r.first = list.filter((q) => !log.seen.includes(q.id)).map((q) => q.id);
      log.seen.push(...r.first);
      r.elapsed = list.map(() => 0);
      r.playhead = 0;
      r.finishedAudio = false;
      save();
    }
    let stamp = performance.now(),
      lastSave = stamp,
      active = true,
      playing = false;
    function account() {
      const now = performance.now();
      if (r.index < list.length && (!audio || r.finishedAudio))
        r.elapsed[r.index] += now - stamp;
      if (player.playing) r.playhead = player.position;
      stamp = now;
    }
    function pause() {
      if (!active || blocked) return;
      account();
      active = false;
      clear();
      leave = home;
      body.append(
        el("h2", "一時停止"),
        nav(
          button("再開　Enter", () => exercise(r), "primary"),
          button("中断して戻る", home),
        ),
      );
      hot.enter = () => exercise(r);
      save();
    }
    onHide = pause;
    const head = header("Part " + g.part, pause, "中断　Esc"),
      clock = el("span"),
      bar = el("div", "", "bar");
    head.append(clock);
    const wrap = el("div", "", g.part === 5 ? "solo" : "split"),
      left = el("div", "", "material"),
      right = el("div");
    if (g.part !== 5) {
      wrap.append(left);
      material(g, left);
    }
    wrap.append(right);
    body.append(wrap);
    const countdown = () => {
      if (!active) return;
      account();
      if (!audio) {
        const ms = r.elapsed[r.index],
          ratio = ms / (r.goal * 1000);
        clock.textContent = (ms / 1000).toFixed(1) + " / " + r.goal + " 秒";
        bar.style.transform = "scaleX(" + Math.max(0, 1 - ratio) + ")";
        for (const x of [bar, clock]) x.classList.toggle("late", ratio > 1);
      }
      if (stamp - lastSave > 900) {
        save();
        lastSave = stamp;
      }
      frame = requestAnimationFrame(countdown);
    };
    const status = el("span"),
      startAudio = () => {
        if (playing || r.finishedAudio) return;
        playing = true;
        status.textContent = "再生中";
        void player.play(
          url(g.audio!),
          r.playhead,
          undefined,
          () => {
            playing = false;
            r.finishedAudio = true;
            r.playhead =
              p.media.find((m) => m.file === g.audio)?.duration ?? r.playhead;
            stamp = performance.now();
            status.textContent = "回答待ち";
            save();
            if (r.index === list.length) next();
          },
          () => {
            playing = false;
            status.textContent = "再生できません。再試行してください";
            play.disabled = false;
          },
        );
        play.disabled = true;
      };
    const play = button("▶ 再生　Enter", startAudio);
    if (audio) {
      head.append(status, play);
      hot.enter = startAudio;
      if (r.finishedAudio) {
        play.disabled = true;
        status.textContent = "回答待ち";
      } else if (g.part === 1 || r.playhead > 0) startAudio();
      else status.textContent = "先読み";
    } else head.append(bar);
    function next() {
      if (r.index < list.length) {
        render();
        return;
      }
      if (audio && !r.finishedAudio && g.part !== 1) {
        right.replaceChildren(
          el("p", "回答済み"),
          button("音声を終了して進む", advance),
        );
        hot.enter = advance;
        return;
      }
      advance();
    }
    function advance() {
      if (!active) return;
      active = false;
      clear();
      r.pos++;
      r.index = 0;
      r.started = false;
      if (r.pos < r.groupIds.length) {
        save(() => exercise(r));
        return;
      }
      log.result = r.session;
      delete log.run;
      save(() => result(r.session));
    }
    function render() {
      right.replaceChildren();
      const q = list[r.index];
      if (g.part === 3 || g.part === 4) dialog.scrollTop = 0;
      if (!q) {
        next();
        return;
      }
      const flag = el("div");
      head.querySelector(".flag")?.remove();
      flag.className = "flag";
      head.append(flag);
      mark(q.id, flag);
      left.querySelectorAll<HTMLElement>("[data-gap]").forEach((x) => {
        const here = x.dataset.gap === q.gapId;
        x.classList.toggle("hit", here);
        if (here) x.scrollIntoView({ block: "nearest" });
      });
      const answer = (choice: Key | null) => {
        if (!active || blocked || list[r.index] !== q) return;
        if (audio && !r.finishedAudio && !player.playing && choice !== null) {
          status.textContent = "再生してから答えてください";
          return;
        }
        account();
        const spokenEnd =
          g.lines.find((l) => l.speaker === "Q" + q.source.number)?.end ??
          g.lines.at(-1)?.end;
        const wait =
          spokenEnd != null && (r.finishedAudio || r.playhead >= spokenEnd)
            ? Math.max(0, r.playhead - spokenEnd) +
              Math.round(r.elapsed[r.index])
            : null;
        const row: Answer = {
          uid: uid(),
          session: r.session,
          kind: r.kind,
          id: q.id,
          revision: q.revision,
          choice,
          key: q.key,
          at: Date.now(),
          flag: log.saved.includes(q.id),
          first: r.kind !== "再挑戦" && r.first.includes(q.id),
          afterReveal: hasRevealed(q, log),
          goal: audio ? null : r.goal,
          ms: audio ? wait : Math.round(r.elapsed[r.index]),
          audioMs: audio ? r.playhead : 0,
        };
        log.attempts.push(row);
        r.rows.push(row);
        r.index++;
        if (
          r.index === list.length &&
          (r.finishedAudio || !audio || choice === null || g.part === 1)
        ) {
          if (g.part === 5) {
            active = false;
            cancelAnimationFrame(frame);
            right.replaceChildren(
              el("h2", choice === q.key ? "○" : "正答　" + q.key, outcome(row)),
            );
            save(() => {
              timer = window.setTimeout(
                () => {
                  active = true;
                  advance();
                },
                delay[choice === null ? 2 : choice === q.key ? 0 : 1] ?? 350,
              );
            });
          } else advance();
        } else {
          save();
          next();
        }
      };
      if (g.part === 3 || g.part === 4) {
        const preview = el("section");
        for (const [i, x] of list.entries()) {
          if (i === r.index) prompt(x, g, preview, answer);
          else if (i > r.index) {
            const d = el("div");
            d.append(
              el("p", x.stem, "prompt"),
              ...keys.map((k) => el("div", k + "　" + x.choices[k])),
            );
            preview.append(d);
          }
        }
        right.append(preview);
      } else prompt(q, g, right, answer);
      for (const [i, k] of keys.entries())
        hot[k.toLowerCase()] = hot[String(i + 1)] = () => answer(k);
      hot[" "] = () => answer(null);
      const hold = button("わからない　Space", hot[" "]);
      if (g.part === 3 || g.part === 4)
        right.querySelector(".opt:nth-of-type(4)")?.after(hold);
      else right.append(hold);
      dialog.focus({ preventScroll: true });
    }
    if (
      r.index === list.length &&
      (!audio || r.finishedAudio || g.part === 1)
    ) {
      advance();
      return;
    }
    render();
    countdown();
  }
  function resumeReview(from: ReviewLocation) {
    const ids = from.ids.filter((id) => all.has(id)),
      index = ids.indexOf(from.ids[from.index]),
      session = from.session;
    if (!session) return review(ids, index, home);
    const source = new Map(
      log.attempts.filter((a) => a.session === session).map((a) => [a.id, a]),
    );
    review(
      ids,
      index,
      () => result(session),
      ids.map((id) => source.get(id)!),
    );
  }
  function result(session: string) {
    clear();
    const rows = log.attempts.filter(
      (a) => a.session === session && all.has(a.id),
    );
    if (!rows.length) {
      home();
      return;
    }
    header(rows[0].kind + "の結果", home, "個人教材");
    body.append(
      el(
        "h2",
        "正解　" +
          rows.filter((a) => a.choice === a.key).length +
          " / " +
          rows.length,
      ),
    );
    const subset = (name: string, selected: Answer[]) => {
      const b = button(name + "　" + selected.length, () =>
        review(
          selected.map((a) => a.id),
          0,
          () => result(session),
          selected,
        ),
      );
      b.disabled = !selected.length || !!log.run;
      return b;
    };
    const mistakes = rows.filter((a) => a.choice !== a.key);
    const first = subset("誤答・保留", mistakes);
    body.append(
      nav(
        first,
        subset(
          "誤答のみ",
          mistakes.filter((a) => a.choice !== null),
        ),
        subset(
          "保留のみ",
          mistakes.filter((a) => a.choice === null),
        ),
        subset(
          "保存",
          rows.filter((a) => log.saved.includes(a.id)),
        ),
        subset("全問", rows),
      ),
    );
    if (mistakes.length) hot.enter = () => first.click();
    const from = previous(session);
    if (from && !log.run) {
      const actions = nav(button("元の復習へ", () => resumeReview(from)));
      if (rows[0].kind === "類題") {
        const origin = all.get(from.ids[from.index])!.q;
        const ids = rows.map((a) => a.id);
        for (const [j, id] of ids.entries()) {
          if (!matchesSkill(origin, all.get(id)!.q)) continue;
          actions.append(
            button("確認対象　" + (j + 1) + "問目の根拠", () =>
              review(ids, j, () => result(session), rows),
            ),
          );
        }
      }
      body.append(actions);
    }
    const rail = el("div", "", "rail");
    body.append(rail);
    for (const [i, a] of rows.entries()) {
      const b = button(
        i + 1 + (a.choice === a.key ? " ○" : a.choice ? " ×" : " △"),
        () =>
          review(
            rows.map((a) => a.id),
            i,
            () => result(session),
            rows,
          ),
        outcome(a),
      );
      b.disabled = !!log.run;
      rail.append(b);
    }
  }
  function review(ids: string[], i: number, back: Action, rows?: Answer[]) {
    clear();
    const { q, g } = all.get(ids[i])!,
      a = rows?.[i] ?? latest(q);
    const present = () => {
      if (log.seen.includes(q.id)) return;
      log.seen.push(q.id);
      save();
    };
    // A photograph alone does not expose any of the recorded options.
    if (g.part !== 1) present();
    const row = header(
      "Part " + g.part + "　" + (i + 1) + " / " + ids.length,
      back,
    );
    const move = (j: number) => {
      if (j >= 0 && j < ids.length) review(ids, j, back, rows);
    };
    hot.arrowleft = () => move(i - 1);
    hot.arrowright = () => move(i + 1);
    const left = button("← 前", hot.arrowleft),
      right = button("次 →", hot.arrowright);
    left.disabled = i === 0;
    right.disabled = i + 1 === ids.length;
    row.append(left, right);
    mark(q.id, row);
    const wrap = el("div", "", g.part === 5 ? "solo" : "split"),
      docs = el("div", "", "material"),
      panel = el("div");
    if (g.part !== 5) {
      material(g, docs, q);
      wrap.append(docs);
    }
    wrap.append(panel);
    body.append(wrap);
    const canReveal =
      g.items.length === 1 ||
      g.items.every((x) => log.attempts.some((a) => compatibleAnswer(x, a)));
    const script = el("section"),
      lesson = el("section", "", "lesson"),
      support = el("details");
    prompt(q, g, panel);
    const tools = nav();
    panel.append(tools, lesson);
    const location: ReviewLocation = {
      ids,
      index: i,
      session: rows?.[i].session,
    };
    const again = () => begin([g], "再挑戦", location);
    const listen = (l?: Group["lines"][number]) => {
      void player
        .play(
          url(g.audio!),
          l?.start ?? 0,
          l?.end,
          () => {},
          () => {
            err.textContent = "音声を読み込めませんでした";
          },
          rate,
        )
        .then(() => {
          if (panel.isConnected && player.playing) present();
        });
    };
    let rate = 1;
    if (g.audio) {
      onHide = () => player.stop();
      const togglePlay = () => (player.playing ? player.stop() : listen());
      const speed = button("1×", () => {
        rate = rate === 1 ? 0.75 : 1;
        speed.textContent = rate + "×";
      });
      tools.append(
        button("▶ 全体", () => listen()),
        button("停止", () => player.stop()),
        speed,
      );
      hot[" "] = togglePlay;
    }
    const reveal = () => {
      if (!canReveal) return;
      present();
      if (!hasRevealed(q, log)) {
        log.reveals.push({ id: q.id, at: Date.now(), revision: q.revision });
        save();
      }
      lesson.replaceChildren();
      const f = q.feedback;
      lesson.append(el("h2", "正答　" + q.key, "hit"));
      if (a && compatibleAnswer(q, a))
        lesson.append(
          el(
            "p",
            "回答　" +
              (a.choice ?? "保留") +
              (a.goal
                ? "　" +
                  ((a.ms ?? 0) / 1000).toFixed(1) +
                  " / " +
                  a.goal +
                  " 秒"
                : ""),
            outcome(a),
          ),
        );
      else if (a) lesson.append(el("small", "別の版での回答です"));
      if (g.part === 5)
        lesson.append(el("p", q.stem.replace("{{gap}}", q.choices[q.key]!)));
      if (q.basis) lesson.append(el("small", "決め手　" + q.basis));
      const from = previous(a?.session);
      if (
        a?.kind === "類題" &&
        from &&
        matchesSkill(all.get(from.ids[from.index])!.q, q)
      ) {
        lesson.append(el("h3", "確認対象の根拠"), el("p", f.steps[0].focus));
      }
      lesson.append(
        el("p", f.summary),
        el("h3", "次の問題で試すこと"),
        el("p", f.transfer, "hit"),
      );
      const detail = el("details");
      detail.append(el("summary", "判断手順と全選択肢の理由"));
      for (const s of f.steps) detail.append(el("h3", s.focus), el("p", s.why));
      for (const k of keys)
        if (q.feedback.wrong[k])
          detail.append(el("p", k + "　" + q.feedback.wrong[k]));
      support.append(el("summary", "訳と出典"), el("p", q.translation));
      for (const doc of g.documents) support.append(el("p", doc.translation));
      const s = q.source;
      support.append(
        el(
          "small",
          s.title +
            "　" +
            s.edition +
            "　PDF p." +
            s.page +
            "　問" +
            s.number +
            "　rev." +
            q.revision,
        ),
      );
      lesson.append(detail, support);
      hot.t = () => {
        support.open = !support.open;
      };
      if (g.audio) {
        const translations: HTMLElement[] = [];
        for (const [j, l] of g.lines.entries()) {
          const b = button(
            "▶ " + l.speaker + "　" + l.en,
            () => listen(l),
            "script-line",
          );
          const ja = el("small", l.ja);
          ja.hidden = true;
          translations.push(ja);
          b.append(ja);
          script.append(b);
          if (j < 9) hot[String(j + 1)] = () => b.click();
        }
        docs.append(script);
        const hide = () => {
          script.hidden = !script.hidden;
          lesson.hidden = script.hidden;
          dialog.focus({ preventScroll: true });
        };
        hot.s = hide;
        support.ontoggle = () => {
          for (const ja of translations) ja.hidden = !support.open;
        };
        tools.append(button("原文・解説　S", hide), button("訳　T", hot.t));
      }
      const next = related(
        groups.filter((x) => x.part === g.part),
        q,
        log.seen,
      );
      const actions = nav(button("再挑戦", again));
      if (next) {
        hot.n = () => begin([next], "類題", location);
        actions.append(button("未見の類題　N", hot.n, "primary"));
      } else actions.append(el("small", "未見の類題なし"));
      lesson.append(actions);
      // Opening the explanation removes the focused disclosure button.
      dialog.focus({ preventScroll: true });
    };
    if (!canReveal) {
      lesson.append(
        el("p", "共通資料の解説は、全設問に回答した後に開けます。"),
        button("この資料を解く", () => begin([g], "通常")),
      );
    } else if (!a || !compatibleAnswer(q, a)) {
      lesson.append(
        button("解説を見る", reveal),
        button("この問題を解く", () => begin([g], "通常")),
      );
    } else reveal();
  }
  home();
}
export { snapshotLog, mergeLog, downloadBackup } from "./history";
