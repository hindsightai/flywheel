import { fireEvent, screen, waitFor } from "@testing-library/react";
import { renderWithProviders } from "@test/render";
import { InlineDocumentReview } from "@/components/review/inline-document-review";

jest.mock("react-markdown", () => jest.requireActual("react-markdown/actual"));
jest.mock("remark-gfm", () => jest.requireActual("remark-gfm/actual"));

const props = { storageKey: "review:owner:document", companyId: "company", documentId: "doc", revision: 2, body: "Repeat.\n\nRepeat.", onSubmit: jest.fn() };
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
beforeEach(() => { localStorage.clear(); props.onSubmit.mockReset().mockResolvedValue(undefined); });

test("selecting the second repeated passage in reading mode stores its exact occurrence on submit", async () => {
  const { container } = renderWithProviders(<InlineDocumentReview {...props} />);
  const second = (await screen.findAllByText("Repeat."))[1]!;
  const range = document.createRange();
  range.selectNodeContents(second.firstChild!);
  window.getSelection()!.removeAllRanges();
  window.getSelection()!.addRange(range);
  fireEvent.mouseUp(second);
  click("Comment");
  fireEvent.change(screen.getByLabelText("Passage comment"), { target: { value: "Change the second occurrence." } });
  click("Add comment");
  expect(container.querySelector("aside")).toHaveTextContent("Change the second occurrence.");
  expect(props.onSubmit).not.toHaveBeenCalled();
  click("Request revision");
  await waitFor(() => expect(props.onSubmit).toHaveBeenCalledWith(expect.objectContaining({
    outcome: "request_revision", comments: [expect.objectContaining({ quote: "Repeat.", start: 9, end: 16, source: "original" })],
  })));
});

test("keyboard comments on inserted text survive closing the reader, then approve the edited version", async () => {
  const { unmount } = renderWithProviders(<InlineDocumentReview {...props} />);
  click("Edit");
  const editor = screen.getByLabelText<HTMLTextAreaElement>("Edit document text");
  fireEvent.change(editor, { target: { value: "Repeat.\n\nInserted.", selectionEnd: 18 } });
  editor.setSelectionRange(9, 18);
  fireEvent.keyDown(editor, { altKey: true, key: "m" });
  fireEvent.change(screen.getByLabelText("Passage comment"), { target: { value: "Check this." } });
  unmount();
  renderWithProviders(<InlineDocumentReview {...props} />);
  expect(screen.getByLabelText("Passage comment")).toHaveValue("Check this.");
  click("Add comment");
  click("Approve edited version");
  await waitFor(() => expect(props.onSubmit).toHaveBeenCalledWith(expect.objectContaining({
    outcome: "approve", body: "Repeat.\n\nInserted.", comments: [expect.objectContaining({ source: "draft", quote: "Inserted." })],
  })));
  await waitFor(() => expect(localStorage.length).toBe(0));
});

test("retries the same submission after a network error and keeps the draft on conflict", async () => {
  props.onSubmit.mockRejectedValueOnce(new Error("Network lost")).mockRejectedValueOnce({ status: 409 });
  renderWithProviders(<InlineDocumentReview {...props} />);
  click("Approve version");
  await screen.findByText("The review could not be sent. Try again.");
  click("Approve version");
  await screen.findByText("This review changed. Your draft for version 2 is still here.");
  expect(screen.getByRole("button", { name: "Approve version" })).toBeDisabled();
  expect(props.onSubmit.mock.calls[1]).toEqual(props.onSubmit.mock.calls[0]);
  expect(localStorage.length).toBe(1);
});

test("opens a new revision while keeping the superseded draft available on reopen", async () => {
  const view = renderWithProviders(<InlineDocumentReview {...props} />);
  click("Edit");
  fireEvent.change(screen.getByLabelText("Edit document text"), { target: { value: "My correction." } });
  view.rerender(<InlineDocumentReview {...props} body="New text." revision={3} />);
  expect(screen.getByRole("button", { name: "Approve edited version" })).toBeDisabled();
  click("Keep this draft and open version 3");
  expect(screen.getByText("New text.")).toBeVisible();
  view.unmount();
  renderWithProviders(<InlineDocumentReview {...props} body="New text." revision={3} />);
  fireEvent.click(screen.getByText("Saved draft for version 2"));
  expect(screen.getByText("My correction.")).toBeVisible();
});

test("accepting a reply stays in the draft until the reviewer submits", async () => {
  const { mockFetch } = await import("@test/mock-fetch");
  const id = (n: number) => `11000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  const stamp = "2026-12-10T18:00:00.000Z";
  const ids = [id(1), id(2)];
  const calls = mockFetch([{ path: "/api/v1/companies/company/documents/doc/annotations", body: { items: ids.map((key, i) => ({
    id: key, documentId: id(20), revisionNumber: 1, quote: "Earlier sentence", stale: true, resolvedAt: null,
    createdBy: null, createdAt: stamp, comments: [{ id: id(i + 5), body: "Please check.", author: null, createdAt: stamp, updatedAt: stamp },
      { id: id(i + 7), body: "See the change.", author: null, createdAt: stamp, updatedAt: stamp, responseKind: "addressed", responseRevisionId: id(19) }],
  })) } }]);
  renderWithProviders(<InlineDocumentReview {...props} priorAnnotationIds={ids} previousBody="Earlier text." />);
  const checks = await screen.findAllByRole("checkbox", { name: "Accept response" });
  fireEvent.click(checks[0]!);
  expect(calls.every(c => c.method === "GET")).toBe(true);
  click("Request revision");
  await waitFor(() => expect(props.onSubmit).toHaveBeenCalledWith(expect.objectContaining({ outcome: "request_revision", acceptedAnnotationIds: [ids[0]] })));
});

test("starting a passage comment preserves the rendered document and selected occurrence", async () => {
  const { container } = renderWithProviders(<InlineDocumentReview {...props} />);
  await screen.findAllByText("Repeat.");
  const article = container.querySelector("[data-review-body]");
  click("Comment");
  expect(container.querySelector("[data-review-body]")).toBe(article);
  expect(screen.queryByRole("textbox")).toBeNull();
  const second = screen.getAllByText("Repeat.")[1]!;
  const range = document.createRange();
  range.selectNodeContents(second.firstChild!);
  window.getSelection()!.removeAllRanges();
  window.getSelection()!.addRange(range);
  fireEvent.mouseUp(second);
  expect(screen.getByLabelText("Passage comment")).toBeVisible();
  expect(props.onSubmit).not.toHaveBeenCalled();
});
