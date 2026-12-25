export class Player {
  private epoch = 0;
  private el?: HTMLAudioElement;
  private frame = 0;
  get position() {
    return Math.round((this.el?.currentTime ?? 0) * 1000);
  }
  get playing() {
    return !!this.el && !this.el.paused;
  }
  stop() {
    this.epoch++;
    cancelAnimationFrame(this.frame);
    const a = this.el;
    this.el = undefined;
    if (a) {
      a.onended = a.onerror = null;
      a.pause();
      a.removeAttribute("src");
      a.load();
    }
  }
  async play(
    src: string,
    start: number,
    end: number | undefined,
    done: () => void,
    error: () => void,
    speed = 1,
  ) {
    this.stop();
    const token = this.epoch;
    const el = (this.el = new Audio(src));
    el.volume = Math.max(
      0,
      Math.min(1, Number(localStorage.getItem("kabosu.volume") ?? 0.8) || 0),
    );
    el.playbackRate = speed;
    const finish = (fn: () => void) => {
      if (token === this.epoch) {
        this.stop();
        fn();
      }
    };
    el.onended = () => finish(done);
    el.onerror = () => finish(error);
    const tick = () => {
      if (token !== this.epoch) return;
      if (end !== undefined && this.position >= end) finish(done);
      else this.frame = requestAnimationFrame(tick);
    };
    try {
      el.currentTime = start / 1000;
      await el.play();
      tick();
    } catch {
      finish(error);
    }
  }
}
