import type { IDBPDatabase } from "idb";
import { review, bookmark, type Records, type spoken } from "./study";
type Voice = ReturnType<typeof spoken>[number];
type Session = {
  sessionId: string;
  ids: string[];
  pos: number;
  trial: Records["audio"][number];
  time: number;
  started: boolean;
  elapsed?: number;
  originals?: string[];
};
const abc = ["A", "B", "C"] as const;
export async function listen(
  all: Voice[],
  rec: Records,
  seen: Set<string>,
  db: IDBPDatabase,
  home: () => void,
  delay: number[],
) {
  async function savePair(records: Records, next: Session | undefined) {
    const tx = db.transaction("data", "readwrite");
    const done = tx.done;
    // A synchronous error on the second put must also cancel the first.
    void done.catch(() => {});
    try {
      await tx.store.put(records, "records");
      await tx.store.put(next, "listen");
      await done;
    } catch (error) {
      try {
        tx.abort();
      } catch {
        /* already aborted */
      }
      await done.catch(() => {});
      throw error;
    }
  }
  let sample: AudioContext | undefined;
  const d = document.createElement("dialog");
  d.className = "viewer";
  document.body.append(d);
  d.showModal();
  d.focus();
  const add = (s: string) => {
    const p = document.createElement("p");
    p.textContent = s;
    d.append(p);
    return p;
  };
  const btn = (s: string, fn: () => void) => {
    const b = document.createElement("button");
    b.textContent = s;
    b.onclick = fn;
    d.append(b);
    return b;
  };
  let session: Session | undefined = await db.get("data", "listen"),
    audio: HTMLAudioElement | undefined,
    epoch = 0,
    timer = 0,
    frame = 0,
    busy = false,
    paused = false,
    waiting: number | undefined,
    back: (() => void) | undefined,
    stop = () => {};
  function clear() {
    if (sample) {
      void sample.close();
      sample = undefined;
    }
    epoch++;
    stop();
    stop = () => {};
    audio?.pause();
    audio = undefined;
    cancelAnimationFrame(frame);
    clearTimeout(timer);
    d.replaceChildren();
    d.focus();
    waiting = undefined;
    d.classList.remove("exercise");
    back = undefined;
  }
  function leave() {
    if (busy) return;
    clear();
    d.close();
    d.remove();
    document.removeEventListener("visibilitychange", hide);
    window.removeEventListener("pagehide", hide);
    home();
  }
  const current = () => all.find((q) => q.id === session!.ids[session!.pos])!;
  function trial(
    q: Voice,
    sessionId: string,
    original?: string,
  ): Session["trial"] {
    return {
      part: 2,
      book: q.book,
      revision: q.revision,
      sessionId,
      uid: crypto.randomUUID(),
      id: q.id,
      at: Date.now(),
      choice: null,
      answer: q.key,
      first: !seen.has(q.id),
      flag: bookmark(rec, q),
      changes: 0,
      original,
      event: original ? "retry" : undefined,
      full: false,
      interrupted: false,
      replay: false,
      initial: null,
      final: null,
      wait: null,
      version: q.audio.version,
    };
  }
  function setup() {
    clear();
    paused = false;
    add("Part 2　音声演習");
    const n = document.createElement("input");
    n.type = "number";
    n.min = "1";
    n.value = localStorage.getItem("kabosu.audio.count") ?? "10";
    n.setAttribute("aria-label", "音声問題数");
    d.append(n);
    for (const k of [5, 10, 25])
      btn(k + "問", () => {
        n.value = String(k);
        update();
      });
    let strategy = localStorage.getItem("kabosu.audio.mode") ?? "初見優先",
      pool: Voice[] = [];
    const modes = ["初見優先", "弱点優先", "混合"].map((name) =>
      btn(name, () => {
        strategy = name;
        update();
      }),
    );
    const desc = add("");
    const volume = document.createElement("input");
    volume.type = "range";
    volume.max = "1";
    volume.step = "0.05";
    volume.value = localStorage.getItem("kabosu.volume") ?? "0.8";
    volume.setAttribute("aria-label", "音量");
    volume.oninput = () => localStorage.setItem("kabosu.volume", volume.value);
    d.append(volume);
    btn("音量確認", () => {
      sample ??= new AudioContext();
      const osc = sample.createOscillator(),
        gain = sample.createGain();
      gain.gain.value =
        0.04 * Number(localStorage.getItem("kabosu.volume") ?? "0.8");
      osc.connect(gain).connect(sample.destination);
      osc.start();
      osc.stop(sample.currentTime + 0.35);
    });

    const start = btn("音声を開始", () => {
      localStorage.setItem("kabosu.audio.count", n.value);
      localStorage.setItem("kabosu.audio.mode", strategy);
      begin(pool.map((q) => q.id));
    });
    function update() {
      modes.forEach((b) =>
        b.classList.toggle("current", b.textContent === strategy),
      );
      const latest = new Map(rec.audio.map((x) => [x.id, x]));
      function rank(q: Voice) {
        const t = latest.get(q.id);
        if (strategy === "弱点優先")
          return (t && t.choice !== t.answer) || bookmark(rec, q) ? 0 : 1;
        return strategy === "混合" ? 0 : Number(seen.has(q.id));
      }
      pool = all
        .map((q) => ({ q, rank: rank(q), sort: Math.random() }))
        .sort((a, b) => a.rank - b.rank || a.sort - b.sort)
        .slice(0, n.valueAsNumber)
        .map((x) => x.q);
      const fresh = pool.filter((q) => !seen.has(q.id)).length;
      desc.textContent =
        pool.length +
        "問　初見 " +
        fresh +
        "　既出 " +
        (pool.length - fresh) +
        "　最大 " +
        all.length +
        " 問";
      start.disabled = !pool.length || !n.validity.valid;
    }
    n.oninput = update;
    update();
    const recent = rec.audio.at(-1);
    if (recent) btn("前回の結果", () => finish(recent.sessionId));
    btn("戻る", leave);
  }
  function begin(ids: string[], originals?: string[]) {
    const sessionId = crypto.randomUUID();
    session = {
      ids,
      sessionId,
      originals,
      pos: 0,
      time: 0,
      started: false,
      trial: trial(
        all.find((q) => q.id === ids[0])!,
        sessionId,
        originals?.[0],
      ),
    };
    play();
  }
  const elapsed = (s: Session) =>
    (s.elapsed ?? 0) +
    (waiting === undefined ? 0 : performance.now() - waiting);
  function hold(message = "一時停止") {
    if (!session || busy || paused) return;
    const s = session;
    if (audio && s.started && audio.readyState >= 1 && !s.trial.full)
      s.time = audio.currentTime * 1000;
    if (waiting !== undefined) s.elapsed = elapsed(s);
    s.trial.interrupted = true;
    paused = true;
    clear();
    add(message);
    btn("再開　Enter", play);
    btn("中断して戻る", leave);
    db.put("data", s, "listen").catch(() => add("中断保存失敗"));
  }
  function hide() {
    if (document.hidden) {
      if (session) hold();
      else if (!back) stop();
    }
  }
  document.addEventListener("visibilitychange", hide);
  window.addEventListener("pagehide", hide);
  d.oncancel = (e) => {
    e.preventDefault();
    if (busy) return;
    if (back) back();
    else if (!session || paused) leave();
    else hold();
  };
  d.onkeydown = (e) => {
    e.stopPropagation();
    if (
      !session ||
      e.ctrlKey ||
      e.metaKey ||
      e.altKey ||
      (e.target instanceof HTMLInputElement && e.target.type !== "range")
    )
      return;
    if (e.repeat) {
      e.preventDefault();
      return;
    }
    if (
      paused &&
      e.key === "Enter" &&
      !(e.target instanceof HTMLButtonElement)
    ) {
      e.preventDefault();
      play();
      return;
    }
    if (["1", "2", "3", "4", " ", "f", "F"].includes(e.key)) {
      e.preventDefault();
      if (!paused && !busy) input(e.key);
    }
  };
  let input = (k: string) => {};
  function play() {
    if (!session || busy || document.hidden || !d.isConnected) return;
    const s = session,
      q = current(),
      t = s.trial;
    clear();
    paused = false;
    if (
      !q ||
      q.book !== t.book ||
      q.revision !== t.revision ||
      q.audio.version !== t.version
    ) {
      add("教材の版が変わりました");
      btn("中断を解除", async () => {
        await db.delete("data", "listen");
        session = undefined;
        setup();
      });
      return;
    }
    if (!s.started && t.original) {
      const original = rec.audio.find(
        (x) =>
          x.uid === t.original &&
          x.id === q.id &&
          x.book === q.book &&
          x.revision === q.revision,
      );
      if (!original) {
        add("元の記録が見つかりません");
        btn("戻る", leave);
        return;
      }
      t.afterReveal = rec.practice.some(
        (x) =>
          x.event === "reveal" &&
          x.id === q.id &&
          x.revision === q.revision &&
          x.book === q.book,
      )
        ? true
        : original.changes === undefined
          ? undefined
          : false;
    }
    const a = q.audio,
      m = (audio = new Audio(a.src)),
      token = epoch;
    const volume = document.createElement("input");
    volume.type = "range";
    volume.min = "0";
    volume.max = "1";
    volume.step = "0.05";
    volume.value = localStorage.getItem("kabosu.volume") ?? "0.8";
    volume.setAttribute("aria-label", "音量");
    m.volume = Number(volume.value);
    volume.oninput = () => {
      m.volume = Number(volume.value);
      localStorage.setItem("kabosu.volume", volume.value);
    };
    d.classList.add("exercise");
    const nav = document.createElement("header");
    d.append(nav);
    const flag = btn("保存 F", () => input("f"));
    nav.append(
      btn("中断 Esc", () => hold()),
      volume,
      flag,
    );
    d.focus();
    const msg = add("読込中"),
      buttons = abc.map((k, i) => btn(k, () => input(String(i + 1))));
    const group = document.createElement("div");
    group.className = "responses";
    group.append(
      ...buttons,
      btn("わからない", () => input(" ")),
    );
    d.append(group);
    if (!localStorage.getItem("kabosu.audio.hint")) {
      const hint = add("1・2・3 で選択　Space で保留　F で保存　Esc で中断");
      hint.className = "keyguide";
      localStorage.setItem("kabosu.audio.hint", "1");
    }
    let ready = false;
    const save = () =>
      db
        .put(
          "data",
          {
            ...s,
            elapsed: elapsed(s),
            time: t.full ? a.C[1] : m.currentTime * 1000,
          },
          "listen",
        )
        .catch(() => {
          if (epoch === token) hold("保存失敗。再試行してください");
        });
    const paint = () => {
      const ms = m.currentTime * 1000;
      buttons.forEach((b, i) => {
        const k = abc[i];
        b.classList.toggle("current", k === t.choice);
        b.setAttribute("aria-pressed", String(k === t.choice));
        b.classList.toggle(
          "speaking",
          !t.full && ms >= a[k][0] && ms < a[k][1],
        );
        b.disabled = !ready || ms < a.A[0];
      });
      flag.classList.toggle("current", t.flag);
    };
    async function commit() {
      if (busy || token !== epoch) return;
      busy = true;
      clearTimeout(timer);
      paint();
      msg.classList.remove("running");
      t.correct = t.choice === t.answer;
      if (t.original)
        t.firstBlind =
          rec.audio.some(
            (x) => x.uid === t.original && x.choice !== x.answer,
          ) &&
          t.afterReveal === false &&
          !rec.practice.some(
            (x) =>
              x.original === t.original &&
              x.afterReveal === false &&
              x.event === "retry",
          );

      m.pause();
      cancelAnimationFrame(frame);
      t.at = Date.now();
      const next = all.find((x) => x.id === s.ids[s.pos + 1]);
      const following = next
        ? {
            sessionId: s.sessionId,
            ids: s.ids,
            pos: s.pos + 1,
            time: 0,
            started: false,
            originals: s.originals,
            trial: trial(next, s.sessionId, s.originals?.[s.pos + 1]),
          }
        : undefined;
      const retry = async () => {
        d.querySelectorAll("button").forEach((b) => (b.disabled = true));
        try {
          await savePair(
            t.original
              ? { ...rec, practice: [...rec.practice, t] }
              : { ...rec, audio: [...rec.audio, t] },
            following,
          );
        } catch {
          msg.textContent = "保存失敗";
          btn("同じ回答を再保存", retry);
          return;
        }
        if (t.original) rec.practice.push(t);
        else rec.audio.push(t);
        session = following;
        const state = t.choice === null ? 2 : t.choice === q.key ? 0 : 1;
        msg.textContent = ["○ 正解", "× 誤答", "保留"][state];
        msg.style.color = ["#85df9a", "#ff8a88", "#eee"][state];
        timer = window.setTimeout(() => {
          busy = false;
          if (!following) finish(s.sessionId, s.originals);
          else if (document.hidden) hold();
          else play();
        }, delay[state]);
      };
      await retry();
    }
    function boundary() {
      if (!ready || busy || token !== epoch) return;
      if (t.full || m.currentTime * 1000 >= a.C[1] - 0.5) {
        if (waiting === undefined) {
          m.pause();
          waiting =
            performance.now() -
            (t.full ? 0 : Math.max(0, m.currentTime * 1000 - a.C[1]));
          t.full = true;
          s.time = a.C[1];
          msg.classList.remove("running");
          msg.textContent = t.choice ? "変更可" : "回答待ち";
          save();
        }
        if (t.choice) {
          const remaining = 800 - elapsed(s);
          if (remaining <= 0) {
            t.wait = 0;
            void commit();
            return;
          }
          clearTimeout(timer);
          timer = window.setTimeout(boundary, Math.ceil(remaining));
        }
      } else if (m.ended) {
        hold("音声が途中で終了しました");
        return;
      }
      paint();
    }
    input = (k) => {
      if (!ready || busy || token !== epoch) return;
      boundary();
      if (busy || paused) return;
      if (k === " ") {
        t.choice = null;
        t.wait = waiting !== undefined ? Math.round(elapsed(s)) : null;
        void commit();
        return;
      }
      if (k.toLowerCase() === "f") t.flag = !t.flag;
      else if (/^[123]$/.test(k) && m.currentTime * 1000 >= a.A[0]) {
        const choice = abc[Number(k) - 1];
        if (choice === t.choice) return;
        if (t.choice) t.changes = (t.changes ?? 0) + 1;
        t.choice = choice;
        t.initialChoice ??= choice;
        t.finalChoice = choice;
        t.finalPhase = t.full
          ? t.initialPhase
            ? "猶予"
            : "回答待ち"
          : m.currentTime * 1000 >= a.C[0]
            ? "C"
            : m.currentTime * 1000 >= a.B[0]
              ? "B"
              : "A";
        t.initialPhase ??= t.finalPhase;

        t.final = Math.round(m.currentTime * 1000);
        t.initial ??= t.final;
        if (waiting !== undefined) {
          t.wait = Math.round(elapsed(s));
          void commit();
          return;
        }
      }
      paint();
      save();
    };
    paint();
    m.onerror = () => {
      if (epoch === token) hold("音声を取得できません。再試行してください");
    };
    m.onloadedmetadata = async () => {
      if (epoch !== token) return;
      const pos = s.started ? s.time : a.Q[0];
      if (s.started && !t.full && pos <= a.Q[0]) t.replay = true;
      try {
        m.currentTime = pos / 1000;
        if (!t.full) await m.play();
        if (s.started && m.currentTime * 1000 + 60 < pos) t.replay = true;
        if (epoch !== token) {
          m.pause();
          return;
        }
        if (!s.started) {
          s.started = true;
          t.first = !seen.has(q.id);
          seen.add(q.id);
          rec.shown.push({
            id: q.id,
            book: q.book,
            revision: q.revision,
            path: "Part 2",
            at: Date.now(),
          });
        }
        await savePair(rec, s);
        if (token !== epoch) return;
        ready = true;
        msg.textContent = "再生中";
        msg.classList.add("running");
        const ahead = all.find((x) => x.id === s.ids[s.pos + 1]);
        if (ahead) {
          const pre = new Audio();
          pre.preload = "auto";
          pre.src = ahead.audio.src;
        }
        let at = performance.now();
        const loop = () => {
          boundary();
          if (waiting === undefined && !busy && token === epoch) {
            if (performance.now() - at > 300) {
              s.time = m.currentTime * 1000;
              at = performance.now();
              save();
            }
            frame = requestAnimationFrame(loop);
          }
        };
        m.ontimeupdate = boundary;
        m.onended = boundary;
        loop();
      } catch {
        if (epoch === token) hold("再生または提示保存に失敗しました");
      }
    };
  }
  function finish(sessionId: string, originals?: string[]) {
    clear();
    const rows = originals
        ? rec.practice.filter(
            (t): t is Session["trial"] =>
              "sessionId" in t && t.sessionId === sessionId,
          )
        : rec.audio.filter((t) => t.sessionId === sessionId),
      fresh = rows.filter((t) => t.first && !t.replay);
    const score = (a: typeof rows) =>
      a.filter((t) => t.choice === t.answer).length + " / " + a.length;
    add(
      "正解 " +
        score(rows) +
        "　初見・再聴なし " +
        score(fresh) +
        "　再聴した初見 " +
        rows.filter((t) => t.first && t.replay).length +
        "　全編 " +
        rows.filter((t) => t.full).length +
        " / " +
        rows.length,
    );
    btn("ホーム", leave);

    const source = originals
      ? originals.map((uid) => rec.audio.find((t) => t.uid === uid)!)
      : rows;
    const valid = (t: Session["trial"]) =>
      all.find(
        (q) =>
          q.id === t.id &&
          q.book === t.book &&
          q.revision === t.revision &&
          q.audio.version === t.version,
      );
    if (source.some((t) => !t || !valid(t))) {
      add("教材の版が変わりました");
      return;
    }
    const panel = document.createElement("section");
    const result = () => finish(sessionId, originals);
    function explain(group: typeof rows, index = 0) {
      clear();
      back = result;
      const t = group[index],
        q = valid(t)!;
      btn("結果に戻る", result);
      btn("← 前", () => explain(group, index - 1)).disabled = index === 0;
      if (index + 1 < group.length)
        btn("次 →", () => explain(group, index + 1));
      else btn("終了", result);
      const body = document.createElement("section");
      d.append(body);
      const dispose = review(
        q,
        body,
        rec,
        seen,
        async () => {
          await db.put("data", rec, "records");
        },
        t,
      );
      const arrows = (e: KeyboardEvent) => {
        if (e.repeat || e.target instanceof HTMLInputElement) return;
        if (e.key === "ArrowLeft" && index > 0) explain(group, index - 1);
        if (e.key === "ArrowRight" && index + 1 < group.length)
          explain(group, index + 1);
      };
      d.addEventListener("keydown", arrows);
      stop = () => {
        dispose();
        d.removeEventListener("keydown", arrows);
      };
    }
    function choose(group: typeof rows) {
      panel.replaceChildren();
      const again = btn("聞き直す", () =>
        begin(
          group.map((t) => t.id),
          group.map((t) => t.uid),
        ),
      );
      panel.append(
        again,
        btn("解説を見る", () => explain(group)),
      );
      again.focus();
    }
    for (const [name, group] of [
      ["誤答・保留", source.filter((t) => t.choice !== t.answer)],
      ["保存", source.filter((t) => bookmark(rec, valid(t)!))],
      ["全問", source],
    ] as const) {
      btn(name, () => choose(group)).disabled = !group.length;
    }
    d.append(panel);
    if (originals) choose(source);
  }
  if (session) hold("中断した音声演習");
  else setup();
}
