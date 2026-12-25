"""Synthetic Android-only scheduler comparison. No app assets or user data."""
import sys
import concurrent.futures
import math
import random
import statistics

SEEDS = 32
DAYS = int(sys.argv[1]) if len(sys.argv) > 1 else 28
CASES = ('known', 'beginner', 'hard', 'chance', 'forget', 'heavy', 'one-hard')
POLICIES = ('old', 'open', 'new')


class Item:
    lapses = count = score = direct = spaced = level = 0
    due = interval = last_step = 0
    last_day = -100
    carry = weak = False

    def __init__(self, index, kind, rng):
        self.index = index
        self.hard = (kind == 'hard' and index % 23 == 0) or (kind == 'one-hard' and index == 0)
        self.known = rng.random() < {'known': .94, 'hard': .94, 'one-hard': .94, 'forget': .9, 'heavy': .55}.get(kind, 0)
        if self.hard or kind == 'chance':
            self.known = False

    def probability(self, kind, day):
        if kind == 'chance' or self.hard:
            return .25
        age = day - self.last_day
        if kind == 'forget' and self.count and age >= 4:
            return .48
        if self.known:
            return .985
        return .96 if not age else min(.95, .27 + .155 * self.count)


def legacy(items, carry, new_limit, day):
    # Default CHOICE + reviewAtEnd. Without format changes old graduation is unreachable.
    retries = list(carry)[:3]
    due, weak, learned, new = [], [], [], []
    for x in items:
        if x.carry:
            continue
        if not x.count:
            if len(new) < new_limit:
                new.append(x)
            else:
                break
        elif x.due <= day:
            due.append(x)
        elif x.weak:
            weak.append(x)
        else:
            learned.append(x)
    due.sort(key=lambda x: (not x.weak, x.due))
    learned.sort(key=lambda x: (x.interval >= 7 and x.fast, x.last_step if x.interval >= 7 and x.fast else x.due))
    pool = due + weak + new + learned
    pool = pool or retries
    result = [(x, True) for x in retries]
    for i in range(10-len(retries)):
        result.append((pool[i % len(pool)], False))
    return result


def adaptive(items, frontier, day, step, rng, budget):
    ready = []
    for x in items[:frontier]:
        late = day - x.due
        gap = step - x.last_step
        if gap < 3:
            continue
        if late >= 0:
            ready.append((late * 4 + (2 if x.weak else 1 if x.level != 3 else 0) + rng.random(), x))
        elif x.carry and gap >= 18:
            ready.append((rng.random() - 1, x))
    ready.sort(key=lambda pair: -pair[0])
    # At high pressure spread one introduction over several sets.
    stride = min(8, 1 + 4 * len(ready) // budget)
    reserve = int(step // 10 % stride == 0 and frontier < len(items))
    batch = [(x, False) for _, x in ready[:10-reserve]]
    return batch + [(x, False) for x in items[frontier:frontier+10-len(batch)]]


def simulate(args):
    policy, kind, seed = args
    rng, draw = random.Random(seed), random.Random(seed + 10000)
    items = [Item(i, kind, rng) for i in range(100 if policy == 'old' else 1000)]
    carry = {}
    step = perfect = repeat = backlog = due = frontier = 0
    prior = None
    wrong_perfect = set()
    bounds = []
    budget = 500 if kind == 'heavy' else 100
    for day in range(DAYS):
        due += sum(x.count and x.due <= day for x in items)
        new = 0
        for batch in range(budget // 10):
            if policy == 'new':
                slots = adaptive(items, frontier, day, step, draw, budget)
            else:
                limit = 20 if batch < budget // 20 else 40
                slots = legacy(items, carry, limit - new, day)
            if not slots:
                break
            seen = set()
            for x, retry in slots:
                p = x.probability(kind, day)
                hit = rng.random() < p
                fast = rng.random() < (.9 if p >= .9 or kind == 'chance' else .45)
                absent = draw.random() < .25
                new += not x.count
                frontier += not x.count
                step += 1
                perfect += x.level == 3
                repeat += prior == x.index
                prior = x.index
                previous = x.level
                if policy != 'new':
                    if not retry:
                        x.level = (x.level if x in seen else min(3, x.level + 1)) if hit else 0
                        seen.add(x)
                    x.interval = (min(30, math.ceil(x.interval * (3 if fast else 1.5)))
                                  if hit and not x.weak and x.count else 1)
                    carry.pop(x, None)
                    if not hit:
                        carry[x] = True
                    x.due = day + x.interval
                elif not hit:
                    x.lapses += 1
                    x.level = x.direct = x.score = x.spaced = 0
                    x.due = day + (2 if x.lapses >= 4 else 1)
                elif day > x.last_day:
                    x.spaced += 1
                    x.direct += not absent
                    x.score += 1 if absent else 2 + fast + (x.spaced > 1)
                    passed = x.spaced >= 5 + min(2, x.lapses // 2) and x.direct >= 4 and x.score >= 15
                    x.level = 3 if passed else 2 if x.score >= 6 else 1
                    x.interval = (60 if previous == 3 else 30) if passed else (
                        1 if x.score < 3 else 2 if x.score < 6 else 5 if x.score < 9 else 10)
                    x.due = day + x.interval
                if x.level == 3 and previous != 3 and (kind == 'chance' or x.hard or p < .8):
                    wrong_perfect.add(x.index)
                x.carry = not hit
                x.weak = not hit or (policy == 'new' and x.level == 0)
                x.fast = fast
                x.count += 1
                x.last_day, x.last_step = day, step
        backlog += sum(x.count and x.due <= day for x in items)
        if day in (0, 6, 13, DAYS - 1):
            active = [x.index+1 for x in items if x.count and x.level < 2]
            bounds.extend([active[len(active)//10] if active else frontier, frontier])
    counts = sorted(x.count for x in items if x.count)
    return [frontier, step, statistics.mean(counts), counts[int(.95 * len(counts))], max(counts),
            perfect * 100 / step, 100 * backlog / max(due, 1), len(wrong_perfect) * 100 / frontier,
            100 * repeat / max(1, step-1), *bounds]


if __name__ == '__main__':
    print('case policy reached answers mean p95 max perfect% overdue% false% repeat% day1 day7 day14 final')
    with concurrent.futures.ProcessPoolExecutor(max_workers=6) as pool:
        for case in CASES:
            for policy in POLICIES:
                rows = pool.map(simulate, [(policy, case, seed) for seed in range(SEEDS)])
                print(case, policy, *[round(statistics.mean(c), 3) for c in zip(*rows)], flush=True)
