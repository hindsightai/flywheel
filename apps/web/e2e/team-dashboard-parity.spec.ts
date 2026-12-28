import { expect, test, type Page } from "@playwright/test";
import path from "node:path";
import { readFileSync } from "node:fs";
import { parse } from "yaml";
import {
  resolveDashboardPreset,
  Solution,
  type DashboardAvailable,
  type FunctionProgress,
  type ProgressMeasure,
} from "@hindsightai/shared";
import { agent, company, ids, me, overview, profile } from "../test/support/fixtures";
import {
  businessFunction,
  deliverable,
  deliverableType,
  functionIds,
  kpiIds,
  measureIds,
  routine,
  teamRoutes,
  videoArtifact,
  workProduct,
} from "../src/components/teams/test-fixtures";
import { publishedOutcome, workProductItem } from "../src/components/work-products/test-fixtures";

// Reference screenshots captured from develop at 3319212d, before the dashboard renderer changed.
const packageRoot = path.resolve(__dirname, "../../../packages/skills-catalog/entries/hindsight/run-a-youtube-channel");
const manifest = parse(readFileSync(path.join(packageRoot, "catalog-entry.yaml"), "utf8"));
const packagedDashboard = Solution.parse(parse(readFileSync(path.join(packageRoot, manifest.definition), "utf8"))).dashboard;
const base = `/api/v1/companies/${ids.company}`;
const functionUrl = `${base}/business-functions/${functionIds.shorts}`;
const date = (day: number) => `2026-11-${String(day).padStart(2, "0")}`;
const points = Array.from({ length: 30 }, (_, i) => ({ day: date(i + 1), value: i === 27 ? null : 130 + i * 7, readings: i === 27 ? 0 : 1 }));
const daily: ProgressMeasure = {
  better: "higher",
  measureId: measureIds.views,
  key: "channel-daily-views",
  name: "Daily channel views",
  from: "YouTube Studio",
  unit: "count",
  target: 400,
  targetBy: null,
  baseline: null,
  baselineAt: null,
  points,
  choices: null,
  lastReadAt: "2026-11-30T15:00:00Z",
};
const perVideo: ProgressMeasure = {
  ...daily,
  key: "video-views",
  measureId: measureIds.engaged,
  name: "Video views",
  points: [],
  metric: {
    kpiId: kpiIds.engaged,
    question: "Views per video",
    subject: "work_product",
    calculation: "latest",
    timezone: "UTC",
    currency: null,
    period: { from: date(1), to: date(30) },
    headline: null,
    coverage: { observed: 0, due: 0, missed: 0, unattributed: 0 },
    status: "no_reading",
    reason: null,
  },
};
const progress: FunctionProgress = {
  businessFunctionId: functionIds.shorts,
  from: date(1),
  to: date(30),
  choice: null,
  measures: [daily, perVideo, { ...daily, measureId: measureIds.watched, key: "subscribers", name: "Subscribers", target: null }],
  northStar: null,
  goals: [],
  hypotheses: [],
  changes: [],
  nextStartsAt: null,
};

async function openChannel(page: Page, empty = false, report: FunctionProgress = progress, draft?: ReturnType<typeof workProductItem>) {
  const available: DashboardAvailable = {
    types: [{ ...deliverableType(), fields: [] }],
    metrics: report.measures.map((m) => ({
      ref: m.metric ? { kind: "kpi", id: m.metric.kpiId } : { kind: "measure", id: m.measureId },
      key: m.key,
      name: m.name,
      unit: m.unit,
      currency: null,
      periodDays: 1,
      timezone: "UTC",
      subject: m.metric?.subject ?? "function",
      typeKey: m.metric?.subject === "work_product" ? "short-video" : null,
      calculation: m.metric?.calculation ?? "latest",
      primary: m.key === daily.key,
    })),
  };

  await page.clock.setFixedTime(new Date("2026-12-01T12:00:00Z"));
  const artifact = videoArtifact();
  const items = Array.from({ length: empty ? 0 : 11 }, (_, n) =>
    workProductItem({
      id: `00000000-0000-4000-8000-${String(n + 1).padStart(12, "0")}`,
      title: `Channel release ${11 - n}`,
      sentOutAt: `${date(30 - n)}T10:00:00Z`,
      outcome: publishedOutcome(`${date(30 - n)}T10:00:00Z`),
      preview: n === 0 ? { title: "Latest release", by: null, text: "", mediaArtifactId: artifact.id } : null,
    }),
  );
  if (draft) items.unshift(draft);
  // The pinned dashboard validates these nullable fields before rendering the team.
  const referenceRows = test.info().project.metadata.historicalDashboard ? {
    tasks: [deliverable(), workProduct()].map(task => ({ ...task, projectId: null })),
    agents: [{ ...agent(), hiredForProjectId: null }],
    routines: [{ ...routine(), projectId: null, projectName: null }],
  } : {};
  const routes = [
    { path: "/api/v1/companies/by-slug/acme", body: company() },
    { path: "/api/v1/companies", body: { items: [company()] } },
    { path: "/api/v1/me", body: me() },
    { path: "/api/v1/me/profile", body: profile() },
    { path: `${base}/overview`, body: overview() },
    { path: `${base}/runs/live`, body: { items: [] } },
    { path: `${base}/artifacts/${artifact.id}`, body: artifact },
    ...teamRoutes({
      ...referenceRows,
      functions: [businessFunction({ deliverableTypes: [deliverableType({ deliverableMedia: "video" })] })],
      workProducts: items,
    }),
  ];
  await page.route("**/api/v1/**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === artifact.asset?.url) {
      return route.fulfill({ path: path.join(__dirname, "fixtures/inbox-original.mp4"), contentType: "video/mp4" });
    }
    if (url.pathname === functionUrl + "/progress") {
      const scoped = url.searchParams.has("workProductId");
      return route.fulfill({
        json: scoped
          ? {
              ...progress,
              measures: [{ ...perVideo, metric: { ...perVideo.metric, headline: { day: date(30), value: 3098 }, status: "observed" } }],
            }
          : report,
      });
    }
    if (url.pathname === functionUrl + "/dashboard-lifecycle")
      return route.fulfill({
        json: {
          businessFunctionId: functionIds.shorts,
          phase: "ongoing",
          lead: null,
          currentTask: null,
          firstDelivery: null,
          steps: [],
          findings: [],
          requests: [],
          startedWork: null,
          plan: { documentId: null, taskIdentifier: null, status: "accepted", acceptedAt: "2026-11-01T00:00:00Z" },
        },
      });
    if (url.pathname === functionUrl + "/dashboard-layout") {
      return route.fulfill({
        json: { revision: 0, issues: [], available, definition: resolveDashboardPreset(available, packagedDashboard) },
      });
    }
    if (url.pathname === base + "/work-products" && url.searchParams.has("typeId")) {
      const offset = Number(url.searchParams.get("offset") ?? 0);
      const limit = Number(url.searchParams.get("limit") ?? 100);
      return route.fulfill({ json: { items: items.slice(offset, offset + limit) } });
    }
    const name = url.pathname + url.search;
    const found = routes.find((r) => (typeof r.path === "string" ? r.path === name : r.path.test(name)));
    if (!found) return route.fulfill({ status: 404, json: { error: { code: "not_found", message: "No fixture for this endpoint" } } });
    const body = typeof found.body === "function" ? found.body(null, name) : found.body;
    return route.fulfill({ json: body });
  });
  await page.goto("/c/acme/teams/video-production");
  await expect(page.getByRole("heading", { name: "Daily views" })).toBeVisible();
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
}

async function snapshot(page: Page, name: string) {
  const file = name + ".png";
  const linux = process.platform === "linux";
  // The native player's compositor can paint its fractional bottom edge on either row.
  // Align its measured box to device pixels for both Linux captures, keeping the controls visible.
  let alignment;
  if (linux) {
    const video = page.getByTestId("deliverable-video");
    const rect = await video.count() ? await video.boundingBox() : null;
    if (rect) {
      // toHaveScreenshot accepts static stylePath files. This rule depends on the current layout.
      alignment = await page.addStyleTag({ content: `[data-testid="deliverable-video"] {
        width: ${Math.round(rect.width)}px !important;
        height: ${Math.round(rect.height)}px !important;
        translate: ${Math.round(rect.x) - rect.x}px ${Math.round(rect.y) - rect.y}px;
      }` });
    }
  }
  const capture = { fullPage: true, animations: "disabled" } as const;
  try {
    // Linux captures vary at a handful of background and antialiased edge pixels.
    // Cap their count at zero color tolerance, then reject perceptible changes using Playwright’s default threshold.
    await expect(page).toHaveScreenshot(file, { ...capture, threshold: 0, maxDiffPixels: linux ? 8 : 0 });
    if (linux) await expect(page).toHaveScreenshot(file, { ...capture, threshold: 0.2, maxDiffPixels: 0 });
  } finally {
    await alignment?.evaluate((style) => { style.parentNode?.removeChild(style); });
  }
}

for (const [size, width] of [
  ["desktop", 1280],
  ["mobile", 390],
] as const) {
  test.describe(size, () => {
    test.use({ viewport: { width, height: 800 }, locale: "en-US", timezoneId: "UTC", colorScheme: "light", reducedMotion: "reduce" });
    test("channel dashboard retains its layout and controls", { tag: "@dashboard-reference" }, async ({ page }) => {
      await openChannel(page);
      const period = page.getByRole("combobox", { name: /period/i });
      await expect(period).toHaveValue("30");
      const video = page.getByTestId("deliverable-video");
      await expect(video).toHaveJSProperty("controls", true);
      await expect.poll(() => video.evaluate((v) => (v as HTMLVideoElement).readyState)).toBeGreaterThan(0);
      await snapshot(page, size + "-overview");
      await period.selectOption("7");
      await page.getByText("View daily readings", { exact: true }).click();
      await expect(page.getByRole("row")).toHaveCount(7);
      await snapshot(page, size + "-week-readings");
      const published = page.getByRole("tab", { name: "Published videos" });
      await page.getByRole("tab", { name: "Channel overview" }).focus();
      await page.keyboard.press("ArrowRight");
      await expect(published).toBeFocused();
      await published.click();
      await expect(page.getByRole("rowheader")).toHaveCount(10);
      await expect(page.getByRole("cell", { name: "3,098" })).toHaveCount(10);
      await snapshot(page, size + "-published");
      await page.getByRole("button", { name: "Next" }).click();
      await expect(page.getByRole("rowheader")).toHaveCount(1);
      await expect(page.getByRole("rowheader")).toHaveText("Channel release 1");
      await expect(page.getByRole("cell", { name: "3,098" })).toHaveCount(1);
      await expect(page.getByRole("button", { name: "Next" })).toBeDisabled();
      await snapshot(page, size + "-last-page");
    });
    test("a long script before rendering stays within the portrait preview", async ({ page }) => {
      const draft = workProductItem({ preview: { title: "Draft", text: "# Crane script v12\n\n" + "Internal revision notes. ".repeat(90), by: null, mediaArtifactId: null } });
      await openChannel(page, false, progress, draft);
      const tile = page.getByRole("link", { name: /Working Crane script v12/ });
      await expect(tile).toBeVisible();
      const bounds = await tile.boundingBox();
      expect(bounds).not.toBeNull();
      expect(Math.abs(bounds!.height - bounds!.width * 16 / 9)).toBeLessThan(2);
      await expect(tile).not.toContainText("Internal revision notes");
    });
    test("deliverable gallery and page footer", { tag: "@dashboard-reference" }, async ({ page }) => {
      await openChannel(page);
      await expect.poll(() => page.getByTestId("deliverable-video").evaluate((v) => (v as HTMLVideoElement).readyState)).toBeGreaterThan(0);
      const gallery = page.getByTestId("team-deliverables");
      await gallery.evaluate((el) => el.scrollIntoView({ block: "start" }));
      await snapshot(page, size + "-gallery");
      await page.locator("main").evaluate((el) => (el.scrollTop = el.scrollHeight));
      await snapshot(page, size + "-gallery-end");
      await page.locator("main").evaluate((el) => (el.scrollTop = 0));
    });
    test("no channel reading in the selected week", { tag: "@dashboard-reference" }, async ({ page }) => {
      const quiet: ProgressMeasure = {
        ...daily,
        points: points.map((p) => (p.day > date(20) ? { ...p, value: null, readings: 0 } : p)),
        metric: {
          ...perVideo.metric!,
          kpiId: kpiIds.views,
          subject: "function",
          timezone: "America/Los_Angeles",
          headline: { day: date(20), value: 263 },
          status: "observed",
        },
      };
      await openChannel(page, true, { ...progress, measures: [quiet, ...progress.measures.slice(1)] });
      await page.getByRole("combobox", { name: /period/i }).selectOption("7");
      await expect(page.getByRole("article").getByText("—", { exact: true })).toBeVisible();
      await snapshot(page, size + "-no-recent-reading");
    });
    test("empty published inventory", { tag: "@dashboard-reference" }, async ({ page }) => {
      await openChannel(page, true);
      await page.getByRole("tab", { name: "Published videos" }).click();
      await expect(page.getByRole("rowheader")).toHaveCount(0);
      await snapshot(page, size + "-empty");
    });
  });
}
