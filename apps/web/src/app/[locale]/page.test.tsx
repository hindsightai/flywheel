import { redirect } from "@/i18n/navigation";
import { api, company } from "@/test/fixtures";
import { failingFetch, mockFetch } from "@/test/mock-fetch";
import HomePage from "./page";

const params = Promise.resolve({ locale: "en" });

describe("HomePage", () => {
  it("redirects to the remembered company without calling the API", async () => {
    globalThis.__hosTestCookies = { "hos-last-company": "acme" };
    failingFetch();
    await HomePage({ params });
    expect(redirect).toHaveBeenCalledWith({ href: "/c/acme/overview", locale: "en" });
  });

  it("falls back to the first company when the cookie is missing or malformed", async () => {
    globalThis.__hosTestCookies = { "hos-last-company": "Not A Slug" };
    mockFetch([{ path: api("/companies"), body: { items: [company()] } }]);
    await HomePage({ params });
    expect(redirect).toHaveBeenCalledWith({ href: "/c/acme/overview", locale: "en" });
  });

  it("sends a first run to onboarding, and an unreachable API to the create form", async () => {
    mockFetch([{ path: api("/companies"), body: { items: [] } }]);
    await HomePage({ params });
    expect(redirect).toHaveBeenLastCalledWith({ href: "/onboarding", locale: "en" });
    failingFetch();
    await HomePage({ params });
    expect(redirect).toHaveBeenLastCalledWith({ href: "/companies/new", locale: "en" });
  });
});
