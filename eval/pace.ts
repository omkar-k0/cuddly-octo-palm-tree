/**
 * Spaces the start of each eval question by at least `gapMs`, so a live run
 * stays under the provider's requests-per-minute limit. The free plan allows
 * 10 requests a minute per model; a question makes up to two calls to the same
 * model, so a 15 second gap keeps a run at 8 a minute at most. A gap of 0 never waits.
 *
 * The slot is reserved before the wait, so workers that call at the same
 * moment get distinct slots instead of starting together.
 */
export interface Clock {
  now(): number;
  sleepUntil(at: number): Promise<void>;
}

export const realClock: Clock = {
  now: () => Date.now(),
  sleepUntil: (at) => new Promise((resolve) => setTimeout(resolve, Math.max(0, at - Date.now()))),
};

/** Returns a function that waits for the next free start and resolves to that start's time. */
export function createPacer(gapMs: number, clock: Clock = realClock): () => Promise<number> {
  let nextAt = 0;
  return async () => {
    const now = clock.now();
    const startAt = Math.max(now, nextAt);
    nextAt = startAt + gapMs;
    // A timer can wake a millisecond early, so wait again until the clock reaches the slot.
    while (clock.now() < startAt) await clock.sleepUntil(startAt);
    return startAt;
  };
}
