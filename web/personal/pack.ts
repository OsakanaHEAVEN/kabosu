import { z } from "zod";
import { check, keys, indexBooks, type Book, type Key } from "../core.ts";

const text = z.string().trim().min(1),
  id = z.string().regex(/^[\w.-]+$/),
  pos = z.int().positive();
const file = z.string().regex(/^[a-zA-Z0-9_-]+\.(mp3|webp|png|jpg)$/);
const media = z.strictObject({
  file,
  bytes: pos,
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  duration: pos.optional(),
});
const line = z.strictObject({
  speaker: text,
  en: text,
  ja: text,
  start: z.int().nonnegative(),
  end: pos,
});
const item = z.strictObject({
  id,
  revision: pos,
  compatibleFrom: pos.optional(),
  skillId: id,
  familyId: id,
  source: z.strictObject({
    title: text,
    edition: text,
    page: pos,
    number: pos,
  }),
  status: z.literal("approved"),
  stem: z.string(),
  gapId: id.optional(),
  choices: z.partialRecord(z.enum(keys), text),
  key: z.enum(keys),
  translation: text,
  basis: z.enum(["構造", "意味・語法"]).optional(),
  heldReason: text.optional(),
  transferId: id.optional(),
  cues: z
    .strictObject({
      focus: text,
      evidence: text,
      distractors: z.partialRecord(z.enum(keys), text).optional(),
    })
    .optional(),
  feedback: z.strictObject({
    summary: text,
    steps: z
      .array(z.strictObject({ focus: text, why: text }))
      .min(2)
      .max(4),
    wrong: z.partialRecord(z.enum(keys), text),
    transfer: text,
  }),
});
const group = z.strictObject({
  id,
  part: z.int().min(1).max(7),
  items: z.array(item).min(1),
  documents: z.array(z.strictObject({ id, text, translation: text })),
  images: z.array(file),
  audio: file.optional(),
  lines: z.array(line),
});
const schema = z.strictObject({
  schemaVersion: z.literal(3),
  id,
  version: pos,
  approval: z.strictObject({
    version: pos,
    sourcesChecked: z.literal(true),
    independent: z.literal(true),
    mediaChecked: z.literal(true),
  }),
  aliases: z
    .array(
      z.strictObject({
        book: id,
        id,
        target: id,
        variants: z
          .partialRecord(z.enum(["A", "B", "C"]), z.array(text))
          .optional(),
      }),
    )
    .optional(),
  media: z.array(media),
  groups: z.array(group).min(1),
});
export type Pack = z.infer<typeof schema>;
export type Group = Pack["groups"][number];
export type Entry = Group["items"][number];
export function parsePack(raw: unknown) {
  const p = schema.parse(raw);
  check(p.approval.version === p.version, "承認版が一致しません");
  const files = new Map(p.media.map((m) => [m.file, m]));
  const used = new Set<string>(),
    gids = new Set<string>(),
    ids = new Set<string>(),
    sources = new Set<string>();
  check(files.size === p.media.length, "メディアID重複");
  const reading: Book = {
    id: p.id,
    version: p.version,
    status: "approved",
    groups: [],
    feedback: [],
  };
  for (const m of p.media) {
    check(
      m.file.endsWith(".mp3") === (m.duration !== undefined),
      m.file + " 音声の実尺またはファイル種別が不正です",
    );
  }
  for (const g of p.groups) {
    const { part, items, images, lines, documents } = g,
      n = items.length;
    check(!gids.has(g.id), g.id + " グループ重複");
    gids.add(g.id);
    check(
      part === 7 ? n >= 2 && n <= 5 : n === [0, 1, 1, 3, 3, 1, 4][part],
      g.id + " 設問数",
    );
    check(
      part === 7
        ? documents.length >= 1 && documents.length <= 3
        : documents.length === Number(part === 6),
      g.id + " 文書数",
    );
    check(
      part === 1 ? images.length === 1 : part !== 2 || !images.length,
      g.id + " 写真数",
    );
    for (const name of images) {
      check(files.has(name) && !name.endsWith(".mp3"), g.id + " 画像参照");
      used.add(name);
    }
    if (part <= 4) {
      const src = g.audio,
        duration = src && files.get(src)?.duration;
      check(
        src?.endsWith(".mp3") && src && duration && lines.length,
        g.id + " 音源参照",
      );
      used.add(src);
      let last = 0;
      for (const l of lines) {
        check(
          l.start >= last && l.end > l.start && l.end <= duration,
          g.id + " 発話範囲",
        );
        last = l.end;
      }
      if (part <= 2) {
        const labels = part === 1 ? "ABCD" : "QABC";
        check(
          lines.length === 4 &&
            lines.every(
              (l, i) =>
                l.speaker === labels[i] &&
                l.en ===
                  (l.speaker === "Q"
                    ? items[0].stem
                    : items[0].choices[l.speaker as Key]),
            ),
          g.id + " 発話と選択肢が不一致",
        );
      } else {
        const prompts = lines.slice(-n);
        check(
          lines.length > n &&
            !lines.slice(0, -n).some((l) => /^Q\d+$/.test(l.speaker)) &&
            items.every(
              (q, i) =>
                prompts[i].speaker === "Q" + q.source.number &&
                prompts[i].en === q.stem,
            ),
          g.id + " 設問音声の番号または原稿が一致しません",
        );
      }
    } else check(!g.audio && !lines.length, g.id + " 不要な音源");
    for (const q of items) {
      const src = JSON.stringify(q.source);
      check(
        !ids.has(q.id) && !sources.has(src),
        q.id + " 問題IDまたは出典の重複",
      );
      ids.add(q.id);
      sources.add(src);
      const options = part === 2 ? keys.slice(0, 3) : keys;
      check(
        options.includes(q.key) &&
          Object.keys(q.choices).length === options.length &&
          new Set(
            Object.values(q.choices).map((c) =>
              c.toLowerCase().replace(/\s+/g, ""),
            ),
          ).size === options.length &&
          keys.every(
            (k) =>
              !!q.choices[k] === options.includes(k) &&
              !!q.feedback.wrong[k] === (options.includes(k) && k !== q.key),
          ),
        q.id + " 選択肢と誤答根拠",
      );
      check(part === 1 || part === 6 || q.stem.trim(), q.id + " 設問文");
      check(
        !q.compatibleFrom || q.compatibleFrom <= q.revision,
        q.id + " 互換改訂番号",
      );
      if (q.cues) {
        const c = q.cues;
        check(
          part === 2 &&
            q.stem.includes(c.focus) &&
            q.choices[q.key]?.includes(c.evidence) &&
            Object.entries(c.distractors ?? {}).every(
              ([letter, word]) =>
                letter !== q.key && q.choices[letter as Key]?.includes(word),
            ),
          q.id + " 着色位置の不一致",
        );
      }
      check(part !== 5 || q.basis, q.id + " 判断方法");
      if (part >= 5)
        reading.feedback.push({
          id: q.id,
          ...q.feedback,
          steps: q.feedback.steps.map((s) => ({ focus: [q.key], why: s.why })),
        });
    }
    if (part >= 5)
      reading.groups.push({
        id: g.id,
        part: part as 5 | 6 | 7,
        documents,
        items: items.map((q) => ({
          ...q,
          choices: q.choices as Record<Key, string>,
          level: "standard",
        })),
      });
  }
  const mapped = new Set<string>(),
    targets = new Set<string>();
  for (const pair of p.aliases ?? []) {
    check(
      !ids.has(pair.id) &&
        !mapped.has(pair.id) &&
        !targets.has(pair.target) &&
        pair.book !== p.id + ".p2" &&
        p.groups.some((g) => g.part === 2 && g.items[0].id === pair.target),
      pair.id + " 旧音声IDの対応が不正です",
    );
    mapped.add(pair.id);
    targets.add(pair.target);
  }
  indexBooks([reading]);
  check(used.size === files.size, "未使用のメディア");
  return p;
}

export function verifyUpdate(old: Pack, next: Pack, busy: boolean) {
  check(
    old.id === next.id && next.version >= old.version,
    "教材IDまたは版の不一致",
  );
  if (next.version === old.version) {
    check(
      JSON.stringify(old) === JSON.stringify(next),
      "同じ教材版の内容が変更されています",
    );
    return;
  }
  check(!busy, "中断中の演習を終了してから教材を更新してください");
  const byId = new Map(next.groups.map((g) => [g.id, g]));
  for (const g of old.groups) {
    const to = byId.get(g.id);
    check(to && to.part === g.part, g.id + " グループが変わっています");
    for (const q of g.items) {
      const target = to.items.find((x) => x.id === q.id);
      if (target?.compatibleFrom && target.compatibleFrom <= q.revision) {
        const exam = (p: Pack, g: Group, q: Entry) =>
          JSON.stringify([
            q.stem,
            keys.map((k) => q.choices[k]),
            q.key,
            q.gapId,
            g.documents.map((d) => d.text),
            g.lines.map((l) => [l.speaker, l.en, l.start, l.end]),
            [g.audio, ...g.images].map(
              (file) => p.media.find((m) => m.file === file)?.sha256,
            ),
          ]);
        check(
          target.compatibleFrom >= (q.compatibleFrom ?? q.revision) &&
            exam(old, g, q) === exam(next, to, target),
          q.id + " 設問変更時に既存の回答を転用できません",
        );
      }
      const body = (p: Pack, g: Group, q: Entry) =>
        JSON.stringify([
          { ...g, items: [q] },
          p.media.filter(
            (m) => m.file === g.audio || g.images.includes(m.file),
          ),
        ]);
      check(
        target &&
          q.skillId === target.skillId &&
          q.familyId === target.familyId &&
          JSON.stringify(target.source) === JSON.stringify(q.source) &&
          (target.revision > q.revision ||
            (target.revision === q.revision &&
              body(old, g, q) === body(next, to, target))),
        q.id + " ID・系列・改訂の不一致",
      );
    }
  }
}
