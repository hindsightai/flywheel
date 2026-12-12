import { useState } from "react";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HarnessForm, type HarnessConfig } from "@/components/agents/harness-form";
import { renderWithProviders } from "@test/render";

it("shows a saved custom model and lets the agent use a listed model or return to the CLI default", async () => {
  function Form() {
    const [config, setConfig] = useState<HarnessConfig>({ model: "existing-model" });
    return <HarnessForm fields={[{ key: "model", label: "Model", type: "select", options: [{ label: "Listed model", value: "listed" }] }]} value={config} onChange={setConfig} disabled={false} />;
  }
  renderWithProviders(<Form />);
  expect(screen.getByRole("textbox", { name: "Model ID" })).toHaveValue("existing-model");
  const picker = screen.getByRole("combobox", { name: "Model" });
  await userEvent.click(picker);
  await userEvent.click(screen.getByRole("option", { name: "Listed model" }));
  expect(picker).toHaveTextContent("Listed model");
  expect(screen.queryByRole("textbox")).toBeNull();
  await userEvent.click(picker);
  await userEvent.click(screen.getByRole("option", { name: "CLI default" }));
  expect(picker).toHaveTextContent("CLI default");
});
