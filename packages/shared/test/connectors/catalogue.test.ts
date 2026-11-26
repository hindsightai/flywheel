import catalogue from "../../src/connectors/catalogue.json" with { type: "json" };
import { ConnectorDefinition } from "../../src/api/connectors";

const all = (catalogue as { connectors: unknown[] }).connectors.map((entry) => ConnectorDefinition.parse(entry));
const byIdentity = new Map(all.map((entry) => [entry.identity, entry]));

describe("the sign-in page of a tool", () => {
  it("is carried from builtin.json into catalogue.json", () => {
    expect(byIdentity.get("youtube")?.signInUrl).toBe("https://accounts.google.com");
    expect(byIdentity.get("googleanalytics")?.signInUrl).toBe("https://analytics.google.com");
    expect(byIdentity.get("slack")?.signInUrl).toBe("https://slack.com/signin");
  });

  it("gives ChatGPT an identity apart from the OpenAI API", () => {
    const chatgpt = byIdentity.get("chatgpt");
    expect(chatgpt?.name).toBe("ChatGPT");
    expect(chatgpt?.signInUrl).toBe("https://chatgpt.com");
    expect(byIdentity.get("openai")?.signInUrl).toBeNull();
  });

  it("keeps the Composio toolkit of Search Console and Mercury beside their new sign-in pages", () => {
    expect(byIdentity.get("googlesearchconsole")).toMatchObject({ signInUrl: "https://search.google.com/search-console", toolkits: { composio: "google_search_console" } });
    expect(byIdentity.get("mercury")).toMatchObject({ name: "Mercury", signInUrl: "https://app.mercury.com/login", toolkits: { composio: "mercury_mcp" } });
  });

  it("has a sign-in page only where it is an https address", () => {
    for (const entry of all) if (entry.signInUrl !== null) expect(entry.signInUrl, entry.identity).toMatch(/^https:\/\/[^/\s]+/);
  });
});
