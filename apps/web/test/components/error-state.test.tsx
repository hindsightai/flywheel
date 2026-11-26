import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ApiClientError } from "@/lib/api/client";
import { renderWithProviders } from "@test/render";
import { ErrorState } from "../../src/components/error-state";

describe("ErrorState", () => {
  it("shows the server's message and retries", async () => {
    const onRetry = jest.fn();
    renderWithProviders(<ErrorState error={new ApiClientError({ code: "not_found", status: 404, message: "Agent not found" })} onRetry={onRetry} />);
    expect(screen.getByRole("alert")).toHaveTextContent("Agent not found");
    await userEvent.setup().click(screen.getByRole("button", { name: "Try again" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("uses catalog copy for the client-side codes", () => {
    renderWithProviders(<ErrorState error={new ApiClientError({ code: "network", status: 0, message: "The API is unreachable" })} />);
    expect(screen.getByRole("alert")).toHaveTextContent("The API is unreachable. Start it with pnpm dev.");
    expect(screen.queryByRole("button")).toBeNull();
  });
});
