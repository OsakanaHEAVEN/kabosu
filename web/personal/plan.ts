import type { Group, Entry } from "./pack.ts";
import type { Key } from "../core.ts";
export type Mode = "初見優先" | "混合" | "弱点復習";
export type Answer = {
  uid: string;
  id: string;
  revision: number;
  at: number;
  choice: Key | null;
  key: Key;
  first: boolean;
  goal: number | null;
  ms: number | null;
  audioMs: number;
  flag: boolean;
  session: string;
  kind: "通常" | "再挑戦" | "類題";
  afterReveal: boolean;
};
export type Run = {
  session: string;
  version: number;
  groupIds: string[];
  pos: number;
  index: number;
  started: boolean;
  rows: Answer[];
  first: string[];
  elapsed: number[];
  flags: string[];
  playhead: number;
  finishedAudio: boolean;
  goal: number;
  kind: Answer["kind"];
};
export type ReviewLocation = {
  ids: string[];
  index: number;
  session?: string;
};
export type Log = {
  seen: string[];
  reveals: { id: string; at: number; revision: number }[];
  saved: string[];
  attempts: Answer[];
  run?: Run;
  result?: string;
  // The order of a filtered review can change after a new answer or bookmark.
  trail?: (ReviewLocation & { child: string })[];
};
export const empty = (): Log => ({
  seen: [],
  reveals: [],
  saved: [],
  attempts: [],
});
export function canPractice(g: Group) {
  return !g.items.some((q) => q.heldReason);
}
export function compatibleRevision(q: Entry, revision: number) {
  return revision >= (q.compatibleFrom ?? q.revision) && revision <= q.revision;
}
export function compatibleAnswer(q: Entry, a: Answer) {
  return a.id === q.id && a.key === q.key && compatibleRevision(q, a.revision);
}
export function hasRevealed(q: Entry, log: Log) {
  return log.reveals.some(
    (r) => r.id === q.id && compatibleRevision(q, r.revision),
  );
}
export function plan(
  groups: Group[],
  target: number,
  mode: Mode,
  log: Log,
  random = Math.random,
) {
  const seen = new Set(log.seen),
    last = new Map(
      log.attempts.filter((a) => a.kind !== "再挑戦").map((a) => [a.id, a]),
    );
  const weak = (q: Entry) => {
    const a = last.get(q.id);
    return (
      log.saved.includes(q.id) ||
      (!!a && compatibleAnswer(q, a) && a.choice !== a.key)
    );
  };
  const pool = groups
    .filter(canPractice)
    .map((g) => ({
      g,
      rank:
        mode === "混合"
          ? 0
          : g.items.filter((q) =>
              mode === "初見優先" ? !seen.has(q.id) : weak(q),
            ).length,
      tie: random(),
    }))
    .filter((x) => mode !== "弱点復習" || x.rank > 0)
    .sort((a, b) => a.tie - b.tie);
  const max = Math.min(
    Math.max(1, Math.round(target)) + 4,
    pool.reduce((n, { g }) => n + g.items.length, 0),
  );
  // 0/1 knapsack. Prefer more target questions, then the smaller set on a distance tie.
  type Node = { score: number; group?: Group; prev?: Node };
  const dp: Node[] = [{ score: 0 }];
  for (const { g, rank } of pool)
    for (let n = max; n >= g.items.length; n--) {
      const prev = dp[n - g.items.length];
      if (prev && (!dp[n] || dp[n].score < prev.score + rank))
        dp[n] = { score: prev.score + rank, group: g, prev };
    }
  const counts = Object.keys(dp)
    .map(Number)
    .filter(Boolean)
    .sort((a, b) => Math.abs(a - target) - Math.abs(b - target) || a - b);
  const result: Group[] = [];
  for (let x: Node | undefined = dp[counts[0]]; x?.group; x = x.prev)
    result.unshift(x.group);
  return result;
}
export function matchesSkill(q: Entry, candidate: Entry) {
  return (
    candidate.skillId === q.skillId &&
    candidate.transferId === q.transferId &&
    candidate.familyId !== q.familyId
  );
}
export function related(groups: Group[], q: Entry, seen: string[]) {
  if (q.heldReason) return;
  return groups.find(
    (g) =>
      canPractice(g) &&
      g.items.every((x) => !seen.includes(x.id) && x.familyId !== q.familyId) &&
      g.items.some((x) => matchesSkill(q, x)),
  );
}
