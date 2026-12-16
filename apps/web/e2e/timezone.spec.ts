import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { slugify } from "@hindsightai/shared";

/**
 * An instant belongs on the reader's clock, and this is the only place that can prove it.
 *
 * Times used to be pinned to UTC, so an operator in Denver was told a run would retry at "8:33 PM" when their own
 * clock read 2:33 PM. Node resolves its timezone once at startup, so a jest suite cannot change zones inside itself
 * — an attempt to do so reads as a passing test while proving nothing. Playwright gives each test a real browser
 * with a real zone, which is both a real clock and the real renderer.
 *
 * What is read here is what the product drew. Every rendered time sits in a `<time>` element whose `dateTime` is
 * the stored instant and whose text is `formatDateTime`'s output, so one element carries both halves of the claim:
 * the instant is the same in both zones, and the words are not. Reading the browser's own `Intl` instead would
 * assert that Playwright can set a timezone, which was never in doubt.
 *
 * The other half — that a calendar date must *not* move, because November 1st is November 1st everywhere — is
 * asserted directly against `formatDate` in `src/lib/format.test.ts`. A task's due date is an input on the page
 * rather than formatted text, so this is not the place to look for it.
 */
const apiUrl = `http://localhost:${process.env.FLYWHEEL_E2E_SERVER_PORT ?? "4810"}`;
const stamp = Date.now().toString(36);
const name = `E2E tz ${stamp}`;
const company = { name, slug: slugify(name) };
/** Filled by the Denver test and compared by the Auckland one; the file runs in order on a single worker. */
const seen: { instant?: string; words?: string } = {};

async function json<T>(promise: Promise<{ ok(): boolean; status(): number; json(): Promise<unknown>; text(): Promise<string> }>): Promise<T> {
  const res = await promise;
  if (!res.ok()) throw new Error(`request failed with ${res.status()}: ${await res.text()}`);
  return (await res.json()) as T;
}

async function setUp(request: APIRequestContext): Promise<string> {
  const existing = await request.get(`${apiUrl}/api/v1/companies/by-slug/${company.slug}`);
  const id = existing.ok()
    ? ((await existing.json()) as { id: string }).id
    : (await json<{ id: string }>(request.post(`${apiUrl}/api/v1/companies`, { data: { name: company.name, slug: company.slug, taskKey: "TZ" } }))).id;
  const tasks = await json<{ items: { identifier: string }[] }>(request.get(`${apiUrl}/api/v1/companies/${id}/tasks`));
  if (tasks.items.length > 0) return tasks.items[0]!.identifier;
  const task = await json<{ id: string; identifier: string }>(request.post(`${apiUrl}/api/v1/companies/${id}/tasks`, { data: { title: "A task with a time on it" } }));
  return task.identifier;
}

/** The first rendered time on the task's thread: its `created` activity. */
async function firstRenderedTime(page: Page, identifier: string): Promise<{ instant: string; words: string }> {
  await page.goto(`/c/${company.slug}/tasks/${identifier}`);
  await expect(page.getByRole("heading", { name: "A task with a time on it" })).toBeVisible();
  const stampEl = page.getByRole("list", { name: "Thread" }).locator("time").first();
  await expect(stampEl).toBeVisible();
  const instant = await stampEl.getAttribute("datetime");
  const words = (await stampEl.textContent())?.trim() ?? "";
  expect(instant, "every rendered time carries the stored instant it came from").toBeTruthy();
  expect(words).not.toBe("");
  return { instant: instant!, words };
}

test.describe("a time belongs to the reader", () => {
  test.describe("in Denver, six hours behind UTC", () => {
    test.use({ timezoneId: "America/Denver" });
    test("renders a stored instant on the local clock", async ({ page, request }) => {
      const identifier = await setUp(request);
      const { instant, words } = await firstRenderedTime(page, identifier);
      seen.instant = instant;
      seen.words = words;
    });
  });

  test.describe("in Auckland, thirteen hours ahead of UTC", () => {
    test.use({ timezoneId: "Pacific/Auckland" });
    test("renders the same instant as a different wall clock", async ({ page, request }) => {
      const identifier = await setUp(request);
      const { instant, words } = await firstRenderedTime(page, identifier);
      // The same moment: the element's own `dateTime` has not changed.
      expect(instant).toBe(seen.instant);
      // Different words: nineteen hours apart, so neither the time nor, usually, the date can match. This is the
      // assertion that fails the moment anyone pins the formatter back to a fixed zone.
      expect(words).not.toBe(seen.words);
    });
  });

  test.afterAll(async ({ request }) => {
    const lookup = await request.get(`${apiUrl}/api/v1/companies/by-slug/${company.slug}`);
    if (!lookup.ok()) return;
    const { id } = (await lookup.json()) as { id: string };
    expect.soft([204, 404]).toContain((await request.delete(`${apiUrl}/api/v1/companies/${id}?deleteBank=true`)).status());
  });
});
