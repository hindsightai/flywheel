import { redirect } from "@/i18n/navigation";
import { api, company } from "@/test/fixtures";
import { failingFetch, mockFetch } from "@/test/mock-fetch";
import HomePage from "./page";

const params = Promise.resolve({ locale: "en" });

describe("HomePage", () => {
  it("redirects to the remembered organization without calling the API", async () => {
    globalThis.__hosTestCookies = { "hos-last-company": "acme" };
    failingFetch();
    await HomePage({ params });
    expect(redirect).toHaveBeenCalledWith({ href: "/c/acme", locale: "en" });
  });

  it("falls back to the first organization when the cookie is missing or malformed", async () => {
    globalThis.__hosTestCookies = { "hos-last-company": "Not A Slug" };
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
    mockFetch([{ path: api("/companies"), body: { items: [] } }]);
    await HomePage({ params });
    expect(redirect).toHaveBeenLastCalledWith({ href: "/catalog", locale: "en" });
    failingFetch();
    await HomePage({ params });
    expect(redirect).toHaveBeenLastCalledWith({ href: "/catalog", locale: "en" });
  });
});
