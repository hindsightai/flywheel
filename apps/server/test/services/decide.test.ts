import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { decisions } from "@hindsight-os/db";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createCompany } from "../support/fixtures";
import { createTestContext, silentLog, type TestContext } from "../support/harness";
import { CLOSED_THRESHOLD, createDecideService, HOSTED_DECIDE_URL, loadThresholds, type Thresholds } from "../../src/services/decide";
import type { HarnessAsk, HarnessDecider } from "../../src/services/decide-harness";

/** A stand-in for the decision model: it records each body and answers what the test says. */
interface FakeModel {
  url: string;
  bodies: unknown[];
  respond: (res: ServerResponse) => void;
  close(): Promise<void>;
}

async function fakeModel(): Promise<FakeModel> {
  const model: Partial<FakeModel> & { bodies: unknown[] } = { bodies: [], respond: (res) => res.writeHead(500).end() };
  const server: Server = createServer((req: IncomingMessage, res: ServerResponse) => {
    let text = "";
    req.on("data", (chunk: Buffer) => (text += chunk.toString()));
    req.on("end", () => {
      expect(req.url).toBe("/v1/systemone");
      model.bodies.push(JSON.parse(text));
      model.respond!(res);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  model.url = `http://127.0.0.1:${port}`;
  model.close = () => new Promise<void>((resolve) => server.close(() => resolve()));
  return model as FakeModel;
}

const json = (body: unknown) => (res: ServerResponse) => res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(body));
const choice = (answer: string, confidence: number) => json({ answers: { q: { type: "choice", choice: answer, confidence, probabilities: { [answer]: confidence } } } });
const noul = (p: number) => json({ answers: { q: { type: "noul", noul: p } } });

const D1 = { decision: "d1" as const, state: "A comment.", instructions: "Which kind is it?", options: ["setup", "lesson", "one-off", "rule"] };
const D3 = { decision: "d3" as const, state: "A change.", instructions: "Does it remove a lesson of the person?", options: ["yes", "no"] };

describe("the decision model client", () => {
  let ctx: TestContext;
  let model: FakeModel;
  let companyId: string;
  const thresholds: Thresholds = { decisions: { d1: { threshold: 0.8 }, d3: { threshold: 0.8, noulMeans: "no" } } };
  const service = (over: { thresholds?: Thresholds; url?: string; apiKey?: string | undefined; timeoutMs?: number } = {}) =>
    createDecideService({
      db: ctx.db,
      log: silentLog,
      config: { decideUrl: over.url ?? model.url, decideApiKey: "apiKey" in over ? over.apiKey : "test-key", decideMode: "real", decideThresholdsFile: undefined },
      thresholds: over.thresholds ?? thresholds,
      ...(over.timeoutMs === undefined ? {} : { timeoutMs: over.timeoutMs }),
    });

  beforeAll(async () => {
    ctx = await createTestContext();
    model = await fakeModel();
  }, 120_000);
  afterAll(async () => {
    await model?.close();
    await ctx?.close();
  });
  beforeEach(async () => {
    await ctx.reset();
    model.bodies.length = 0;
    companyId = ((await createCompany(ctx)) as { id: string }).id;
  });

  it("sends the shape of the model card, with the options of the call", async () => {
    model.respond = choice("lesson", 0.9);
    await service().decide({ companyId, ...D1 });
    expect(model.bodies[0]).toEqual({
      model: "hs-decide-1-flash",
      state: "A comment.",
      questions: { q: { type: "choice", instructions: "Which kind is it?", criteria: { setup: null, lesson: null, "one-off": null, rule: null } } },
    });
    model.respond = noul(0.1);
    await service().decide({ companyId, ...D3 });
    expect(model.bodies[1]).toEqual({ model: "hs-decide-1-flash", state: "A change.", questions: { q: { type: "noul", instructions: "Does it remove a lesson of the person?" } } });
  });

  it("decides a choice above its threshold and asks below it", async () => {
    model.respond = choice("lesson", 0.9);
    expect(await service().decide({ companyId, ...D1 })).toEqual({ answer: "lesson", confidence: 0.9, outcome: "decided" });
    model.respond = choice("setup", 0.6);
    expect(await service().decide({ companyId, ...D1 })).toEqual({ answer: "setup", confidence: 0.6, outcome: "asked" });
  });

  it("reads noul in the direction of noulMeans", async () => {
    // noulMeans is "no" for d3 here: a noul of 0.1 is a 0.9 yes.
    model.respond = noul(0.1);
    expect(await service().decide({ companyId, ...D3 })).toEqual({ answer: "yes", confidence: 0.9, outcome: "decided" });
    const yesMeans: Thresholds = { decisions: { d3: { threshold: 0.8, noulMeans: "yes" } } };
    expect(await service({ thresholds: yesMeans }).decide({ companyId, ...D3 })).toEqual({ answer: "no", confidence: 0.9, outcome: "decided" });
  });

  it("asks for a decision with no threshold entry, and the shipped file has none", async () => {
    model.respond = choice("lesson", 0.99);
    expect(await service({ thresholds: { decisions: {} } }).decide({ companyId, ...D1 })).toMatchObject({ outcome: "asked" });
    const shipped = loadThresholds(undefined);
    for (const kind of ["d1", "d2", "d3", "d4", "d5"] as const) expect(shipped.decisions[kind]?.threshold ?? CLOSED_THRESHOLD).toBe(CLOSED_THRESHOLD);
  });

  it("is unreachable on a timeout, a 500, a 400, an answer out of the options, and the hosted URL with no key", async () => {
    model.respond = (res) => setTimeout(() => choice("lesson", 0.9)(res), 500);
    expect(await service({ timeoutMs: 50 }).decide({ companyId, ...D1 })).toEqual({ answer: null, confidence: null, outcome: "unreachable" });
    model.respond = (res) => res.writeHead(500).end();
    expect((await service().decide({ companyId, ...D1 })).outcome).toBe("unreachable");
    model.respond = (res) => res.writeHead(400).end();
    expect((await service().decide({ companyId, ...D1 })).outcome).toBe("unreachable");
    model.respond = choice("something else", 0.99);
    expect((await service().decide({ companyId, ...D1 })).outcome).toBe("unreachable");
    // No call leaves for the hosted model with no key. The fake model sees nothing.
    const before = model.bodies.length;
    expect((await service({ url: HOSTED_DECIDE_URL, apiKey: undefined }).decide({ companyId, ...D1 })).outcome).toBe("unreachable");
    expect(model.bodies.length).toBe(before);
  });

  it("writes no row with record false, and one row with the confidence and the threshold by default", async () => {
    model.respond = choice("lesson", 0.9);
    await service().decide({ companyId, ...D1, record: false });
    expect(await ctx.db.select().from(decisions).where(eq(decisions.companyId, companyId))).toHaveLength(0);
    await service().decide({ companyId, ...D1, subjectRef: "comment:1" });
    const rows = await ctx.db.select().from(decisions).where(eq(decisions.companyId, companyId));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      decision: "d1",
      answer: "lesson",
      confidence: 0.9,
      threshold: 0.8,
      outcome: "decided",
      subjectRef: "comment:1",
      state: { state: "A comment.", instructions: "Which kind is it?", options: D1.options },
      probabilities: { lesson: 0.9 },
    });
  });

  it("answers from the fake map in fake mode, and is unreachable for a decision the map does not hold", async () => {
    const fake = createDecideService({ db: ctx.db, log: silentLog, config: { decideUrl: model.url, decideApiKey: undefined, decideMode: "fake", decideThresholdsFile: undefined }, thresholds });
    expect((await fake.decide({ companyId, ...D1 })).outcome).toBe("unreachable");
    fake.fake.set("d1", { type: "choice", choice: "rule", confidence: 0.95 });
    expect(await fake.decide({ companyId, ...D1 })).toEqual({ answer: "rule", confidence: 0.95, outcome: "decided" });
    expect(model.bodies).toHaveLength(0);
  });

  /** A logger that keeps each warning and error, so a test can read what the service said. */
  const recordingLog = () => {
    const lines: { msg: string; meta: Record<string, unknown> | undefined }[] = [];
    const keep = (msg: string, meta?: Record<string, unknown>) => void lines.push({ msg, meta });
    return { lines, log: { debug() {}, info() {}, warn: keep, error: keep } };
  };

  it("returns the answer as decided and logs the fault when the decision row cannot be written", async () => {
    const { lines, log } = recordingLog();
    const fake = createDecideService({ db: ctx.db, log, config: { decideUrl: model.url, decideApiKey: undefined, decideMode: "fake", decideThresholdsFile: undefined }, thresholds });
    fake.fake.set("d1", { type: "choice", choice: "lesson", confidence: 0.9 });
    // No organization has this id, so the foreign key refuses the row.
    const result = await fake.decide({ companyId: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f50", ...D1 });
    expect(result).toEqual({ answer: "lesson", confidence: 0.9, outcome: "decided" });
    expect(lines.some((line) => line.msg === "a decision row was not written" && line.meta?.decision === "d1")).toBe(true);
  });

  describe("with the harness", () => {
    /** A harness backend that answers what the test says and counts its calls. No CLI starts. */
    const fakeHarness = (answer: HarnessAsk) => {
      const calls: unknown[] = [];
      const harness: HarnessDecider = {
        ask: async (input) => {
          calls.push(input);
          return answer;
        },
      };
      return { calls, harness };
    };
    const lesson: HarnessAsk = { backend: "claude_local", answer: { answer: "lesson", confidence: 0.6 } };
    const withHarness = (harness: HarnessDecider, over: { thresholds?: Thresholds; url?: string; apiKey?: string | undefined; mode?: "real" | "fake" } = {}) =>
      createDecideService({
        db: ctx.db,
        log: silentLog,
        config: { decideUrl: over.url ?? model.url, decideApiKey: "apiKey" in over ? over.apiKey : "test-key", decideMode: over.mode ?? "real", decideThresholdsFile: undefined },
        thresholds: over.thresholds ?? thresholds,
        harness,
      });
    const rowsOf = () => ctx.db.select().from(decisions).where(eq(decisions.companyId, companyId));

    it("asks the decision model first when it is configured and calibrated, and does not run the harness", async () => {
      model.respond = choice("rule", 0.9);
      const h = fakeHarness(lesson);
      expect(await withHarness(h.harness).decide({ companyId, ...D1 })).toEqual({ answer: "rule", confidence: 0.9, outcome: "decided" });
      expect(h.calls).toHaveLength(0);
      expect((await rowsOf())[0]).toMatchObject({ backend: "decide_model", threshold: 0.8 });
    });

    it("asks the harness when the model is not configured, and decides with the open harness threshold", async () => {
      const h = fakeHarness(lesson);
      const service = withHarness(h.harness, { url: HOSTED_DECIDE_URL, apiKey: undefined });
      expect(await service.decide({ companyId, ...D1, subjectRef: "comment:2" })).toEqual({ answer: "lesson", confidence: 0.6, outcome: "decided" });
      expect(h.calls).toHaveLength(1);
      expect(model.bodies).toHaveLength(0);
      expect((await rowsOf())[0]).toMatchObject({ backend: "claude_local", threshold: 0, answer: "lesson", confidence: 0.6, outcome: "decided", probabilities: null, subjectRef: "comment:2" });
    });

    it("asks the harness when the model is unreachable", async () => {
      model.respond = (res) => res.writeHead(500).end();
      const h = fakeHarness(lesson);
      expect(await withHarness(h.harness).decide({ companyId, ...D1 })).toMatchObject({ answer: "lesson", outcome: "decided" });
      expect(model.bodies).toHaveLength(1);
      expect(h.calls).toHaveLength(1);
    });

    it("does not ask a configured model that has no calibration of the decision, and asks the harness", async () => {
      model.respond = choice("rule", 0.99);
      const h = fakeHarness(lesson);
      expect(await withHarness(h.harness, { thresholds: { decisions: {} } }).decide({ companyId, ...D1 })).toMatchObject({ answer: "lesson", outcome: "decided" });
      expect(model.bodies).toHaveLength(0);
    });

    it("asks the person when the harness is unsure or below its calibrated threshold", async () => {
      const unsure = withHarness(fakeHarness({ backend: "codex_local", answer: { unsure: true } }).harness, { url: HOSTED_DECIDE_URL, apiKey: undefined });
      expect(await unsure.decide({ companyId, ...D1 })).toEqual({ answer: null, confidence: null, outcome: "asked" });
      expect((await rowsOf())[0]).toMatchObject({ backend: "codex_local", outcome: "asked" });
      const calibrated: Thresholds = { decisions: { d1: { harness: { threshold: 0.7 } } } };
      const low = withHarness(fakeHarness(lesson).harness, { url: HOSTED_DECIDE_URL, apiKey: undefined, thresholds: calibrated });
      expect(await low.decide({ companyId, ...D1 })).toEqual({ answer: "lesson", confidence: 0.6, outcome: "asked" });
    });

    it("is unreachable with no backend in the row when neither backend answers", async () => {
      const service = withHarness(fakeHarness({ backend: null, answer: null }).harness, { url: HOSTED_DECIDE_URL, apiKey: undefined });
      expect(await service.decide({ companyId, ...D1 })).toEqual({ answer: null, confidence: null, outcome: "unreachable" });
      expect((await rowsOf())[0]).toMatchObject({ backend: null, outcome: "unreachable" });
    });

    it("can decide each decision with a harness, and only the calibrated ones without one or in fake mode", async () => {
      const h = fakeHarness(lesson);
      const real = withHarness(h.harness, { thresholds: { decisions: {} } });
      for (const kind of ["d1", "d2", "d3", "d4", "d5"] as const) expect(real.canDecide(kind)).toBe(true);
      const fake = withHarness(h.harness, { mode: "fake" });
      expect([fake.canDecide("d1"), fake.canDecide("d2")]).toEqual([true, false]);
      const none = service();
      expect([none.canDecide("d1"), none.canDecide("d2")]).toEqual([true, false]);
      // Fake mode never runs the harness, so a test starts no CLI.
      expect((await fake.decide({ companyId, ...D1 })).outcome).toBe("unreachable");
      expect(h.calls).toHaveLength(0);
    });
  });

  it("logs a choice that is not one of the options, with the decision and the choice", async () => {
    const { lines, log } = recordingLog();
    const fake = createDecideService({ db: ctx.db, log, config: { decideUrl: model.url, decideApiKey: undefined, decideMode: "fake", decideThresholdsFile: undefined }, thresholds });
    fake.fake.set("d1", { type: "choice", choice: "something else", confidence: 0.99 });
    expect((await fake.decide({ companyId, ...D1 })).outcome).toBe("unreachable");
    expect(lines).toContainEqual({ msg: "the decision model answered with no option of the question", meta: { decision: "d1", choice: "something else" } });
  });
});
