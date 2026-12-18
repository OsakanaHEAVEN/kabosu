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
export function skillName(id: string) {
  return /^POS-\d+$/.test(id) ? pos[Number(id.slice(4)) - 1] || id : id;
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
  const ax = Math.abs(x),
    ay = Math.abs(y);
  const wave = (t: number) => 0.5 + 0.5 * Math.cos(2 * Math.PI * t);
  const radius = Math.hypot;
  const cell = (n: number) => n - Math.floor(n) - 0.5;

  // Listening: pulses, call and response, mixed voices, continuous speech.
  if (part <= 4) {
    const amplitude = [
      0,
      0.14 + 0.82 * wave(3 * u) ** 3,
      0.1 + 0.84 * wave(2 * u + 0.5) ** 2,
      0.16 + 0.78 * wave(4 * u + 0.5) * wave(u + 0.5),
      0.22 + 0.44 * wave(7 * u) + 0.3 * wave(2 * u),
    ][part];
    const distance = part === 2 ? Math.abs(y + (x < 0 ? 0.37 : -0.37)) : ay;
    return distance < amplitude ? 1 - (0.55 * distance) / amplitude : 0;
  }
  if (part === 7) {
    // Two facing pages with a central gutter.
    if (ax < 0.06 || ax > 0.94) return 0;
    const line = v + 0.17 * Math.sqrt(ax);
    return line > 0.2 && line < 1.01 ? wave(6 * line) : 0;
  }
  if (part === 6) {
    // Offset sheets; the uppermost page cuts into the previous one.
    for (let page = 2; page >= 0; page--) {
      const a = u - 0.06 - 0.16 * page,
        b = v - 0.06 - 0.14 * page;
      if (a < 0 || a > 0.56 || b < 0 || b > 0.59) continue;
      if (a < 0.04 || b < 0.055 || a > 0.52 || b > 0.535)
        return 0.58 + 0.2 * page;
      return a > 0.1 &&
        a < 0.46 &&
        b > 0.14 &&
        b < 0.46 &&
        (b < 0.37 || a < 0.33)
        ? wave((b - 0.18) * 8)
        : 0;
    }
    return 0;
  }
  switch (chapter) {
    case "副詞":
      return wave(2.6 * u + 1.15 * ay); // chevrons
    case "形容詞・分詞":
      return wave(2.2 * (ax + ay));
    case "名詞":
      return (Math.floor(u * 4) + Math.floor(v * 4)) % 2
        ? 0.1
        : 1 - 0.65 * ((v * 4) % 1);
    case "補語":
      // A tongue and its matching recess complete one square.
      if (ax > 0.88 || ay > 0.86) return 0;
      if (x < -0.12 || (x < 0.27 && ay < 0.21)) return 0.48 + 0.35 * v;
      return x > 0.42 || (x > 0.03 && ay > 0.36) ? 1 - 0.32 * v : 0;
    case "動詞":
      return wave((8 * Math.atan2(y - 0.85, x + 0.55)) / Math.PI);
    case "代名詞": {
      // One round stand-in occupies a square's place.
      const a = cell(u * 3),
        b = cell(v * 3);
      if (ax < 1 / 3 && ay < 1 / 3) return radius(a, b) < 0.44 ? 1 : 0;
      const edge = Math.max(Math.abs(a), Math.abs(b));
      return edge < 0.37 && edge > 0.19 ? 0.65 - b * 0.5 : 0;
    }
    case "接続詞": {
      const r = Math.min(
        ...[-0.32, 0.32].map((c) => Math.abs(radius(x - c, y * 0.76) - 0.49)),
      );
      return 1 - r * 6.5;
    }
    case "前置詞・限定詞":
      return wave(2.4 * v + Math.floor(u * 7) / 3);
    case "語彙":
      return wave(2.5 * Math.max(ax, ay));
    default:
      return wave(2 * u) * wave(2 * v);
  }
}

const previous = new Map<string, string>();
export function drawShelf(
  target: HTMLElement,
  groups: Question[][],
  latest: Map<string, Attempt>,
) {
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  target.querySelectorAll("canvas").forEach((canvas, i) => {
    const arr = groups[i];
    const states = arr.map((q) => status(latest.get(q.id)));
    const fresh = arr.map(
      (q, j) => previous.has(q.id) && previous.get(q.id) !== states[j],
    );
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
    const moving: { x: number; y: number; color: string }[] = [];
    points.forEach(({ x, y, l }, j) => {
      const k = Math.floor((j * arr.length) / points.length),
        s = states[k];
      const bg = "hsl(0 0% " + l + "%)";
      const color =
        s === "won"
          ? "hsl(150 33% " + (l + 30) + "%)"
          : s === "missed"
            ? "hsl(46 67% " + (l + 17) + "%)"
            : s === "held"
              ? "#888"
              : bg;
      const animate = !reduced && fresh[k] && (s === "won" || s === "missed");
      ctx.beginPath();
      ctx.roundRect(x, y, cw, ch, ch * 0.17);
      ctx.fillStyle = animate ? bg : color;
      ctx.fill();
      if (animate) moving.push({ x, y, color });
    });
    if (!moving.length) return;
    const start = performance.now();
    function paint(now: number) {
      if (!canvas.isConnected || !ctx) return;
      const t = Math.min(1, Math.max(0, (now - start) / 360));
      for (const { x, y, color } of moving) {
        ctx.save();
        ctx.beginPath();
        ctx.roundRect(x, y, cw, ch, ch * 0.17);
        ctx.clip();
        ctx.fillStyle = color;
        ctx.fillRect(x, y - (1 - t) ** 3 * ch, cw, ch);
        ctx.restore();
      }
      if (t < 1) requestAnimationFrame(paint);
    }
    requestAnimationFrame(paint);
  });
}
