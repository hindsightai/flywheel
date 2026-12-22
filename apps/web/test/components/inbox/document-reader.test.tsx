import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithProviders } from "@test/render";
import { DocumentReader } from "@/components/inbox/document-reader";

it("navigates the live review sections and removes obsolete links during editing", async () => {
  const reader = (editing: boolean) => (
    <DocumentReader title="Research" slug="acme" body="Original" open onOpenChange={() => {}} footer={null}>
      <h2>Controls</h2>
      {editing ? <textarea defaultValue="Changes" /> : <div data-review-body>
        <h2>Research</h2><h3>Method</h3><h3>Findings</h3><h3>Limits</h3>
      </div>}
    </DocumentReader>
  );
  const { rerender } = renderWithProviders(reader(false));
  const nav = within(await screen.findByRole("navigation", { name: "In this document" }));
  expect(nav.getAllByRole("button")).toHaveLength(3);
  const target = screen.getByRole("heading", { name: "Limits" });
  target.scrollIntoView = jest.fn();
  await userEvent.click(nav.getByRole("button", { name: "Limits" }));
  expect(target.scrollIntoView).toHaveBeenCalled();
  rerender(reader(true));
  await waitFor(() => expect(screen.queryByRole("navigation")).toBeNull());
});

it("finds a term inside a section without searching the cover note or changing the reviewed text", async () => {
  renderWithProviders(<DocumentReader title="Report" slug="acme" body="Original" open onOpenChange={() => {}} footer={null}
    coverNote={<p>Pricing question outside the work</p>}>
    <div data-review-body>
      <h2>Options</h2><p>Pricing for <em>annual</em> plans</p>
      <h2>Findings</h2><ul><li>Pricing for monthly plans, pricing for teams</li></ul><h2>Limits</h2>
    </div>
  </DocumentReader>);
  const field = await screen.findByRole("searchbox", { name: "Find in document" });
  const monthly = screen.getByText("Pricing for monthly plans, pricing for teams");
  monthly.scrollIntoView = jest.fn();
  await userEvent.type(field, "PRICING");
  expect(screen.getByRole("status")).toHaveTextContent("1 of 3");
  await userEvent.keyboard("{Enter}");
  expect(monthly.scrollIntoView).toHaveBeenCalled();
  expect(screen.getByRole("status")).toHaveTextContent("2 of 3");
  expect(monthly.textContent).toBe("Pricing for monthly plans, pricing for teams");
  await userEvent.clear(field);
  await userEvent.type(field, "not-found");
  expect(screen.getByRole("status")).toHaveTextContent("No matches");
  await userEvent.keyboard("{Escape}");
  expect(field).toHaveValue("");
  expect(screen.getByRole("dialog")).toBeInTheDocument();
});

it("previews the author's leading conclusion before historical sections", () => {
  renderWithProviders(<DocumentReader title="Transfer" slug="acme" reviewVersion={2}
    body={"# Transfer\n\nThe transfer cleared today.\n\n## History\n\nWe were waiting for the transfer.\n\n## Evidence\n\nTransaction matched."}
    open={false} onOpenChange={() => {}} footer={null} />);
  expect(screen.getByText("The transfer cleared today.")).toBeVisible();
  expect(screen.queryByText("We were waiting for the transfer.")).toBeNull();
});
