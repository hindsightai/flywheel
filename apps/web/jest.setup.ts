import "@testing-library/jest-dom";
import mockMessages from "./src/messages/en.json";

type Node = string | { [k: string]: Node };
// Prefixed `mock*` so jest.mock factories may reference them under any transform.
const mockGet = (obj: Node, path: string): Node | undefined =>
  path.split(".").reduce<Node | undefined>((cur, k) => (cur && typeof cur === "object" ? cur[k] : undefined), obj);

jest.mock("next-intl", () => ({
  useTranslations: (ns?: string) => {
    const section = ns ? mockGet(mockMessages as Node, ns) : (mockMessages as Node);
    const t = (key: string, values?: Record<string, string | number>) => {
      let v = mockGet(section as Node, key);
      if (typeof v !== "string") return key;
      for (const [k, val] of Object.entries(values ?? {})) v = v.replace(new RegExp(`\\{${k}\\}`, "g"), String(val));
      return v;
    };
    t.rich = t;
    return t;
  },
  useLocale: () => "en",
  NextIntlClientProvider: ({ children }: { children: React.ReactNode }) => children,
  hasLocale: () => true,
}));

jest.mock("@/i18n/navigation", () => ({
  Link: ({ children, href, ...props }: { children: React.ReactNode; href: string }) => {
    const React = require("react");
    return React.createElement("a", { href, ...props }, children);
  },
  redirect: jest.fn(),
  usePathname: () => "/",
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn() }),
}));

if (typeof window !== "undefined" && !window.matchMedia) {
  window.matchMedia = (query: string) =>
    ({ matches: false, media: query, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false }) as MediaQueryList;
}
