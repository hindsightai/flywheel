import { createProviderRegistry } from "../../src/environments/registry";

/**
 * A declaration is a promise with a test behind it. These run over **every registered provider**, so a provider
 * added later inherits them the moment its line joins `createProviderRegistry` — and the limit of the exercise is
 * worth stating, because it is the thing a review caught: `typeof provider.resume === "function"` checks that a
 * method *exists*, which a `resume` that can never answer null would also pass. Two things sit beside it. A
 * declaration is only made when the code behind it can keep it (which is why both real providers declare
 * `reusableLeases: false`), and `destroyOnMissing` turns the one behaviour the reaper branches on into a declared
 * value each provider proves against its own faked transport.
 *
 * **Nothing here may make a call.** The registry is the live one, so a `destroy` against a real provider with an
 * empty config would reach `fetch`, or open a client with empty credentials and hang CI. Every assertion below
 * reads a declaration or calls `validateConfig`, which is pure, synchronous and offline by contract.
 */
const providers = createProviderRegistry({ includeFake: true }).list();

// A `describe.each` over an empty list is vacuously green, so the fact that something is registered is proved
// elsewhere and on purpose: `environments-capabilities.test.ts` asserts the exact provider list the endpoint
// reports, and that list is this registry's.
describe.each(providers.map((p) => [p.key, p] as const))("%s declares what it implements", (_key, provider) => {
  it("implements probe when it declares a probe", () => {
    if (provider.capabilities.savedProbe || provider.capabilities.unsavedProbe) expect(typeof provider.probe).toBe("function");
  });

  it("implements acquire, release, destroy and exec when it declares run execution", () => {
    if (!provider.capabilities.runExecution) return;
    for (const m of ["acquire", "release", "destroy", "exec"] as const) expect(typeof provider[m]).toBe("function");
  });

  it("implements resume if and only if it declares reusable leases", () => {
    expect(typeof provider.resume === "function").toBe(provider.capabilities.reusableLeases);
  });

  it("implements launchBrowser if and only if it declares a browser", () => {
    expect(typeof provider.launchBrowser === "function").toBe(provider.capabilities.browser);
  });

  it("declares nothing P4a has no code for", () => {
    expect([provider.capabilities.interactiveSetup, provider.capabilities.templateCapture, provider.capabilities.templateDelete, provider.capabilities.loginTerminal]).toEqual([
      false,
      false,
      false,
      false,
    ]);
  });

  it("names every secret field with a derived key, so the operator never invents one", () => {
    for (const field of provider.configFields.filter((f) => f.kind === "secret")) {
      expect(field.derivedSecretKey, `${provider.key}.${field.key}`).toMatch(/^[A-Z][A-Z0-9_]*$/);
    }
  });

  it("validateConfig is pure: it reads no network and refuses an empty config with a sentence per problem", () => {
    const result = provider.validateConfig({});
    if (result.ok) return; // a provider with no required field is allowed
    expect(result.errors.length).toBeGreaterThan(0);
    for (const e of result.errors) expect(e).not.toMatch(/undefined|\[object/);
  });

  /**
   * The bound on the Conventions block's one declared exemption. A provider's strings live in the provider and
   * not in `en.json`, which is what makes P4b's six providers a server change — and the price of that is that
   * they may only ever talk about the provider's own configuration. The moment one of them says "run", "task",
   * "agent" or "retries at", it is a sentence about the operator's situation and belongs in `en.json` like
   * everything else. This is the test that notices.
   */
  it("says nothing about a run, a task, an agent or a time — the exemption is for field vocabulary only", () => {
    const strings = [provider.displayName, provider.description, ...provider.configFields.flatMap((f) => [f.label, f.hint ?? "", f.placeholder ?? ""])];
    const errors = provider.validateConfig({});
    if (!errors.ok) strings.push(...errors.errors);
    for (const s of strings) expect(s, `${provider.key}: "${s}"`).not.toMatch(/\b(run|runs|task|tasks|agent|agents|company|retry|retries|minute|hour|yesterday)\b/i);
  });

  it("documents what destroy does with something already gone, rather than leaving the reaper to find out", () => {
    // The reaper calls `destroy` on every row it exists for, and whether a provider resolves or throws on a thing
    // that is already gone decides whether that row ends `released` or spends five attempts ending `failed`. The
    // behaviour differs honestly per provider, so what is asserted here is that each one says which — and the
    // provider's own test file, where the transport is a fake and no call leaves the machine, proves it.
    expect(provider.destroyOnMissing).toMatch(/^(resolves|throws)$/);
  });
});
