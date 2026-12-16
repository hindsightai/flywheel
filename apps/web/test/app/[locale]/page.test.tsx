import { redirect } from "@/i18n/navigation";
import { api, company } from "@test/fixtures";
import { failingFetch, mockFetch } from "@test/mock-fetch";
import HomePage from "../../../src/app/[locale]/page";

const params = Promise.resolve({ locale: "en" });

describe("HomePage", () => {
  it("redirects to the remembered organization when it still exists", async () => {
    globalThis.__hosTestCookies = { "flywheel-last-company": "acme" };
    mockFetch([{ path: api("/companies"), body: { items: [company({ slug: "other" }), company()] } }]);
    await HomePage({ params });
    expect(redirect).toHaveBeenCalledWith({ href: "/c/acme", locale: "en" });
  });

  it("forwards the instance access cookie to the API when web and API run separately", async () => {
    globalThis.__hosTestCookies = { flywheel_access: "session-hash", unrelated: "private" };
    mockFetch([{ path: api("/companies"), body: { items: [company()] } }]);
    await HomePage({ params });
    expect(fetch).toHaveBeenCalledWith(api("/companies"), expect.objectContaining({
      headers: { cookie: "flywheel_access=session-hash" },
    }));
  });

  it("opens the first organization when the cookie names a deleted one", async () => {
    globalThis.__hosTestCookies = { "flywheel-last-company": "gone" };
    mockFetch([{ path: api("/companies"), body: { items: [company()] } }]);
    await HomePage({ params });
    expect(redirect).toHaveBeenCalledWith({ href: "/c/acme", locale: "en" });
  });

  it("keeps the remembered organization when the API is unreachable", async () => {
    globalThis.__hosTestCookies = { "flywheel-last-company": "acme" };
    failingFetch();
    await HomePage({ params });
    expect(redirect).toHaveBeenCalledWith({ href: "/c/acme", locale: "en" });
  });

  it("falls back to the first organization when the cookie is missing or malformed", async () => {
    globalThis.__hosTestCookies = { "flywheel-last-company": "Not A Slug" };
    mockFetch([{ path: api("/companies"), body: { items: [company()] } }]);
    await HomePage({ params });
    expect(redirect).toHaveBeenCalledWith({ href: "/c/acme", locale: "en" });
  });

  /**
   * There is no sign-in, so there is nowhere else to send anybody.
   *
   * The server seeds an organization at boot, so no organization means the API is still coming up. The catalog
   * is the screen that says what this product does, which beats a blank page.
   */
  it("sends a run with no organization to the catalog, and an unreachable API there too", async () => {
    globalThis.__hosTestCookies = {};
    mockFetch([{ path: api("/companies"), body: { items: [] } }]);
    await HomePage({ params });
    expect(redirect).toHaveBeenLastCalledWith({ href: "/catalog", locale: "en" });
    failingFetch();
    await HomePage({ params });
    expect(redirect).toHaveBeenLastCalledWith({ href: "/catalog", locale: "en" });
  });
});
