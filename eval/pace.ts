/**
 * Spaces the start of each eval question by at least `gapMs`, so a live run
 * stays under the provider's requests-per-minute limit. The free plan allows
 * 10 requests a minute per model; a question makes up to two calls to the same
 * model, so a 15 second gap keeps a run at 8 a minute at most. A gap of 0 never waits.
 *
 * Each start waits until the one before it has actually started plus `gapMs`,
 * measured on the clock after any late or early wake, so the gaps between
 * recorded starts are at least `gapMs` whatever the timers do.
 */
export interface Clock {
  now(): number;
  sleepUntil(at: number): Promise<void>;
}

export const realClock: Clock = {
  now: () => Date.now(),
  sleepUntil: (at) => new Promise((resolve) => setTimeout(resolve, Math.max(0, at - Date.now()))),
};

/** Returns a function that waits for its start and resolves to the time it actually started. */
export function createPacer(gapMs: number, clock: Clock = realClock): () => Promise<number> {
  let previous: Promise<number> = Promise.resolve(-Infinity);
  return () => {
    const start = (async () => {
      const earliest = (await previous) + gapMs;
      // A timer can wake early or late, so wait again until the clock reaches the slot.
      while (clock.now() < earliest) await clock.sleepUntil(earliest);
      return clock.now();
    })();
    previous = start;
    return start;
  };
}
