import { bust, CHIEF, HAIR, hashSeed, mk, roundRect, SHIRTS, SKIN, type Mood, type Person } from "./portrait";

/**
 * jsdom has no canvas. This stands in for a 2D context: every method call is recorded by name and every property
 * set is accepted, which is all the drawing code asks of a context.
 */
function fakeContext() {
  const calls: string[] = [];
  const ctx = new Proxy({} as Record<string, unknown>, {
    get: (_target, prop) => {
      if (typeof prop !== "string") return undefined;
      return (..._args: unknown[]) => {
        calls.push(prop);
        return prop === "createRadialGradient" ? { addColorStop: () => undefined } : undefined;
      };
    },
    set: () => true,
  });
  return { ctx: ctx as unknown as CanvasRenderingContext2D, calls };
}

const count = (calls: string[], name: string) => calls.filter((call) => call === name).length;

describe("hashSeed", () => {
  it("is stable for the same name and lands in [0, 97)", () => {
    for (const name of ["Mara Quinn", "Theo Park", "Ines Rao", "Sam Okafor", "", "a", "Zoë Çelik"]) {
      const seed = hashSeed(name);
      expect(seed).toBe(hashSeed(name));
      expect(Number.isInteger(seed)).toBe(true);
      expect(seed).toBeGreaterThanOrEqual(0);
      expect(seed).toBeLessThan(97);
    }
  });
});

describe("mk", () => {
  it("is deterministic and every feature is a function of the seed", () => {
    for (let seed = 0; seed < 97; seed++) {
      const person = mk(seed);
      expect(mk(seed)).toEqual(person);
      expect(person.seed).toBe(seed);
      expect(SKIN).toContain(person.skin);
      expect(HAIR).toContain(person.hair);
      expect(SHIRTS).toContain(person.shirt);
      expect([0, 1, 2, 3]).toContain(person.hairStyle);
      expect(typeof person.glasses).toBe("boolean");
      expect(typeof person.earrings).toBe("boolean");
    }
  });

  it("keeps a shirt it is handed", () => {
    expect(mk(5, "paint").shirt).toBe("paint");
    expect(mk(5).shirt).toBe(SHIRTS[5 % SHIRTS.length]);
  });

  it("gives two of the team different faces from their names", () => {
    expect(mk(hashSeed("Mara Quinn"))).not.toEqual(mk(hashSeed("Theo Park")));
  });
});

describe("bust", () => {
  const people: Person[] = [CHIEF, mk(0), mk(1), mk(2), mk(3), mk(hashSeed("Mara Quinn")), { ...mk(7), glasses: true, earrings: true, lapels: true }];
  const moods: Mood[] = ["smile", "grin", "flat"];

  it("draws every hair style, mood and accessory without throwing, and leaves the context as it found it", () => {
    for (const person of people) {
      for (const mood of moods) {
        const { ctx, calls } = fakeContext();
        expect(() => bust(ctx, 54, 146, 1.2, person, 0, mood)).not.toThrow();
        expect(count(calls, "save")).toBe(1);
        expect(count(calls, "restore")).toBe(1);
        expect(calls[0]).toBe("save");
        expect(calls[calls.length - 1]).toBe("restore");
        expect(count(calls, "fill")).toBeGreaterThan(3);
        expect(count(calls, "stroke")).toBeGreaterThanOrEqual(2);
      }
    }
  });

  it("blinks: at a blink instant the eyes are two bars, otherwise two ellipses with a highlight", () => {
    const person = mk(0);
    // seed 0: blink when floor(t / 160) % 29 === 0, so t = 0 blinks and t = 160 does not.
    const open = fakeContext();
    bust(open.ctx, 54, 146, 1.2, person, 160);
    const shut = fakeContext();
    bust(shut.ctx, 54, 146, 1.2, person, 0);
    expect(count(open.calls, "ellipse")).toBe(count(shut.calls, "ellipse") + 2);
    expect(count(shut.calls, "fillRect")).toBe(count(open.calls, "fillRect"));
  });

  it("the mouth is an arc for a smile or a grin and a line when flat", () => {
    const smile = fakeContext();
    bust(smile.ctx, 0, 0, 1, mk(2), 160, "smile");
    const flat = fakeContext();
    bust(flat.ctx, 0, 0, 1, mk(2), 160, "flat");
    expect(count(smile.calls, "arc")).toBe(count(flat.calls, "arc") + 1);
    expect(count(flat.calls, "lineTo")).toBe(count(smile.calls, "lineTo") + 1);
  });

  it("roundRect is one closed path of four corners", () => {
    const { ctx, calls } = fakeContext();
    roundRect(ctx, 0, 0, 10, 10, 2);
    expect(calls).toEqual(["beginPath", "moveTo", "arcTo", "arcTo", "arcTo", "arcTo", "closePath"]);
  });
});
