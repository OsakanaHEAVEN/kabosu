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
    for (let x = 0; x < 28; x++)
      for (let y = 0; y < h / dy; y++) {
        const u = (x + 0.5) / 28,
          v = ((y + 0.5) * dy) / h,
          t = u * 0.82 + v * 0.56;
        const f = [
          t,
          t + 0.24 * Math.cos(u * 6),
          t + 0.35 * Math.sin(v * 5),
          t - 0.68 * Math.abs(u - 0.5),
          t - 0.5 * u * u,
          t + 0.15 * Math.sin(u * 9),
        ][i % 6];
        const z = (f * 4.1 + i * 0.39 + 4) % 1;
        if (z < 0.24) continue;
        const rank = [
          1 - v * 0.74 - u * 0.26,
          0.5 + 0.5 * Math.sin(4 * u + 2 * v),
          Math.abs(v - u),
          Math.abs(0.5 - u) * 2,
          1 - v,
          1 - u,
        ][i % 6];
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
