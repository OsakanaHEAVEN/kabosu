import { afterEach, expect, test, vi } from "vitest";
import { resolveObjectURL } from "node:buffer";
import { createHash } from "node:crypto";
import type { IDBPDatabase } from "idb";
import { openStudy } from "./personal/app";
import { load, restore, url } from "./personal/load";
import {
  parsePack,
  verifyUpdate,
  type Entry,
  type Group,
  type Pack,
} from "./personal/pack";
import { empty, plan, related, type Answer, type Log } from "./personal/plan";
import { Player } from "./personal/player";

function question(id: string, number: number): Entry {
  return {
    id,
    revision: 1,
    skillId: "example-skill",
    familyId: id,
    source: {
      title: "Invented source",
      edition: "Test edition",
      page: 1,
      number,
    },
    status: "approved",
    stem: `What color is model ${id}?`,
    choices: { A: "Green", B: "Orange", C: "Violet", D: "Blue" },
    key: "A",
    translation: "模型の色は何ですか。",
    feedback: {
      summary: "The model is green.",
      steps: [
        { focus: "color", why: "Identify the property." },
        { focus: "model", why: "Find the model." },
      ],
      wrong: {
        B: "The label is orange.",
        C: "The box is violet.",
        D: "The table is blue.",
      },
      transfer: "Match the color to the correct object.",
    },
  };
}

function group(
  part: number,
  id = `example-p${part}`,
  size = [0, 1, 1, 3, 3, 1, 4, 2][part],
): Group {
  const items = Array.from({ length: size }, (_, i) =>
    question(`${id}-${i + 1}`, part * 10 + i),
  );
  const [first] = items;
  if (part === 2) {
    delete first.choices.D;
    delete first.feedback.wrong.D;
  }
  if (part === 5) {
    first.stem = `Model ${id} is {{gap}}.`;
    first.basis = "構造";
  }
  if (part === 6) {
    for (const [i, item] of items.entries()) {
      item.gapId = `blank${i + 1}`;
      item.stem = "";
    }
  }
  const document =
    part === 6
      ? `Model ${id}: {{blank1}}, {{blank2}}, {{blank3}}, {{blank4}}.`
      : `Model ${id} is green.`;
  const speakers =
    part === 1
      ? ["A", "B", "C", "D"]
      : part === 2
        ? ["Q", "A", "B", "C"]
        : ["Narrator", ...items.map((q) => "Q" + q.source.number)];
  return {
    id,
    part,
    items,
    documents:
      part >= 6
        ? [
            {
              id: "description",
              text: document,
              translation: "架空の模型の説明。",
            },
          ]
        : [],
    images: part === 1 || part === 4 ? [`${id}.png`] : [],
    audio: part <= 4 ? `${id}.mp3` : undefined,
    lines:
      part <= 4
        ? speakers.map((speaker, i) => ({
            speaker,
            en: /^Q\d+$/.test(speaker)
              ? items[i - 1].stem
              : speaker === "Q"
                ? first.stem
                : (first.choices[speaker as keyof Entry["choices"]] ??
                  "The model is green."),
            ja: "架空の音声です。",
            start: 100 * i,
            end: 100 * (i + 1),
          }))
        : [],
  };
}

function manifest(...groups: Group[]): Pack {
  return {
    id: "example-pack",
    schemaVersion: 3,
    version: 1,
    approval: {
      version: 1,
      sourcesChecked: true,
      independent: true,
      mediaChecked: true,
    },
    media: groups
      .flatMap(({ audio, images }) => [...images, ...(audio ? [audio] : [])])
      .map((file) => ({
        file,
        bytes: 123,
        sha256: "0".repeat(64),
        duration: file.endsWith(".mp3") ? 400 : undefined,
      })),
    groups,
  };
}

const nextVersion = (pack: Pack) => ({
  ...pack,
  version: 2,
  approval: { ...pack.approval, version: 2 },
});
const audioBytes = "test audio";

afterEach(() => vi.unstubAllGlobals());

test("accepts the documents, images, listening spans, and option counts for Parts 1–7", () => {
  const parts = [1, 2, 3, 4, 5, 6, 7];
  const pack = parsePack(manifest(...parts.map((part) => group(part))));
  expect(pack.groups.map(({ items }) => items.length)).toEqual([
    1, 1, 3, 3, 1, 4, 2,
  ]);
  expect(Object.keys(pack.groups[1].items[0].choices)).toEqual(["A", "B", "C"]);
  expect(pack.groups[5].documents[0].text).toContain("{{blank4}}");
});

test("matches every spoken prompt to the correct question and requires audio durations", () => {
  for (const part of [3, 4]) {
    const pack = manifest(group(part));
    const lines = pack.groups[0].lines;
    lines[2].speaker = lines[1].speaker;
    expect(() => parsePack(pack)).toThrow("設問音声");
    const missing = manifest(group(part));
    delete missing.media.find((m) => m.file.endsWith(".mp3"))!.duration;
    expect(() => parsePack(missing)).toThrow("実尺");
  }
});

test("rejects unapproved packs, bad shared material, duplicates, and incomplete explanations", () => {
  const pack = () => manifest(group(1), group(2), group(6));
  const bad: [string, (p: Pack) => void][] = [
    [
      "承認版",
      (p) => {
        p.approval.version++;
      },
    ],
    [
      "発話範囲",
      (p) => {
        p.groups[1].lines[1].start = 99;
      },
    ],
    [
      "発話と選択肢",
      (p) => {
        p.groups[1].lines[1].en = "Yellow";
      },
    ],
    [
      "画像参照",
      (p) => {
        p.groups[0].images = ["missing.png"];
      },
    ],
    [
      "未使用のメディア",
      (p) => {
        p.media.push({ ...p.media[0], file: "unused.png" });
      },
    ],
    [
      "問題IDまたは出典",
      (p) => {
        p.groups[1].items[0].source = p.groups[0].items[0].source;
      },
    ],
    [
      "選択肢と誤答根拠",
      (p) => {
        delete p.groups[1].items[0].feedback.wrong.B;
      },
    ],
    [
      "選択肢と誤答根拠",
      (p) => {
        p.groups[2].items[0].choices.B = " green ";
      },
    ],
    [
      "空所不一致",
      (p) => {
        p.groups[2].items[0].gapId = "missing";
      },
    ],
  ];
  for (const [message, change] of bad) {
    const candidate = pack();
    change(candidate);
    expect(() => parsePack(candidate)).toThrow(message);
  }
});

test("updates preserve source identities and require revisions when shared material changes", () => {
  const old = parsePack(manifest(group(7)));
  const next = nextVersion(structuredClone(old));
  next.groups[0].documents[0].translation = "模型の説明を改訂しました。";
  expect(() =>
    verifyUpdate(old, { ...old, groups: next.groups }, false),
  ).toThrow("同じ教材版");
  expect(() => verifyUpdate(old, next, true)).toThrow("中断中");
  expect(() => verifyUpdate(old, next, false)).toThrow("改訂の不一致");
  for (const q of next.groups[0].items) q.revision++;
  expect(() => verifyUpdate(old, next, false)).not.toThrow();
  next.groups[0].items[0].source.number++;
  expect(() => verifyUpdate(old, next, false)).toThrow("改訂の不一致");
});

function attempt(
  item: Entry,
  choice: Answer["choice"],
  kind: Answer["kind"] = "通常",
): Answer {
  return {
    id: item.id,
    uid: `${kind}-${item.id}`,
    revision: item.revision,
    at: 1,
    choice,
    key: item.key,
    first: true,
    goal: 30,
    ms: 1200,
    audioMs: 0,
    flag: false,
    session: "example-session",
    kind,
    afterReveal: false,
  };
}

test("plans the nearest achievable count without splitting a group and ranks the modes", () => {
  const pairs = [group(7, "seen"), group(7, "unseen")];
  const four = group(7, "four", 4),
    five = group(7, "five", 5);
  const log = empty();
  log.seen = pairs[0].items.map((q) => q.id);
  log.saved.push(four.items[0].id);
  log.attempts = [
    attempt(pairs[0].items[0], null),
    attempt(pairs[0].items[0], "A", "再挑戦"),
  ];
  const fixedOrder = () => 0;
  expect(plan(pairs, 2, "混合", log, fixedOrder)).toEqual([pairs[0]]);
  expect(plan(pairs, 2, "初見優先", log, fixedOrder)).toEqual([pairs[1]]);
  expect(plan([five, ...pairs], 3, "混合", log, fixedOrder)).toEqual([
    pairs[0],
  ]);
  expect(plan([four, five, ...pairs], 5, "混合", log, fixedOrder)).toEqual([
    five,
  ]);
  expect(plan([...pairs, four, five], 6, "弱点復習", log, fixedOrder)).toEqual([
    pairs[0],
    four,
  ]);
  expect(plan(pairs, 2, "弱点復習", empty(), fixedOrder)).toEqual([]);
});

test("suggests an entirely unseen group with matching skills and a different family", () => {
  const current = group(7, "current");
  const seen = group(7, "seen");
  const family = group(7, "same-family");
  family.items[1].familyId = current.items[0].familyId;
  const unrelated = group(7, "unrelated");
  for (const q of unrelated.items) q.skillId = "another-skill";
  const match = group(7, "match");
  const pool = [current, seen, family, unrelated, match];
  expect(related(pool, current.items[0], [seen.items[1].id])).toBe(match);
  expect(
    related(pool, current.items[0], [seen.items[1].id, match.items[0].id]),
  ).toBeUndefined();
});

function storage(values: Record<string, unknown> = {}) {
  const data = new Map(Object.entries(values));
  const get = vi.fn(async (_store: string, key: string) =>
    structuredClone(data.get(key)),
  );
  const put = vi.fn(async (value: unknown, key: string) => {
    data.set(key, structuredClone(value));
  });
  const transaction = vi.fn(() => ({
    store: { put },
    done: Promise.resolve(),
  }));
  const db = {
    get,
    put: (_store: string, value: unknown, key: string) => put(value, key),
    transaction,
  };
  return { db: db as unknown as IDBPDatabase, data, put, transaction };
}

function network(pack: Pack) {
  vi.stubGlobal("location", { origin: "http://127.0.0.1:52631" });
  const fetch = vi.fn(async (path: string) =>
    path === "/local/manifest.json"
      ? new Response(JSON.stringify(pack))
      : new Response(audioBytes, { headers: { "Content-Type": "audio/mpeg" } }),
  );
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

test("rejects a changed pack while a personal or Part 2 run is active and keeps stored data", async () => {
  const old = parsePack(manifest(group(5)));
  network(nextVersion(old));
  for (const active of [
    { "lr-log": { ...empty(), run: { version: 1 } } },
    { listen: { version: 1 } },
  ]) {
    const { db, transaction, data } = storage({
      ...active,
      "lr-pack": old,
      voices: [],
    });
    await expect(load(db, [], new Set())).rejects.toThrow("中断中");
    expect(transaction).not.toHaveBeenCalled();
    expect(data.get("lr-pack")).toEqual(old);
    expect(data.get("voices")).toEqual([]);
  }
});

test("only loads on loopback and rejects question IDs that collide with existing material", async () => {
  const pack = manifest(group(5));
  const fetch = network(pack);
  const { db, transaction } = storage();
  vi.stubGlobal("location", { origin: "https://example.invalid" });
  await expect(load(db, [], new Set())).rejects.toThrow("ローカル専用");
  expect(fetch).not.toHaveBeenCalled();
  vi.stubGlobal("location", { origin: "http://127.0.0.1:52631" });
  await expect(
    load(db, [], new Set([pack.groups[0].items[0].id])),
  ).rejects.toThrow("既存教材と重複");
  expect(transaction).not.toHaveBeenCalled();
});

test("a damaged update keeps the accepted media available for the previous version", async () => {
  const old = manifest(group(3, "previous"));
  const [media] = old.media;
  const blob = new Blob([audioBytes], { type: "audio/mpeg" });
  media.bytes = blob.size;
  media.sha256 = createHash("sha256").update(audioBytes).digest("hex");
  const next = nextVersion(structuredClone(old));
  next.media[0].sha256 = "0".repeat(64);
  for (const q of next.groups[0].items) q.revision++;
  network(next);
  const { db, transaction } = storage({
    "lr-pack": old,
    "lr-media": { [media.file]: blob },
  });
  await expect(load(db, [], new Set())).rejects.toThrow("内容不一致");
  expect(transaction).not.toHaveBeenCalled();
  await expect(restore(db)).resolves.toEqual(old);
  const restoredUrl = url(media.file);
  expect(await resolveObjectURL(restoredUrl)?.text()).toBe(audioBytes);
  URL.revokeObjectURL(restoredUrl);
});

test("converts Part 2 to the existing audio format, commits once, and reuses the embedded media", async () => {
  const p2 = group(2);
  const pack = manifest(p2, group(5));
  pack.media[0].bytes = Buffer.byteLength(audioBytes);
  pack.media[0].sha256 = createHash("sha256").update(audioBytes).digest("hex");
  const fetch = network(pack);
  const { db, put, transaction } = storage();
  vi.stubGlobal(
    "FileReader",
    class {
      result = "data:audio/mpeg;base64,AA==";
      onload?: () => void;
      readAsDataURL() {
        this.onload?.();
      }
    },
  );
  vi.stubGlobal(
    "Audio",
    class {
      duration = 0.4;
      onloadedmetadata?: () => void;
      set src(_value: string) {
        this.onloadedmetadata?.();
      }
      removeAttribute() {}
      load() {}
    },
  );
  const result = await load(db, [], new Set());
  expect(result.voices).toHaveLength(1);
  expect(result.voices[0]).toMatchObject({
    schemaVersion: 2,
    id: "example-pack.p2",
    part: 2,
    version: 1,
  });
  expect(result.voices[0].groups[0].items[0]).toMatchObject({
    id: p2.items[0].id,
    choices: p2.items[0].choices,
    audio: {
      src: "data:audio/mpeg;base64,AA==",
      Q: [0, 100],
      A: [100, 200],
      B: [200, 300],
      C: [300, 400],
    },
  });
  expect(transaction).toHaveBeenCalledExactlyOnceWith("data", "readwrite");
  expect(put.mock.calls.map(([, key]) => key)).toEqual([
    "lr-pack",
    "lr-media",
    "voices",
  ]);
  await expect(load(db, result.voices, new Set())).resolves.toEqual(result);
  expect(transaction).toHaveBeenCalledTimes(1);
  expect(fetch.mock.calls.map(([path]) => path)).toEqual([
    "/local/manifest.json",
    `/local/media/${p2.audio}`,
    "/local/manifest.json",
  ]);
});

function audioEnvironment() {
  class AudioStub {
    static instances: AudioStub[] = [];
    currentTime = 0;
    volume = 1;
    playbackRate = 1;
    paused = true;
    onended: (() => void) | null = null;
    onerror: (() => void) | null = null;
    play = vi.fn(async () => {
      this.paused = false;
    });
    pause = vi.fn(() => {
      this.paused = true;
    });
    removeAttribute = vi.fn();
    load = vi.fn();
    constructor(readonly src: string) {
      AudioStub.instances.push(this);
    }
  }
  const frames = new Map<number, FrameRequestCallback>();
  let frame = 0;
  vi.stubGlobal("Audio", AudioStub);
  vi.stubGlobal("localStorage", { getItem: () => "0.5" });
  vi.stubGlobal("requestAnimationFrame", (run: FrameRequestCallback) => {
    frames.set(++frame, run);
    return frame;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id));
  return { frames, audio: AudioStub.instances };
}

test("seeks, plays at the chosen rate, stops at a segment end, and ignores stale audio callbacks", async () => {
  const { frames, audio } = audioEnvironment();
  const player = new Player(),
    done = vi.fn(),
    error = vi.fn();
  await player.play("/example.mp3", 100, 300, done, error, 0.75);
  expect(player.position).toBe(100);
  expect(player.playing).toBe(true);
  expect(audio[0]).toMatchObject({
    src: "/example.mp3",
    playbackRate: 0.75,
    volume: 0.5,
  });
  const stale = audio[0].onended!;
  audio[0].currentTime = 0.3;
  frames.values().next().value!(0);
  expect(done).toHaveBeenCalledTimes(1);
  expect(error).not.toHaveBeenCalled();
  expect(audio[0].removeAttribute).toHaveBeenCalledWith("src");
  expect(player.playing).toBe(false);
  expect(frames.size).toBe(0);
  await player.play("/example-next.mp3", 0, undefined, done, error);
  stale();
  expect(player.playing).toBe(true);
  expect(done).toHaveBeenCalledTimes(1);
  audio[1].onerror!();
  expect(error).toHaveBeenCalledTimes(1);
  expect(player.playing).toBe(false);
});

class ElementStub {
  className = "";
  textContent = "";
  children: ElementStub[] = [];
  parent?: ElementStub;
  disabled = false;
  style = {};
  validity = { valid: true };
  classList = { toggle: vi.fn() };
  onclick?: () => void;
  constructor(readonly tagName: string) {}
  append(...nodes: (ElementStub | string)[]) {
    for (const node of nodes) {
      const child =
        typeof node === "string"
          ? Object.assign(new ElementStub("#text"), { textContent: node })
          : node;
      child.parent = this;
      this.children.push(child);
    }
  }
  replaceChildren(...nodes: ElementStub[]) {
    this.children = [];
    this.append(...nodes);
  }
  add() {}
  showModal() {}
  close() {}
  remove() {
    if (this.parent)
      this.parent.children = this.parent.children.filter(
        (node) => node !== this,
      );
  }
  focus() {}
  setAttribute() {}
  click() {
    if (!this.disabled) this.onclick?.();
  }
  querySelectorAll(selector: string): ElementStub[] {
    return this.children.flatMap((child) => [
      ...(selector.startsWith(".") &&
      child.className.split(" ").includes(selector.slice(1))
        ? [child]
        : []),
      ...child.querySelectorAll(selector),
    ]);
  }
  querySelector(selector: string) {
    return this.querySelectorAll(selector)[0];
  }
  find(label: string): ElementStub | undefined {
    return (
      this.children.find((node) => node.textContent === label) ??
      this.children.map((node) => node.find(label)).find(Boolean)
    );
  }
}

function studyEnvironment() {
  const body = new ElementStub("body");
  vi.stubGlobal("document", {
    body,
    querySelector: () => null,
    createElement: (tag: string) => new ElementStub(tag),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  });
  vi.stubGlobal("window", {
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  });
  const settings = new Map([
    ["lr.part", "7"],
    ["lr.count", "1"],
  ]);
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => settings.get(key),
    setItem: (key: string, value: string) => settings.set(key, value),
  });
  vi.stubGlobal("Option", class {});
  vi.stubGlobal("cancelAnimationFrame", vi.fn());
  vi.stubGlobal("requestAnimationFrame", vi.fn());
  return body;
}

test("the personal entry presents the full group count and delegates Part 2 to the existing study action", async () => {
  const body = studyEnvironment();
  const planLog: Log = empty();
  const { db, put } = storage({ "lr-log": planLog });
  const onAudio = vi.fn();
  await openStudy(db, manifest(group(2), group(7)), onAudio, [0, 0]);
  expect(body.find("実施 2 問　初見 2　既出 0　資料ごとに出題")).toBeDefined();
  expect(body.find("Part 1")?.disabled).toBe(true);
  body.find("Part 2")!.click();
  expect(onAudio).toHaveBeenCalledTimes(1);
  expect(put).not.toHaveBeenCalled();
});

test("a shared Reading passage grades both questions and the mistake review stays within its result subset", async () => {
  const body = studyEnvironment();
  const passage = group(7);
  const { db, data } = storage();
  await openStudy(db, manifest(passage), vi.fn(), [0, 0]);
  body.find("通常演習　Enter")!.click();
  await vi.waitFor(() => expect(body.querySelectorAll(".opt")).toHaveLength(4));
  expect(body.find(passage.documents[0].text)).toBeDefined();
  expect(body.find(passage.items[0].feedback.summary)).toBeUndefined();
  body.querySelectorAll(".opt")[1].click();
  expect(body.find(passage.items[1].stem)).toBeDefined();
  expect(body.find(passage.documents[0].text)).toBeDefined();
  body.querySelectorAll(".opt")[0].click();
  await vi.waitFor(() => expect(body.find("正解　1 / 2")).toBeDefined());
  const log = data.get("lr-log") as Log;
  expect(log.seen).toEqual(passage.items.map((q) => q.id));
  expect(log.run).toBeUndefined();
  expect(log.reveals).toEqual([]);
  expect(
    log.attempts.map(({ choice, first, goal }) => ({ choice, first, goal })),
  ).toEqual([
    { choice: "B", first: true, goal: 30 },
    { choice: "A", first: true, goal: 30 },
  ]);
  body.find("誤答・保留　1")!.click();
  expect(body.find("Part 7　1 / 1")).toBeDefined();
  expect(body.find("次 →")?.disabled).toBe(true);
  expect((data.get("lr-log") as Log).reveals).toEqual([
    expect.objectContaining({ id: passage.items[0].id, revision: 1 }),
  ]);
});

import { snapshotLog, mergeLog } from "./personal/history";

test("personal backups merge idempotently and reject altered identities before writing", () => {
  const g = group(5),
    p = manifest(g),
    id = g.items[0].id;
  const log = empty();
  log.seen = [id];
  log.attempts.push({
    uid: "attempt",
    id,
    revision: 1,
    at: 1,
    choice: "B",
    key: "A",
    first: true,
    goal: 15,
    ms: 2000,
    audioMs: 0,
    flag: false,
    session: "session",
    kind: "通常",
    afterReveal: false,
  });
  const src = snapshotLog(p, log);
  const first = mergeLog(p, empty(), src);
  expect(mergeLog(p, first, src)).toEqual(first);
  expect(() =>
    mergeLog(p, first, {
      ...src,
      attempts: [{ ...src.attempts[0], choice: "C" }],
    }),
  ).toThrow();
  expect(() => mergeLog(p, first, { ...src, seen: ["ghost"] })).toThrow();
  expect(first.attempts[0].choice).toBe("B");
});

test("a retry after disclosure cannot migrate into first-attempt statistics", () => {
  const g = group(5),
    p = manifest(g),
    id = g.items[0].id;
  const log = empty();
  log.seen = [id];
  log.attempts.push({
    uid: "attempt",
    id,
    revision: 1,
    at: 1,
    choice: "A",
    key: "A",
    first: true,
    goal: 15,
    ms: 2000,
    audioMs: 0,
    flag: false,
    session: "again",
    kind: "再挑戦",
    afterReveal: true,
  });
  expect(() => mergeLog(p, empty(), snapshotLog(p, log))).toThrow();
});
