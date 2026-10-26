import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Composer } from "./composer";

describe("Composer", () => {
  it("is the game's inline input: the product textarea, placeholder Talk to the Chief, and the Say it button", () => {
    render(<Composer chiefName="Chief" send={jest.fn(() => Promise.resolve())} />);
    expect(screen.getByTestId("composer")).toHaveClass("inlineInput");
    expect(screen.getByRole("textbox", { name: "Message Chief" })).toHaveAttribute("placeholder", "Talk to Chief…");
    expect(screen.getByRole("button", { name: "Say it" })).toBeInTheDocument();
  });

  it("sends the trimmed text on Command and Enter and clears once the send resolves", async () => {
    const send = jest.fn(() => Promise.resolve());
    render(<Composer chiefName="Chief" send={send} />);
    const box = screen.getByRole("textbox", { name: "Message Chief" });
    await userEvent.type(box, "  Make it a video channel  {Meta>}{Enter}{/Meta}");
    expect(send).toHaveBeenCalledWith("Make it a video channel");
    await waitFor(() => expect(box).toHaveValue(""));
  });

  it("keeps the words when the send fails", async () => {
    const send = jest.fn(() => Promise.reject(new Error("offline")));
    render(<Composer chiefName="Chief" send={send} />);
    const box = screen.getByRole("textbox", { name: "Message Chief" });
    await userEvent.type(box, "Still here{Control>}{Enter}{/Control}");
    expect(send).toHaveBeenCalledWith("Still here");
    await waitFor(() => expect(screen.getByRole("button", { name: "Say it" })).toBeEnabled());
    expect(box).toHaveValue("Still here");
  });

  /**
   * The rule this box used to have. A bare Enter sent, so the Boss's second paragraph sent his first one and the
   * rest of what he was writing went nowhere. Here it is a new line, as it is on a task.
   */
  it("a bare Enter is a new line, not a send; Say it is off while the box is blank", async () => {
    const send = jest.fn(() => Promise.resolve());
    render(<Composer chiefName="Chief" send={send} />);
    const box = screen.getByRole("textbox", { name: "Message Chief" });
    expect(screen.getByRole("button", { name: "Say it" })).toBeDisabled();
    await userEvent.type(box, "one{Enter}two{Shift>}{Enter}{/Shift}three");
    expect(box).toHaveValue("one\ntwo\nthree");
    expect(send).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Say it" })).toBeEnabled();
  });

  it("the Say it button sends too", async () => {
    const send = jest.fn(() => Promise.resolve());
    render(<Composer chiefName="Chief" send={send} />);
    await userEvent.type(screen.getByRole("textbox", { name: "Message Chief" }), "By hand");
    await userEvent.click(screen.getByRole("button", { name: "Say it" }));
    expect(send).toHaveBeenCalledWith("By hand");
  });

  it("is disabled while the Chief is mid-reply", () => {
    render(<Composer chiefName="Chief" disabled send={jest.fn(() => Promise.resolve())} />);
    expect(screen.getByRole("textbox", { name: "Message Chief" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Say it" })).toBeDisabled();
  });
});

/**
 * One rule in both composers, and both say it. The two used to disagree and neither said so: the Boss wrote the
 * Chief six paragraphs, the first Enter sent line one, and the rest never appeared. A screen reader is told too.
 */
it("says which key sends, in the same words the task composer uses", () => {
  render(<Composer chiefName="Chief" send={jest.fn(() => Promise.resolve())} />);
  const send = screen.getByRole("button", { name: "Say it" });
  expect(send).toHaveAttribute("title", "Command and Enter send. Enter starts a new line.");
  expect(send).toHaveAttribute("aria-keyshortcuts", "Meta+Enter Control+Enter");
});
