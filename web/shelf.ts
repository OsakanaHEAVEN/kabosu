import { motionOff } from "./motion";
import { correct, type Attempt, type Question } from "./core";

const pos = [
  "動詞を修飾する副詞",
  "形容詞を修飾する副詞",
  "副詞を修飾する副詞",
  "名詞を修飾する形容詞",
  "名詞句の中心",
  "主語を説明する補語",
  "目的語を説明する補語",
  "分詞と名詞の関係",
  "前置詞の後の名詞",
  "複合名詞",
  "修飾語の組み合わせ",
];
const types: Record<string, string> = {
  VER: "動詞",
  REF: "代名詞",
  CON: "接続詞",
  PRE: "前置詞・限定詞",
  LEX: "語彙",
};
const labels: Record<string, string> = {
  "REF-02": "指示対象と数の一致",
  "LEX-03": "形容詞と名詞の相性",
  "REF-01": "人称代名詞の格",
  "VER-01": "主語の中心と動詞の一致",
  "PRE-06": "前置詞toと不定詞",
  "PRE-05": "限定詞と部分集合",
  "VER-03": "能動と受動・目的語の有無",
  "LEX-04": "副詞の意味と程度",
  "LEX-02": "名詞と文脈の整合",
  "CON-02": "因果と譲歩",
  "VER-04": "述語と準動詞の区別",
  "VER-05": "動名詞と不定詞の選択",
  "REF-03": "不定代名詞と範囲",
  "LEX-01": "動詞と目的語の自然な組合せ",
  "PRE-04": "数量と可算性",
  "CON-05": "相関接続詞と並列",
  "CON-01": "後続が句か節か",
  "PRE-03": "動詞・形容詞と前置詞",
  "VER-08": "使役・知覚・目的語と補語",
  "LEX-07": "近義語の目的語・使用場面の差",
  "VER-02": "時間表現と時制",
  "P6G-01": "文書内の時制基準",
  "P6S-01": "指示語を回収する一文",
  "P6C-01": "指示語の参照先",
  "P6V-01": "文書の目的から動詞を選ぶ",
  "P6V-06": "定型句と語調",
  "P6C-06": "筆者と読み手の関係",
  "P6S-02": "理由と結果をつなぐ一文",
  "P6G-06": "前置詞と語法",
  "P6C-04": "時系列と手順",
  "P6G-04": "能動と受動",
  "P6S-05": "具体例を導入する一文",
};
export function skillName(id: string) {
  return /^POS-\d+$/.test(id)
    ? pos[Number(id.slice(4)) - 1] || id
    : (labels[id] ?? id);
}
export function volume(q: Question) {
  if (q.group.part !== 5) return q.group.part === 6 ? "長文穴埋め" : "読解";
  if (/^POS-\d+$/.test(q.skillId)) {
    const n = Number(q.skillId.slice(4));
    if ([1, 2, 3, 11].includes(n)) return "副詞";
    if ([5, 9, 10].includes(n)) return "名詞";
    if ([4, 8].includes(n)) return "形容詞・分詞";
    if ([6, 7].includes(n)) return "補語";
  }
  return types[q.skillId.split("-")[0]] ?? "文法・語彙";
}
export function status(x?: Attempt) {
  return !x ? "empty" : !x.choice ? "held" : correct(x) ? "won" : "missed";
}
// Coordinates are normalized to the cover. The same horizontal slots carry
// both the artwork and the answer states, even after filtering the shelf.
function motif(part: number, chapter: string, u: number, v: number) {
  const x = 2 * u - 1,
    y = 2 * v - 1;
  const { sin, cos, hypot, abs, atan2 } = Math;
  // A repeating ramp leaves a dark cut between the lit slot faces.
  function ribbon(phase: number) {
    const f = phase - Math.floor(phase);
    return f < 0.24 ? 0 : f;
  }
  const r = hypot(x, y);
  if (part <= 4) {
    const carrier = [
      0,
      0.25 * sin(7 * u),
      0.34 * cos(5 * u) * y,
      0.24 * sin(8 * u + 2 * v),
      0.35 * sin(5 * u) * cos(3 * v),
    ];
    return ribbon(4 * (v + carrier[part]) + u);
  }
  if (part === 6) return ribbon(3.1 * r + (3 * atan2(y, x)) / (2 * Math.PI));
  if (part === 7)
    return ribbon(2.7 * (hypot(x - 0.68, y) + hypot(x + 0.68, y)));
  switch (chapter) {
    case "副詞":
      return ribbon(3.36 * u + 2.3 * v);
    case "形容詞・分詞":
      return ribbon(2.2 * u + 2.7 * v + 1.22 * cos(5 * u));
    case "名詞":
      return ribbon(3.3 * hypot(x + 0.82, y - 0.72));
    case "補語":
      return ribbon(2.8 * v - 2.65 * abs(x + 0.18));
    case "動詞":
      return ribbon(2.6 * u + 1.2 * v + 1.65 * sin(4.8 * v));
    case "代名詞":
      return ribbon(3.6 * x * y + 0.42);
    case "接続詞":
      return ribbon(
        3.25 * (hypot(x + 0.43, y + 0.17) - hypot(x - 0.43, y - 0.17)),
      );
    case "前置詞・限定詞":
      return ribbon(2.7 * v + 2.7 * (x - 0.14) ** 2);
    case "語彙":
      return ribbon(2.65 * r + 0.57 * sin(4 * x + 2 * y));
    default:
      return ribbon(2.1 * u - 3.5 * v);
  }
}
const previous = new Map<string, ReturnType<typeof status>>();
export function drawShelf(
  target: HTMLElement,
  groups: Question[][],
  latest: Map<string, Attempt>,
  pool: Question[],
) {
  const reduced = motionOff();
  if (!reduced) {
    const colors = {
      empty: "#424242",
      won: "var(--green)",
      missed: "var(--yellow)",
      held: "#b0b0b0",
    };
    target.querySelectorAll<HTMLElement>(".matrix i").forEach((cell, i) => {
      const prior = previous.get(pool[i].id);
      if (!prior || cell.classList.contains(prior)) return;
      cell.style.setProperty("--prior", colors[prior]);
      cell.style.animationDelay =
        (240 * i) / Math.max(1, pool.length - 1) + "ms";
      cell.classList.add("changed");
    });
  }
  target.querySelectorAll("canvas").forEach((canvas, i) => {
    const arr = groups[i];
    const states = arr.map((q) => status(latest.get(q.id)));
    const old = arr.map((q, j) => previous.get(q.id) ?? states[j]);
    arr.forEach((q, j) => previous.set(q.id, states[j]));
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const d = devicePixelRatio || 1;
    // Fixed design space keeps the slot arrangement stable on resize.
    const w = 280,
      h = 184,
      dx = w / 28,
      dy = (dx * 1.32) / 4.7,
      cw = dx * 0.88,
      ch = cw / 4.7;
    canvas.width = w * d;
    canvas.height = h * d;
    ctx.scale(d, d);
    const points = [];
    const part = arr[0].group.part,
      chapter = volume(arr[0]);
    for (let x = 0; x < 28; x++)
      for (let y = 0; y < h / dy; y++) {
        const u = (x + 0.5) / 28,
          v = ((y + 0.5) * dy) / h,
          z = motif(part, chapter, u, v);
        if (z < 0.22) continue;
        const rank = 1 - v + u * 0.12;
        points.push({ x: x * dx, y: y * dy, l: 26 * (0.48 + 0.88 * z), rank });
      }
    points.sort((a, b) => a.rank - b.rank);
    type State = ReturnType<typeof status>;
    function tint(s: State, l: number) {
      if (s === "won") return `hsl(150 33% ${l + 30}%)`;
      if (s === "missed") return `hsl(46 67% ${l + 17}%)`;
      return s === "held" ? "#888" : `hsl(0 0% ${l}%)`;
    }
    const cells = points.map(({ x, y, l }, j) => {
      const k = Math.floor((j * arr.length) / points.length);
      const color = tint(states[k], l),
        prior = tint(old[k], l);
      return {
        x,
        y,
        color,
        prior,
        delay: ((x / w) * 0.65 + (y / h) * 0.35) * 260,
      };
    });
    // On return, expose only the delta. Reopening a book never replays old work.
    const start = performance.now();
    const changing = !reduced && cells.some((c) => c.prior !== c.color);
    let px = 0,
      py = 0,
      strength = 0,
      inside = false,
      frame = 0;
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(paint);
    };
    function paint(now: number) {
      frame = 0;
      if (!canvas.isConnected || !ctx) return;
      const off = motionOff();
      const elapsed = now - start;
      const playing = !off && changing && elapsed < 680;
      const goal = inside && !off ? 1 : 0;
      strength += (goal - strength) * 0.28;
      if (Math.abs(goal - strength) < 0.01) strength = goal;
      ctx.clearRect(0, 0, w, h);
      for (const { x, y, prior, color, delay } of cells) {
        const f = strength
          ? strength *
            Math.max(0, 1 - ((x + cw / 2 - px) ** 2 + (y - py) ** 2) / 2400) **
              2
          : 0;
        const t =
          playing && color !== prior
            ? Math.min(1, Math.max(0, (elapsed - delay) / 410))
            : 1;
        ctx.beginPath();
        ctx.roundRect(
          x - f * 0.35,
          y - f * 2.5,
          cw + f * 0.7,
          ch + f * 0.42,
          ch * 0.17,
        );
        ctx.fillStyle = t === 1 ? color : prior;
        ctx.fill();
        if (t > 0 && t < 1) {
          ctx.globalAlpha = t * t * (3 - 2 * t);
          ctx.fillStyle = color;
          ctx.fill();
          ctx.globalAlpha = 1;
        }
        const glint = 0.24 * f + 0.23 * Math.sin(t * Math.PI);
        if (glint > 0.001) {
          ctx.globalAlpha = glint;
          ctx.fillStyle = "#fff";
          ctx.fill();
          ctx.globalAlpha = 1;
        }
      }
      if (playing || strength !== goal) schedule();
    }
    paint(start);
    canvas.onpointermove = (e) => {
      if (e.pointerType === "touch" || motionOff()) return;
      px = (e.offsetX * w) / canvas.clientWidth;
      py = (e.offsetY * h) / canvas.clientHeight;
      inside = true;
      schedule();
    };
    canvas.onpointercancel = canvas.onpointerleave = () => {
      inside = false;
      schedule();
    };
  });
}
