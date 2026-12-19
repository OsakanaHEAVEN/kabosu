const reduced = matchMedia("(prefers-reduced-motion: reduce)");
export function motionOff() {
  return document.documentElement.classList.contains("motion-off");
}

export function setMotion(mode: string) {
  const off = mode === "オフ" || (mode !== "オン" && reduced.matches);
  document.documentElement.classList.toggle("motion-off", off);
  const state = document.querySelector("#motion-state");
  if (state) state.textContent = off ? "停止中" : "有効";
}

export function showShelf(root: HTMLElement) {
  if (motionOff()) return;
  const covers = root.querySelectorAll(".cover canvas");
  covers.forEach((canvas, i) => {
    canvas
      .getAnimations()
      .filter((a) => a.id === "shelf")
      .forEach((a) => a.cancel());
    canvas.animate(
      [{ clipPath: "inset(0 0 100% 0)" }, { clipPath: "inset(0)" }],
      {
        id: "shelf",
        duration: 340,
        delay: (135 * i) / Math.max(1, covers.length - 1),
        fill: "backwards",
        easing: "cubic-bezier(.28,.02,.18,1)",
      },
    );
  });
}

export function followSystem(getMode: () => string) {
  const apply = () => setMotion(getMode());
  reduced.addEventListener("change", apply);
  apply();
}

const ease = "cubic-bezier(.22,1,.36,1)";

function reveal(el: Element | null, duration: number, opacity = 0.5) {
  if (!motionOff())
    el?.animate([{ opacity }, { opacity: 1 }], { duration, easing: ease });
}

export function beforeHome(root: HTMLElement) {
  const returning = root.matches(".results,.study");
  const desk = root.querySelector(".desk");
  if (motionOff()) return () => {};
  if (!desk && !returning) return () => showShelf(root);
  const part = root.querySelector(".parts .current")?.textContent;
  const height = desk?.getBoundingClientRect().height;
  const label = desk?.firstElementChild?.textContent;
  const from = root.querySelector(".current .rail")?.getBoundingClientRect();
  return () => {
    if (returning) {
      reveal(root.querySelector(".shelf"), 210, 0.2);
      reveal(root.querySelector(".desk"), 155);
      return;
    }
    const next = root.querySelector<HTMLElement>(".desk")!;
    if (part !== root.querySelector(".parts .current")?.textContent)
      showShelf(root);
    if (label === next.firstElementChild?.textContent) return;
    reveal(next.firstElementChild, 230, 0.1);
    reveal(next.querySelector(".skills,.matrix"), 260, 0.1);
    const end = next.getBoundingClientRect().height;
    if (height && height !== end)
      next.animate(
        [
          { height: height + "px", overflow: "clip" },
          { height: end + "px", overflow: "clip" },
        ],
        { duration: 255, easing: ease },
      );
    const rail = root.querySelector(".current .rail");
    if (!rail) return;
    const to = rail.getBoundingClientRect();
    // The shelf already moves vertically with the expanding desk.
    const dx = from ? from.left - to.left : 0;
    const dy = from ? from.top - to.top : 0;
    rail.animate(
      [
        { transform: from ? `translate(${dx}px,${dy}px)` : "scaleX(0)" },
        { transform: "none" },
      ],
      { duration: 300, easing: ease },
    );
  };
}

export function enterStudy(root: HTMLElement, origin?: DOMRect) {
  if (motionOff()) return;
  const target = root.querySelector(".question")!;
  reveal(target, 155);
  reveal(root.querySelector(".docs"), 155);
  reveal(root.querySelector(".grid"), 195);
  if (!origin || !origin.width) return;
  // Only move the accent. Keep all text and input targets in place.
  const box = target.getBoundingClientRect();
  const line = document.createElement("i");
  line.className = "trace";
  line.style.left = box.left + "px";
  line.style.top = box.top - 5 + "px";
  root.append(line);
  const move = line.animate(
    [
      {
        transform: `translate(${origin.left - box.left}px,${origin.top - box.top + 5}px) scaleX(${origin.width / 28})`,
        opacity: 0.65,
      },
      { transform: "none", opacity: 0 },
    ],
    { duration: 205, easing: ease },
  );
  move.onfinish = move.oncancel = () => line.remove();
}

export function guide(root: HTMLElement, priorScroll: number | undefined) {
  const docs = root.querySelector(".docs");
  if (!docs) return;
  docs.scrollTop = priorScroll ?? 0;
  const mark = docs.querySelector("mark");
  if (!mark) return;
  const outer = docs.getBoundingClientRect(),
    inner = mark.getBoundingClientRect();
  if (inner.top < outer.top || inner.bottom > outer.bottom)
    docs.scrollTo({
      top:
        docs.scrollTop +
        inner.top -
        outer.top -
        Math.max(0, (outer.height - inner.height) / 2),
      behavior: motionOff() ? "instant" : "smooth",
    });
}

export function fillResults(root: HTMLElement) {
  if (motionOff()) return;
  const cells = root.querySelectorAll<HTMLElement>(".slots i");
  cells.forEach((cell, i) => {
    cell.style.animationDelay =
      (140 * i) / Math.max(1, cells.length - 1) + "ms";
  });
  root.classList.add("filling");
}
