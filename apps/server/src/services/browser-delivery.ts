import { createHash } from "node:crypto";
import { ConflictError } from "../errors";
import type { BrowserDelivery } from "./delivery-calls";
import type { LocalBrowserSession, PageSnapshot } from "./browser-local";

function control(page: PageSnapshot, role: string, label: string) {
  const prefix = `- ${role} "${label}"`;
  const refs = page.tree.split("\n").map(line => line.trim()).filter(line => line.startsWith(prefix + " ") && !line.includes("(disabled)"))
    .flatMap(line => /\[ref=(e\d+)\]/.exec(line)?.slice(1) ?? []);
  if (refs.length !== 1) throw new ConflictError(`The configured delivery control “${label}” could not be identified uniquely.`);
  return refs[0]!;
}

/** Only the configured form and submit control receive input. Reconciliation uses navigation and observations. */
export async function browserDelivery(page: Pick<LocalBrowserSession, "navigate" | "type" | "click" | "readField">, input: BrowserDelivery, lookup: boolean) {
  const { form, body, scope, operationKey } = input;
  const origin = new URL(form.formUrl).origin;
  function sameOrigin(s: PageSnapshot) {
    if (URL.parse(s.url)?.origin !== origin) throw new ConflictError("The browser left the configured destination.");
    return s;
  }
  let saved: PageSnapshot;
  if (lookup && input.knownRemoteUrl) {
    saved = sameOrigin(await page.navigate(input.knownRemoteUrl));
  } else if (lookup) {
    if (!form.lookupUrl || !form.operationKeyField || !form.savedKeySelector) return null;
    const url = new URL(form.lookupUrl);
    if (url.origin !== origin) return null;
    url.searchParams.set("operationKey", operationKey);
    saved = sameOrigin(await page.navigate(url.href));
  } else {
    let formPage = sameOrigin(await page.navigate(form.formUrl));
    if (new URL(formPage.url).pathname !== new URL(form.formUrl).pathname || await page.readField(form.accountSelector, origin) !== form.accountMarker)
      throw new ConflictError("The browser could not verify the configured form and account.");
    formPage = sameOrigin(await page.type(body, { clear: true, ref: control(formPage, "textbox", form.bodyField) }));
    if (form.operationKeyField) formPage = sameOrigin(await page.type(operationKey, { clear: true, ref: control(formPage, "textbox", form.operationKeyField) }));
    saved = sameOrigin(await page.click({ ref: control(formPage, "button", form.submitButton) }));
  }
  const url = new URL(saved.url);
  if (!url.pathname.startsWith(form.receiptPathPrefix) || !url.pathname.slice(form.receiptPathPrefix.length) || url.href === form.formUrl) return null;
  // Reread the provider's saved object after navigation. A title or unsaved form value is insufficient.
  const confirmed = sameOrigin(await page.navigate(url.href));
  if (confirmed.url !== saved.url) return null;
  if (input.knownRemoteUrl && confirmed.url !== input.knownRemoteUrl) return null;
  const [account, status, content] = await Promise.all([form.accountSelector, form.statusSelector, form.savedBodySelector].map(s => page.readField(s, origin)));
  if (account !== form.accountMarker || status !== form.statusMarker || !body.trim() || content !== body) return null;
  if (lookup && !input.knownRemoteUrl && (!form.savedKeySelector || await page.readField(form.savedKeySelector, origin) !== operationKey)) return null;
  const remoteReference = url.origin + url.pathname;
  const fields = { remoteReference, remoteId: url.pathname.slice(form.receiptPathPrefix.length), account: scope.account,
    statusMarker: form.statusMarker, operation: scope.operation };
  const values = Object.fromEntries(Object.entries(form.evidenceFields ?? {}).map(([field, source]) => [field, fields[source]]));
  return { remoteReference, values, operation: scope.operation, destination: scope.destination,
    account: scope.account, operationKey, contentSha256: createHash("sha256").update(body).digest("hex") };
}
