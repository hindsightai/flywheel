import { fireEvent, render, screen } from "@testing-library/react";
import catalogue from "@hindsight-os/shared/connectors/catalogue.json";
import type { ConnectorDefinition } from "@hindsight-os/shared";
import { ConnectorLogo } from "../../../src/components/connectors/connector-logo";

/**
 * Three states, one tile. The provider's mark, a hand-drawn glyph, and two letters — and the rule that matters
 * is that the third one is reached by anything that goes wrong with the first, because the catalogue holds
 * 1,557 services and only 1,532 marks.
 *
 * The real catalogue is read rather than mocked: "github gets a plate and slack does not" is a claim about the
 * data we actually ship, and asserting it against a fixture would assert nothing.
 */
const entry = (identity: string): ConnectorDefinition => {
  const found = (catalogue as { connectors: ConnectorDefinition[] }).connectors.find((connector) => connector.identity === identity);
  if (!found) throw new Error(`the catalogue no longer has ${identity}`);
  return found;
};

const renderFromCatalogue = (identity: string) => {
  const connector = entry(identity);
  return render(<ConnectorLogo slug={connector.slug} name={connector.name} logo={connector.branding.logo} treatment={connector.branding.treatment} size={32} />);
};

describe("a connector's tile", () => {
  it("draws the provider's own mark when the catalogue has one", () => {
    const { container } = renderFromCatalogue("slack");
    const image = container.querySelector("img");
    expect(image).toHaveAttribute("src", "/brands/slack.svg");
    expect(container.querySelector("[data-connector-logo]")).toHaveAttribute("data-logo-treatment", "none");
  });

  it("asks for a plate behind a near-black mark, which is what keeps it visible in the dark", () => {
    const { container } = renderFromCatalogue("github");
    expect(container.querySelector("[data-connector-logo]")).toHaveAttribute("data-logo-treatment", "plate");
  });

  it("asks for nothing behind a mid-tone mark, because the floor is a floor and not a filter", () => {
    const { container } = renderFromCatalogue("slack");
    expect(container.querySelector("[data-connector-logo]")).toHaveAttribute("data-logo-treatment", "none");
  });

  it("falls back to initials for a connector the catalogue has no mark for", () => {
    const { container } = renderFromCatalogue("anthropic");
    expect(container.querySelector("img")).toBeNull();
    expect(screen.getByText("A")).toBeInTheDocument();
  });

  it("still draws the hand-drawn glyph for a connector with no asset but a known brand", () => {
    const { container } = render(<ConnectorLogo slug="composio" name="Composio" />);
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("svg path")).toBeInTheDocument();
  });

  it("gives an unknown connector its initials rather than an empty square", () => {
    render(<ConnectorLogo slug="some-unknown-service" name="Some Unknown Service" />);
    expect(screen.getByText("SU")).toBeInTheDocument();
  });

  /** A provider can retire an asset between the fetch and the page view. A broken image is not an option. */
  it("drops to the monogram when the mark fails to load, and stops claiming a treatment", () => {
    const { container } = render(<ConnectorLogo slug="github" name="GitHub" logo="/brands/github.svg" treatment="plate" size={32} />);
    fireEvent.error(container.querySelector("img")!);
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("[data-connector-logo]")).not.toHaveAttribute("data-logo-treatment");
    expect(container.querySelector("svg path")).toBeInTheDocument();
  });
});
