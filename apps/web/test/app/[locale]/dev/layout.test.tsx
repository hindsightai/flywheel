import { notFound } from "next/navigation";
import { isDevelopment } from "@/lib/env";
import DevLayout from "../../../../src/app/[locale]/dev/layout";

jest.mock("next/navigation", () => ({
  notFound: jest.fn(() => {
    throw new Error("NEXT_HTTP_ERROR_FALLBACK;404");
  }),
}));
jest.mock("@/lib/env", () => ({ isDevelopment: jest.fn() }));

describe("DevLayout", () => {
  it("is a 404 outside development", () => {
    (isDevelopment as jest.Mock).mockReturnValue(false);
    expect(() => DevLayout({ children: "showcase" })).toThrow("NEXT_HTTP_ERROR_FALLBACK;404");
    expect(notFound).toHaveBeenCalled();
  });

  it("renders its children in development", () => {
    (isDevelopment as jest.Mock).mockReturnValue(true);
    expect(DevLayout({ children: "showcase" })).toBe("showcase");
    expect(notFound).not.toHaveBeenCalled();
  });
});
