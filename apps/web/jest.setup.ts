import "@testing-library/jest-dom";
import "@hindsight-os/ui/testing/jsdom-shims";
import mockMessages from "./src/messages/en.json";

type Node = string | { [k: string]: Node };
// Prefixed `mock*` so jest.mock factories may reference them under any transform.
const mockGet = (obj: Node, path: string): Node | undefined =>
  path.split(".").reduce<Node | undefined>((cur, k) => (cur && typeof cur === "object" ? cur[k] : undefined), obj);

const mockBuildT = (ns?: string) => {
  const section = ns ? mockGet(mockMessages as Node, ns) : (mockMessages as Node);
  const t = (key: string, values?: Record<string, string | number>) => {
    let v = mockGet(section as Node, key);
    if (typeof v !== "string") return key;
    for (const [k, val] of Object.entries(values ?? {})) v = v.replace(new RegExp(`\\{${k}\\}`, "g"), String(val));
    return v;
  };
  t.rich = t;
  return t;
};

// Deliberately partial next-intl mock; extend as pages use more of the API.
jest.mock("next-intl", () => ({
  useTranslations: (ns?: string) => mockBuildT(ns),
  useLocale: () => "en",
  NextIntlClientProvider: ({ children }: { children: React.ReactNode }) => children,
  hasLocale: () => true,
}));

// Deliberately partial next-intl mock; extend as pages use more of the API.
jest.mock("next-intl/server", () => ({
  // Accepts both `getTranslations("ns")` and `getTranslations({ locale, namespace })`.
  getTranslations: async (arg?: string | { locale?: string; namespace?: string }) =>
    mockBuildT(typeof arg === "string" ? arg : arg?.namespace),
  setRequestLocale: () => {},
  getLocale: async () => "en",
}));

// One router object per test file, so tests can assert on `useRouter().push`. `mock*` prefix: jest.mock factories may reference it.
const mockRouter = { push: jest.fn(), replace: jest.fn(), back: jest.fn(), prefetch: jest.fn(), refresh: jest.fn() };

jest.mock("@/i18n/navigation", () => ({
  Link: ({ children, href, ...props }: { children: React.ReactNode; href: string }) => {
    const React = require("react");
    return React.createElement("a", { href, ...props }, children);
  },
  redirect: jest.fn(),
  usePathname: () => globalThis.__hosTestPathname ?? "/",
  useRouter: () => mockRouter,
  getPathname: ({ href }: { href: string }) => href,
}));

// Server components read the last-company cookie; a test sets globalThis.__hosTestCookies.
jest.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => {
      const value = globalThis.__hosTestCookies?.[name];
      return value === undefined ? undefined : { name, value };
    },
  }),
}));

// Toasts are asserted, never rendered: component tests mount no Toaster.
jest.mock("sonner", () => ({
  toast: Object.assign(jest.fn(), { success: jest.fn(), error: jest.fn(), info: jest.fn(), warning: jest.fn() }),
  Toaster: () => null,
}));

// Route-handler tests run under `@jest-environment node`, where there is no document or window.
beforeEach(() => {
  globalThis.__hosTestPathname = undefined;
  globalThis.__hosTestCookies = undefined;
  if (typeof document === "undefined") return;
  document.cookie = "hos-last-company=; path=/; max-age=0";
  window.localStorage.clear();
});
