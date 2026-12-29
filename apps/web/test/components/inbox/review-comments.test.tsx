import { fireEvent, screen, waitFor } from "@testing-library/react";
import { renderWithProviders } from "@test/render";
import { ReviewActions, useReviewFeedback } from "@/components/inbox/review-feedback";
import { InlineDocumentReview } from "@/components/review/inline-document-review";

jest.mock("react-markdown", () => jest.requireActual("react-markdown/actual"));
jest.mock("remark-gfm", () => jest.requireActual("remark-gfm/actual"));

const submit = jest.fn();
function Review() {
  const feedback = useReviewFeedback("scope", "/review", async () => {}, jest.fn());
  return <InlineDocumentReview companyId="org" documentId="report" storageKey="report" revision={3} body="Quarterly sales" onSubmit={submit}
    renderActions={editor => <ReviewActions editor={editor} feedback={feedback} attempt="a" revision="r" role="Editor"
      canApprove canSend disabled={false} approvalDisabled={false} label="Approve for manual delivery" approve={editor.approve} />} />;
}

const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
beforeEach(() => { localStorage.clear(); sessionStorage.clear(); submit.mockReset(); });

it("can send a passage comment without requiring the reviewer to retype it", async () => {
  renderWithProviders(<Review />);
  const text = await screen.findByText("Quarterly sales");
  const range = document.createRange();
  range.selectNodeContents(text.firstChild!);
  window.getSelection()!.removeAllRanges();
  window.getSelection()!.addRange(range);
  fireEvent.mouseUp(text);
  click("Comment");
  fireEvent.change(screen.getByLabelText("Passage comment"), { target: { value: "Check the date." } });
  click("Add comment");
  expect(screen.getByText(/1 unsent comment/)).toBeVisible();
  expect(submit).not.toHaveBeenCalled();
  click("Reply to Editor");
  expect(screen.queryByRole("button", { name: "Approve for manual delivery" })).toBeNull();
  click("Request revision");
  await waitFor(() => expect(submit).toHaveBeenCalledWith(expect.objectContaining({
    outcome: "request_revision", comments: [expect.objectContaining({ body: "Check the date." })],
  })));
});

it("labels the editor as a draft and keeps the delivery effect with the edited decision", async () => {
  renderWithProviders(<Review />);
  await screen.findByText("Quarterly sales");
  click("Edit");
  expect(screen.getByText(/Editing a draft of version 3/)).toBeVisible();
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "Quarterly revenue" } });
  expect(screen.getByRole("button", { name: "Approve edited version" })).toBeVisible();
  expect(screen.getByText("Approve for manual delivery")).toBeVisible();
  expect(screen.getByText("Your edits")).toBeVisible();
  expect(submit).not.toHaveBeenCalled();
});
