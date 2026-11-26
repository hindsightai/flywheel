import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { EnvironmentConfigField } from "@hindsight-os/shared";
import { environmentCapabilities } from "@test/fixtures";
import { selectOption } from "@test/helpers";
import { EnvironmentConfigForm } from "../../../src/components/environments/environment-config-form";

/**
 * The form is the provider's, not ours. Every assertion below is about that one sentence: the controls come from
 * the declaration, their words come from the declaration, and the only thing this codebase decides is how a
 * credential is offered — as the vault's keys, never as a box to type a secret into.
 */
const modalFields = environmentCapabilities().providers[1]!.configFields;
const noop = () => {};

describe("a provider's config form", () => {
  it("renders one control per declared field, labelled by the provider, and nothing it did not declare", () => {
    render(<EnvironmentConfigForm fields={modalFields} value={{}} onChange={noop} secretKeys={[]} />);
    for (const label of ["App", "Image", "Token ID", "Token secret"]) expect(screen.getByLabelText(label)).toBeInTheDocument();
    expect(screen.getAllByRole("textbox").length + screen.getAllByRole("combobox").length).toBe(modalFields.length);
  });

  it("prefills a default so the common case is one click", () => {
    render(<EnvironmentConfigForm fields={modalFields} value={{}} onChange={noop} secretKeys={[]} />);
    expect(screen.getByLabelText("Image")).toHaveValue("node:24");
  });

  it("a credential field offers the keys the vault already has, and `Paste a new one` as the last option", async () => {
    render(<EnvironmentConfigForm fields={modalFields} value={{}} onChange={noop} secretKeys={["MODAL_TOKEN_ID"]} />);
    await userEvent.click(screen.getByLabelText("Token ID"));
    const options = await screen.findAllByRole("option");
    expect(options.map((option) => option.textContent)).toEqual(["MODAL_TOKEN_ID", "Paste a new one"]);
    await userEvent.click(options[0]!);
    // The trigger is a button, so what it *shows* is the assertion jsdom can make; `toHaveValue` needs an input.
    expect(screen.getByLabelText("Token ID")).toHaveTextContent("MODAL_TOKEN_ID");
  });

  it("pasting a value never puts it in the config the form emits", async () => {
    const onChange = jest.fn(); // apps/web runs Jest; `vi` does not exist here
    render(<EnvironmentConfigForm fields={modalFields} value={{}} onChange={onChange} secretKeys={[]} />);
    await selectOption("Token ID", "Paste a new one");
    await userEvent.type(screen.getByLabelText("New value for Token ID"), "ak-live-secret");
    // The form emits the derived key plus the pending value in a separate bag the dialog stores first.
    expect(JSON.stringify(onChange.mock.calls.at(-1)![0])).not.toContain("ak-live-secret");
    expect(onChange.mock.calls.at(-1)![0]).toMatchObject({ tokenId: { secretKey: "MODAL_TOKEN_ID" } });
  });

  it("never asks the operator to name a key", () => {
    render(<EnvironmentConfigForm fields={modalFields} value={{}} onChange={noop} secretKeys={[]} />);
    expect(screen.queryByLabelText(/key name/i)).not.toBeInTheDocument();
  });

  it("shows the provider's hint and nothing we wrote", () => {
    const fields: EnvironmentConfigField[] = [{ key: "x", label: "X", kind: "text", required: false, hint: "The provider's own words." }];
    render(<EnvironmentConfigForm fields={fields} value={{}} onChange={noop} secretKeys={[]} />);
    expect(screen.getByText("The provider's own words.")).toBeInTheDocument();
  });
});
