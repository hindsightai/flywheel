import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Composer } from "./composer";

describe("Composer", () => {
  it("sends the trimmed text on Enter and clears once the send resolves", async () => {
    const send = jest.fn(() => Promise.resolve());
    render(<Composer chiefName="Chief" send={send} />);
    const box = screen.getByRole("textbox", { name: "Message Chief" });
    await userEvent.type(box, "  Make it a video channel  {Enter}");
    expect(send).toHaveBeenCalledWith("Make it a video channel");
    await waitFor(() => expect(box).toHaveValue(""));
  });

  it("keeps the words when the send fails", async () => {
    const send = jest.fn(() => Promise.reject(new Error("offline")));
    render(<Composer chiefName="Chief" send={send} />);
    const box = screen.getByRole("textbox", { name: "Message Chief" });
    await userEvent.type(box, "Still here{Enter}");
    expect(send).toHaveBeenCalledWith("Still here");
    await waitFor(() => expect(screen.getByRole("button", { name: "Send" })).toBeEnabled());
    expect(box).toHaveValue("Still here");
  });

  it("Shift+Enter is a new line, not a send; the Send button is off while the box is blank", async () => {
    const send = jest.fn(() => Promise.resolve());
    render(<Composer chiefName="Chief" send={send} />);
    const box = screen.getByRole("textbox", { name: "Message Chief" });
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
    await userEvent.type(box, "one{Shift>}{Enter}{/Shift}two");
    expect(box).toHaveValue("one\ntwo");
    expect(send).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Send" })).toBeEnabled();
  });

  it("is disabled while the Chief is mid-reply", () => {
    render(<Composer chiefName="Chief" disabled send={jest.fn(() => Promise.resolve())} />);
    expect(screen.getByRole("textbox", { name: "Message Chief" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
  });
});
