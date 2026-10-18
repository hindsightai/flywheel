import { render, screen } from "@testing-library/react";
import { ThemeProvider } from "@/lib/theme-context";
import HomePage from "./page";

describe("HomePage", () => {
  it("renders the product name and the design link", async () => {
    render(<ThemeProvider>{await HomePage({ params: Promise.resolve({ locale: "en" }) })}</ThemeProvider>);
    expect(screen.getByRole("heading", { name: "Hindsight OS" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open the design showcase" })).toHaveAttribute("href", "/dev/design");
  });
});
