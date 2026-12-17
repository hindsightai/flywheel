import { render, screen } from "@testing-library/react";
import { formatAbsolute, formatRelative, RelativeTime } from "../../src/components/relative-time";

const NOW = Date.parse("2026-10-23T12:00:00Z");

describe("formatRelative", () => {
  it("walks the units: now, minutes, hours, days, then the date", () => {
    expect(formatRelative("2026-10-23T11:59:40Z", NOW)).toBe("now");
    expect(formatRelative("2026-10-23T11:39:00Z", NOW)).toBe("21m");
    expect(formatRelative("2026-10-23T09:00:00Z", NOW)).toBe("3h");
    expect(formatRelative("2026-10-21T12:00:00Z", NOW)).toBe("2d");
    expect(formatRelative("2026-10-12T12:00:00Z", NOW)).toBe("Oct 12");
    expect(formatRelative("2025-10-12T12:00:00Z", NOW)).toBe("Oct 12, 2025");
  });
});

describe("RelativeTime", () => {
  it("renders a time element with the absolute instant as its title", () => {
    jest.useFakeTimers().setSystemTime(NOW);
    render(<RelativeTime at="2026-10-23T11:39:00Z" prefix="stopped" />);
    const el = screen.getByText("stopped 21m");
    expect(el.tagName).toBe("TIME");
    expect(el).toHaveAttribute("dateTime", "2026-10-23T11:39:00Z");
    expect(el).toHaveAttribute("title", formatAbsolute("2026-10-23T11:39:00Z"));
    jest.useRealTimers();
  });

  it("says ago only for relative values", () => {
    jest.useFakeTimers().setSystemTime(NOW);
    const { rerender } = render(<RelativeTime at="2026-10-23T09:00:00Z" ago />);
    expect(screen.getByText("3h ago")).toBeInTheDocument();
    rerender(<RelativeTime at="2026-10-01T09:00:00Z" ago />);
    expect(screen.getByText("Oct 1")).toBeInTheDocument();
    jest.useRealTimers();
  });
});
