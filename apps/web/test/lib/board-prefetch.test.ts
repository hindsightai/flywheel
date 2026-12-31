/** @jest-environment node */
import type { TaskBoardItem } from "@hindsightai/shared";
import { company, task } from "@test/fixtures";
import { team } from "@/components/teams/test-fixtures";
import { mockFetch } from "@test/mock-fetch";
import { initialBoardCards, prefetchBoard, type BoardSeed } from "@/lib/board-prefetch";

const at = Date.parse("2026-11-01T19:00:00Z");
const since = "2026-11-01T06:00:00.000Z"; // Denver midnight before the fall-back transition.
const before = "2026-11-01T05:59:59.999Z";
const card = (values: Partial<TaskBoardItem>): TaskBoardItem => ({
  ...task(), workProduct: null, waitsOnPerson: false, goal: null, ...values,
});
const seed: BoardSeed = {
  at, since: before, companyId: "one", teamId: "custom",
  items: [card({ status: "done", completedAt: before }), card({ status: "cancelled", updatedAt: since }), card({ status: "in_progress" })],
};

beforeEach(() => jest.spyOn(Date, "now").mockReturnValue(at + 100));
afterEach(() => jest.restoreAllMocks());

it("keeps active work and applies the browser's inclusive local midnight to closed cards", () => {
  expect(initialBoardCards(seed, "one", "custom", since)).toEqual(seed.items.slice(1));
});

it("refetches for another team, organization, day, or stale or incomplete snapshot", () => {
  expect(initialBoardCards(seed, "other", "custom", since)).toBeUndefined();
  expect(initialBoardCards(seed, "one", "other", since)).toBeUndefined();
  expect(initialBoardCards(seed, "one", "custom", "2026-10-31T00:00:00.000Z")).toBeUndefined();
  expect(initialBoardCards(seed, "one", "custom", "2026-11-02T00:00:00.000Z")).toBeUndefined();
  expect(initialBoardCards(undefined, "one", "custom", since)).toBeUndefined();
  jest.spyOn(Date, "now").mockReturnValue(at + 31_000);
  expect(initialBoardCards(seed, "one", "custom", since)).toBeUndefined();
});

it("leaves paginated boards to the client and carries the same identity through each read", async () => {
  const custom = team({ slug: "custom" });
  const identity = { cookie: "test-session=one", "x-forwarded-for": "unknown" };
  mockFetch([
    { path: /\/companies\/by-slug\/example$/, body: company() },
    { path: /\/teams$/, body: { items: [custom] } },
    { path: /\/business-functions$/, body: { items: [] } },
    { path: /\/tasks\/board\?/, body: { items: [], nextCursor: "another-page" } },
  ]);
  const result = await prefetchBoard("example", "custom", identity);
  expect(result.seed).toBeUndefined();
  expect(result.teams.items).toEqual([custom]);
  expect(global.fetch).toHaveBeenCalledTimes(4);
  for (const [, options] of jest.mocked(global.fetch).mock.calls) expect(options?.headers).toBe(identity);
});
