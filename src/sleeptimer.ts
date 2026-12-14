// Timer di spegnimento: allo scadere mette il PC in sospensione (non lo spegne).
export const TIMER_MINUTES = [0, 30, 60, 90] as const;
export type TimerMinutes = (typeof TIMER_MINUTES)[number];

export interface TimerDeps {
  now: () => number;
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (t: unknown) => void;
}

const realDeps: TimerDeps = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => {
    const t = setTimeout(fn, ms);
    t.unref();
    return t;
  },
  clearTimeout: (t) => clearTimeout(t as NodeJS.Timeout),
};

export class SleepTimer {
  private handle: unknown = null;
  private end = 0;
  private mins: TimerMinutes = 0;

  constructor(
    private readonly onFire: () => void,
    private readonly onChange: () => void = () => {},
    private readonly deps: TimerDeps = realDeps,
  ) {}

  /** 0 = spento. Qualunque altro valore riparte da zero. */
  set(minutes: TimerMinutes): void {
    if (this.handle !== null) this.deps.clearTimeout(this.handle);
    this.handle = null;
    this.end = 0;
    this.mins = minutes;
    if (minutes > 0) {
      this.end = this.deps.now() + minutes * 60_000;
      this.handle = this.deps.setTimeout(() => {
        this.handle = null;
        this.end = 0;
        this.mins = 0;
        this.onChange();
        this.onFire();
      }, minutes * 60_000);
    }
    this.onChange();
  }

  /** Per lo stato dei client: minuti scelti e momento di scadenza (ms), o null se spento. */
  view(): { minutes: TimerMinutes; endsAt: number } | null {
    return this.mins > 0 ? { minutes: this.mins, endsAt: this.end } : null;
  }

  stop(): void {
    if (this.handle !== null) this.deps.clearTimeout(this.handle);
    this.handle = null;
  }
}

export const parseMinutes = (v: unknown): TimerMinutes | null =>
  typeof v === "number" && (TIMER_MINUTES as readonly number[]).includes(v) ? (v as TimerMinutes) : null;
