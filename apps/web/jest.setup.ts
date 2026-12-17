import {randomUUID} from "node:crypto";
import "@testing-library/jest-dom";
import { configure } from "@testing-library/react";
import "@hindsightai/ui/testing/jsdom-shims";
import mockMessages from "./src/messages/en.json";

// CI runs this suite on a busy runner, next to the tests of the other packages. A findBy or a waitFor gave up
// after the default 1 second there, while the same render took under 100 ms on a laptop. This is a slow machine,
// so each async query of Testing Library waits up to 5 seconds. A query that finds its element returns at once.
configure({ asyncUtilTimeout: 5_000 });

type Node = string | { [k: string]: Node };
// Prefixed `mock*` so jest.mock factories may reference them under any transform.
const mockGet = (obj: Node, path: string): Node | undefined =>
  path.split(".").reduce<Node | undefined>((cur, k) => (cur && typeof cur === "object" ? cur[k] : undefined), obj);

/**
 * `{count, plural, =0 {none} one {# comment} other {# comments}}` — the ICU forms the catalogue uses, exact-value
 * arms included.
 *
 * Without this the mock renders the pattern itself, so a test sees a wall of braces while the product renders
 * English. A mock that answers differently from the thing it stands in for is worse than no mock: the first ICU
 * message added to this catalogue was caught only because its test printed the raw pattern, and the next one would
 * have been "fixed" by writing the pattern into the expectation. The `=0` arm was added for the same reason — the
 * tempting fix was to drop `=0` from the message so the mock could cope, which would have changed the product to
 * suit the test.
 */
const mockPlural = (template: string, values: Record<string, string | number>): string =>
  template.replace(/\{(\w+),\s*plural\s*,\s*((?:=?\w+\s*\{[^{}]*\}\s*)+)\}/g, (whole, name: string, arms: string) => {
    const count = values[name];
    if (typeof count !== "number") return whole;
    const branches = new Map<string, string>();
    for (const match of arms.matchAll(/(=?\w+)\s*\{([^{}]*)\}/g)) branches.set(match[1] ?? "", match[2] ?? "");
    const exact = branches.get(`=${count}`);
    const chosen = exact ?? (count === 1 ? branches.get("one") : undefined) ?? branches.get("other") ?? "";
    return chosen.replace(/#/g, String(count));
  });

/**
 * `{both, select, yes { and } other {}}`: the arm named by the value, or `other`. Same reason as `mockPlural`.
 *
 * It runs after `mockPlural`, and neither arm pattern allows a brace inside an arm. So a select nested in a
 * plural arm, or a plural in a select arm, renders raw. Every message that uses select is flat; `setupNeeds` is.
 */
const mockSelect = (template: string, values: Record<string, string | number>): string =>
  template.replace(/\{(\w+),\s*select\s*,\s*((?:\w+\s*\{[^{}]*\}\s*)+)\}/g, (whole, name: string, arms: string) => {
    const value = values[name];
    if (value === undefined) return whole;
    const branches = new Map<string, string>();
    for (const match of arms.matchAll(/(\w+)\s*\{([^{}]*)\}/g)) branches.set(match[1] ?? "", match[2] ?? "");
    return branches.get(String(value)) ?? branches.get("other") ?? "";
  });

/**
 * Every message key a test asked for that en.json does not have. next-intl renders a missing key as the key
 * itself ("task.tabBrowser" on a tab, "connectors.accounts.blurb.zapier" under a card), which is exactly what a
 * person sees in the product, and a mock that quietly did the same let three of those ship. The check below
 * fails the test that asked instead.
 */
const mockMissingKeys = new Set<string>();

const mockBuildT = (ns?: string) => {
  const section = ns ? mockGet(mockMessages as Node, ns) : (mockMessages as Node);
  const t = (key: string, values?: Record<string, string | number>) => {
    let v = mockGet(section as Node, key);
    if (typeof v !== "string") {
      mockMissingKeys.add(ns ? `${ns}.${key}` : key);
      return key;
    }
    // A plain argument goes in first, so a plural arm can hold one: `{count, plural, one {# {one}} other {# {other}}}`.
    // The pattern `{name}` matches only a plain argument, never the head of `{name, plural, ...}`.
    const fill = (text: string) => Object.entries(values ?? {}).reduce((out, [k, val]) => out.replace(new RegExp(`\\{${k}\\}`, "g"), String(val)), text);
    v = fill(mockSelect(mockPlural(fill(v), values ?? {}), values ?? {}));
    // ICU quoting, as next-intl renders it in the product: '{'date'}' is the literal text {date}, '' is one apostrophe.
    v = v.replace(/'\{'/g, "{").replace(/'\}'/g, "}").replace(/''/g, "'");
    return v;
  };
  // A tag in the message calls the function of the same name with the text inside it, as next-intl does.
  t.rich = (key: string, values?: Record<string, unknown>) => {
    const plain = Object.fromEntries(Object.entries(values ?? {}).filter(([, val]) => typeof val !== "function")) as Record<string, string | number>;
    const text = t(key, plain);
    const parts = text.split(/<(\w+)>(.*?)<\/\1>/);
    if (parts.length === 1) return text;
    return parts.map((part, index) => {
      if (index % 3 === 1) {
        const tag = values?.[part];
        return typeof tag === "function" ? (tag as (chunks: string) => unknown)(parts[index + 1] ?? "") : parts[index + 1];
      }
      return index % 3 === 2 ? null : part;
    });
  };
  return t;
};

afterEach(() => {
  if (mockMissingKeys.size === 0) return;
  const missing = [...mockMissingKeys].sort();
  mockMissingKeys.clear();
  throw new Error(`Messages missing from en.json (the product would show the key itself): ${missing.join(", ")}`);
});

// Deliberately partial next-intl mock; extend as pages use more of the API.
jest.mock("next-intl", () => ({
  useNow: () => new Date(),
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

/**
 * `next/navigation`, which a few client components read directly for the path and the query.
 *
 * Mocked rather than left to the real module because `useSearchParams` returns null outside a rendered
 * route, which is every test — and a component that reads the current tab from the URL should be testable
 * by setting the URL, not by mounting a router.
 */
jest.mock("next/navigation", () => ({
  usePathname: () => globalThis.__hosTestPathname ?? "/",
  useSearchParams: () => new URLSearchParams(globalThis.__hosTestSearch ?? ""),
  useRouter: () => mockRouter,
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
  globalThis.__hosTestSearch = undefined;
  globalThis.__hosTestCookies = undefined;
  if (typeof document === "undefined") return;
  document.cookie = "flywheel-last-company=; path=/; max-age=0";
  window.localStorage.clear();
});

// JSDOM lacks the browser delivery-key API.
if(typeof window!=="undefined" && !window.crypto.randomUUID) Object.defineProperty(window.crypto,"randomUUID",{value:randomUUID,configurable:true});
