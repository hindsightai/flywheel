import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AnnouncementBanner } from "../../src/components/announcement-banner";

describe("AnnouncementBanner", () => {
  it("fires dismiss and cta callbacks", async () => {
    const onDismiss = jest.fn();
    const onCta = jest.fn();
    render(<AnnouncementBanner title="Hindsight unreachable" cta={{ label: "Retry", onClick: onCta }} onDismiss={onDismiss} tone="warning" />);
    expect(screen.getByRole("alert")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    await userEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(onCta).toHaveBeenCalledTimes(1);
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it("uses the gradient strip and status role for brand tone", () => {
    render(<AnnouncementBanner title="New" />);
    expect(screen.getByRole("status").className).toContain("bg-primary-gradient");
  });
});
