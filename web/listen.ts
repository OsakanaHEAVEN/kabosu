import type { IDBPDatabase } from "idb";
import { player, type Records, type spoken } from "./study";
type Voice = ReturnType<typeof spoken>[number];
type Session = {
  sessionId: string;
  ids: string[];
  pos: number;
  trial: Records["audio"][number];
  time: number;
  started: boolean;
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
    waiting = 0,
    stop = () => {};
  function clear() {
    if (sample) {
      void sample.close();
      sample = undefined;
    }
    epoch++;
    stop();
    audio?.pause();
    audio = undefined;
    cancelAnimationFrame(frame);
    clearTimeout(timer);
    d.replaceChildren();
    d.focus();
    waiting = 0;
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
  function trial(q: Voice, sessionId: string): Session["trial"] {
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
      flag: false,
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
    let review = false,
      pool: Voice[] = [];
    const desc = add("");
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
    btn("要復習 / 初見優先", () => {
      review = !review;
      update();
    });
    const start = btn("音声を開始", () => {
      const randomized = pool
        .map((q) => ({ q, sort: Math.random() }))
        .sort(
          (x, y) =>
            Number(seen.has(x.q.id)) - Number(seen.has(y.q.id)) ||
            x.sort - y.sort,
        )
        .map((x) => x.q);
      const ids = randomized.slice(0, n.valueAsNumber).map((x) => x.id);
      const sessionId = crypto.randomUUID();
      localStorage.setItem("kabosu.audio.count", n.value);
      session = {
        sessionId,
        ids,
        pos: 0,
        time: 0,
        started: false,
        trial: trial(randomized[0], sessionId),
      };
      play();
    });
    function update() {
      pool = all
        .filter((q) => {
          const a = [...rec.audio].reverse().find((a) => a.id === q.id);
          return !review || (a && (a.flag || a.choice !== a.answer));
        })
        .sort((a, b) => Number(seen.has(a.id)) - Number(seen.has(b.id)));
      const list = pool.slice(0, n.valueAsNumber),
        fresh = list.filter((q) => !seen.has(q.id)).length;
      desc.textContent =
        (review ? "要復習" : "初見優先") +
        "　" +
        (pool.length
          ? "初見 " +
            fresh +
            "　既出 " +
            (list.length - fresh) +
            "　最大 " +
            pool.length +
            " 問"
          : "誤答・保留・印の問題がありません");
      start.disabled = !list.length || !n.validity.valid;
    }
    n.oninput = update;
    update();
    btn("戻る", leave);
  }
  function hold(message = "一時停止") {
    if (!session || busy || paused) return;
    const s = session;
    if (audio && s.started) s.time = audio.currentTime * 1000;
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
      else stop();
    }
  }
  document.addEventListener("visibilitychange", hide);
  window.addEventListener("pagehide", hide);
  d.oncancel = (e) => {
    e.preventDefault();
    if (!session || paused) leave();
    else hold();
  };
  d.onkeydown = (e) => {
    e.stopPropagation();
    if (!session) return;
    if (e.repeat) {
      e.preventDefault();
      return;
    }
    if (paused && e.key === "Enter") {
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
    if (!q || q.audio.version !== t.version) {
      add("教材の版が変わりました");
      btn("中断を解除", async () => {
        await db.delete("data", "listen");
        session = undefined;
        setup();
      });
      return;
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
    d.append(volume);
    d.focus();
    const msg = add("読込中"),
      buttons = abc.map((k, i) => btn(k, () => input(String(i + 1))));
    const flag = btn("印 F", () => input("f"));
    btn("保留 Space", () => input(" "));
    btn("停止 Esc", () => hold());
    let ready = false;
    const save = () =>
      db.put("data", s, "listen").catch(() => {
        if (epoch === token) hold("保存失敗。再試行してください");
      });
    const paint = () => {
      const ms = m.currentTime * 1000;
      buttons.forEach((b, i) => {
        const k = abc[i];
        b.classList.toggle("current", k === t.choice);
        b.classList.toggle("speaking", ms >= a[k][0] && ms < a[k][1]);
        b.disabled = !ready || ms < a.A[0];
      });
      flag.classList.toggle("current", t.flag);
    };
    async function commit() {
      if (busy || token !== epoch) return;
      busy = true;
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
            trial: trial(next, s.sessionId),
          }
        : undefined;
      const retry = async () => {
        d.querySelectorAll("button").forEach((b) => (b.disabled = true));
        try {
          await savePair({ ...rec, audio: [...rec.audio, t] }, following);
        } catch {
          msg.textContent = "保存失敗";
          btn("同じ回答を再保存", retry);
          return;
        }
        rec.audio.push(t);
        session = following;
        const state = t.choice === null ? 2 : t.choice === q.key ? 0 : 1;
        msg.textContent = ["○ 正解", "× 誤答", "保留"][state] + "　" + q.key;
        msg.style.color = ["#85df9a", "#ff8a88", "#eee"][state];
        timer = window.setTimeout(() => {
          busy = false;
          if (!following) finish(s.ids);
          else if (document.hidden) hold();
          else play();
        }, delay[state]);
      };
      await retry();
    }
    function boundary() {
      if (!ready || busy || token !== epoch) return;
      if (m.currentTime * 1000 >= a.C[1] - 0.5) {
        m.pause();
        t.full = true;
        if (t.choice) {
          t.wait = 0;
          void commit();
          return;
        }
        if (!waiting) {
          waiting = performance.now();
          s.time = a.C[1];
          msg.textContent = "回答待ち";
          save();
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
        t.wait = waiting ? Math.round(performance.now() - waiting) : null;
        void commit();
        return;
      }
      if (k.toLowerCase() === "f") t.flag = !t.flag;
      else if (/^[123]$/.test(k) && m.currentTime * 1000 >= a.A[0]) {
        t.choice = abc[Number(k) - 1];
        t.final = Math.round(m.currentTime * 1000);
        t.initial ??= t.final;
        if (waiting) {
          t.wait = Math.round(performance.now() - waiting);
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
        s.started = true;
        if (!seen.has(q.id)) {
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
        const ahead = all.find((x) => x.id === s.ids[s.pos + 1]);
        if (ahead) {
          const pre = new Audio();
          pre.preload = "auto";
          pre.src = ahead.audio.src;
        }
        let at = performance.now();
        const loop = () => {
          boundary();
          if (!waiting && !busy && token === epoch) {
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
  function finish(ids: string[]) {
    clear();
    const rows = rec.audio.slice(-ids.length),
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
    const panel = document.createElement("section");
    for (const t of [...rows].sort(
      (a, b) =>
        Number(!a.flag && a.choice === a.answer) -
        Number(!b.flag && b.choice === b.answer),
    )) {
      const q = all.find((x) => x.id === t.id)!;
      btn(
        String(ids.indexOf(t.id) + 1) +
          (t.flag ? " ◆" : "") +
          (t.choice === t.answer ? " ○" : t.choice ? " ×" : " △"),
        () => {
          stop();
          panel.replaceChildren();
          const segments: string[] = [];
          stop = player(q, panel, (s) => segments.push(s));
          const retry = document.createElement("div");
          panel.append(retry);
          let opened = false;
          for (const choice of abc) {
            const b = document.createElement("button");
            b.textContent = choice;
            b.onclick = async () => {
              rec.practice.push({
                original: t.uid,
                uid: crypto.randomUUID(),
                segments: [...segments],
                id: q.id,
                choice,
                at: Date.now(),
                afterReveal: opened,
              });
              retry.textContent = choice === q.key ? "○" : "×";
              try {
                await db.put("data", rec, "records");
              } catch {
                retry.textContent = "再試答の保存失敗";
              }
            };
            retry.append(b);
          }
          const reveal = document.createElement("button");
          reveal.textContent = "解答と解説";
          reveal.onclick = () => {
            opened = true;
            const pair = panel.querySelector<HTMLElement>(".pair");
            if (pair) {
              pair.hidden = false;
              pair.textContent = "質問＋正答";
            }
            reveal.replaceWith(
              document.createTextNode(
                [
                  q.stem,
                  ...Object.values(q.choices),
                  ...Object.values(q.translation),
                  t.choice ?? "保留",
                  "→",
                  q.key,
                  q.feedback.summary,
                ].join("　"),
              ),
            );
          };
          panel.append(reveal);
        },
      );
    }
    d.append(panel);
  }
  if (session) hold("中断した音声演習");
  else setup();
}
