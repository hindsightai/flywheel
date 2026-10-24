import { TaskKey } from "@hindsight-os/shared";
import { deriveProjectKey } from "./projects";

/**
 * P10b D14: the key a project gets when nobody chose one. The format forbids digits, so every way out of a collision
 * is a letter — which is the whole reason this is a function with its own tests rather than a counter.
 */
const derive = (name: string, taken: readonly string[] = [], companyTaskKey = "ACME") => deriveProjectKey(name, new Set(taken), companyTaskKey);

/** The guarantee every case below also asserts: what comes back is a `TaskKey`, whatever went in. */
const expectKey = (key: string) => {
  expect(TaskKey.safeParse(key).success, key).toBe(true);
  expect(key).toMatch(/^[A-Z]{2,6}$/);
  return key;
};

describe("deriveProjectKey", () => {
  it("takes the initials of a name with two or more words, dropping the connectives that carry none", () => {
    expect(expectKey(derive("Thumbnail and Title Lead"))).toBe("TTL");
    expect(expectKey(derive("Rate of Return"))).toBe("RR");
    expect(expectKey(derive("Subscribers per Week"))).toBe("SPW");
    // Dropping leaves at least one word: "The Fund" is the fund, not `TF`.
    expect(expectKey(derive("The Fund"))).toBe("FUND");
  });

  it("takes the first letters of a single word, and never more than six letters in all", () => {
    expect(expectKey(derive("Subscribers"))).toBe("SUBS");
    expect(expectKey(derive("Ops"))).toBe("OPS");
    // Seven words would be seven initials; the key stops at six.
    expect(expectKey(derive("Make Every Returning Customer Hear Another Nudge Today"))).toBe("MERCHA");
  });

  it("is letters only: accents are folded and digits, punctuation and emoji are dropped", () => {
    expect(expectKey(derive("Rétention Élevée"))).toBe("RE");
    expect(expectKey(derive("growth-engine"))).toBe("GE");
    // The digits are not letters, so they are separators and nothing else: `Q4` is a `Q`.
    expect(expectKey(derive("Q4 Revenue"))).toBe("QR");
    expect(expectKey(derive("Shorts 10x"))).toBe("SX");
  });

  it("walks by letter when the candidate is taken, so a second project from the same name is the next letter", () => {
    expect(expectKey(derive("Subscribers", ["SUBS"]))).toBe("SUBSA");
    expect(expectKey(derive("Subscribers", ["SUBS", "SUBSA"]))).toBe("SUBSB");
    expect(expectKey(derive("Subscribers", ["SUBS", "SUBSA", "SUBSB"]))).toBe("SUBSC");
    expect(expectKey(derive("Thumbnail and Title Lead", ["TTL", "TTLA"]))).toBe("TTLB");
  });

  it("substitutes the last letter once the base is already six letters long, rather than growing to seven", () => {
    const six = "Make Every Returning Customer Hear Nudges"; // six initials: MERCHN
    expect(expectKey(derive(six))).toBe("MERCHN");
    expect(expectKey(derive(six, ["MERCHN"]))).toBe("MERCHA");
    expect(expectKey(derive(six, ["MERCHN", "MERCHA"]))).toBe("MERCHB");
  });

  it("never returns the company's own task key, because the two counters would mint the same identifier", () => {
    // `ACME` is the company task key: the candidate is skipped and the walk gives the next letter.
    expect(expectKey(derive("Acme Co Media Engine", [], "ACME"))).toBe("ACMEA");
    expect(expectKey(derive("Operations", [], "OPER"))).toBe("OPERA");
  });

  it("still yields a valid key for a name with no usable letters, and when a whole walk is exhausted", () => {
    expect(expectKey(derive("2027 — 10x 🚀"))).toBe("AA");
    expect(expectKey(derive("", ["AA", "AB"]))).toBe("AC");
    // Every letter after `SUBS` is taken, so the derivation falls to its deterministic sequence rather than a digit.
    const walked = ["SUBS", ...Array.from({ length: 26 }, (_, i) => `SUBS${String.fromCharCode(65 + i)}`)];
    expect(expectKey(derive("Subscribers", walked))).toBe("AA");
    expect(expectKey(derive("Subscribers", [...walked, "AA"]))).toBe("AB");
  });

  it("refuses rather than inventing a digit when every key in the company is taken", () => {
    const every: string[] = [];
    for (let a = 0; a < 26; a += 1) for (let b = 0; b < 26; b += 1) every.push(`${String.fromCharCode(65 + a)}${String.fromCharCode(65 + b)}`);
    expect(() => derive("X", every)).toThrow(/Every project key/);
  });
});
