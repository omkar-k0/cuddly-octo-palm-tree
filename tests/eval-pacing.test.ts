/**
 * The live eval starts questions at least --gap-ms apart, so a run on the free
 * plan (10 requests a minute per model) stays under its limit.
 */
import { describe, expect, it } from "vitest";
import { type Clock, createPacer } from "../eval/pace";

/** A clock that moves only when the test moves it, so no test waits in real time. */
function fakeClock() {
  let t = 0;
  const clock: Clock = {
    now: () => t,
    sleepUntil: async (at) => {
      t = Math.max(t, at);
    },
  };
  return { clock, at: () => t, advance: (ms: number) => (t += ms) };
}

describe("eval pacer", () => {
  it("gives three simultaneous questions starts one gap apart", async () => {
    const pace = createPacer(15_000, fakeClock().clock);
    expect(await Promise.all([pace(), pace(), pace()])).toEqual([0, 15_000, 30_000]);
  });

  it("does not wait when the previous start was a gap or more ago", async () => {
    const { clock, at, advance } = fakeClock();
    const pace = createPacer(15_000, clock);
    expect(await pace()).toBe(0);
    advance(20_000);
    expect(await pace()).toBe(20_000);
    expect(at()).toBe(20_000);
  });

  it("holds a start until the clock reaches its slot, even when a wait wakes early", async () => {
    let t = 0;
    let wakes = 0;
    const clock: Clock = {
      now: () => t,
      // The first wait wakes one millisecond before the slot, as a real timer can.
      sleepUntil: async (at) => {
        t = wakes++ === 0 ? at - 1 : Math.max(t, at);
      },
    };
    const pace = createPacer(15_000, clock);
    await pace();
    expect(await pace()).toBe(15_000);
    expect(clock.now()).toBeGreaterThanOrEqual(15_000);
  });

  it("keeps the gap when one wait wakes late and the next wakes on time", async () => {
    let t = 0;
    let wakes = 0;
    const clock: Clock = {
      now: () => t,
      // The first wait wakes two milliseconds after its slot, as a real timer can.
      sleepUntil: async (at) => {
        t = Math.max(t, wakes++ === 0 ? at + 2 : at);
      },
    };
    const pace = createPacer(15_000, clock);
    const first = await pace();
    const second = await pace();
    expect(second).toBe(clock.now());
    const third = await pace();
    expect(third).toBe(clock.now());
    expect(second - first).toBeGreaterThanOrEqual(15_000);
    expect(third - second).toBeGreaterThanOrEqual(15_000);
  });

  it("never waits when the gap is 0", async () => {
    const { clock, at } = fakeClock();
    const pace = createPacer(0, clock);
    expect(await Promise.all([pace(), pace(), pace()])).toEqual([0, 0, 0]);
    expect(at()).toBe(0);
  });
});
