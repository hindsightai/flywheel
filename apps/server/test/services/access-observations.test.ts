import { accessObservation } from "../../src/services/access-observations";

const input = { service: "ledger", resourceId: "supplier-12", operation: "read", kind: "read" };
const answer = (observation: unknown) => ({ _meta: { "hindsight-os/access-observation": observation }, structuredContent: { rows: [] } });
it("preserves an empty authorized resource read and discards other result data", () => {
  expect(accessObservation(answer({ ...input, secret: "private" }), "read")).toEqual(input);
});
it("ignores prose, arguments echoed in content, errors and mismatched operation kinds", () => {
  for (const result of [{ content: [input] }, { structuredContent: input }, { ...answer(input), isError: true }, answer({ ...input, operation: "write" })])
    expect(accessObservation(result, "read")).toBeNull();
});
it("accepts a non-mutating permission probe for write access and an existing operation receipt", () => {
  const probe = { ...input, kind: "permission", operation: "write", permissionTool: "supplier__update" };
  expect(accessObservation(answer({ ...probe, allowed: false }), "read")).toBeNull();
  expect(accessObservation(answer(probe), "read")).toBeNull();
  expect(accessObservation(answer({ ...probe, allowed: true }), "read")).toEqual(probe);
  expect(accessObservation(answer(probe), "write")).toBeNull();
  const write = { ...probe, kind: "operation" };
  expect(accessObservation(answer({ ...write, succeeded: false }), "write")).toBeNull();
  expect(accessObservation(answer({ ...write, succeeded: true }), "write")).toEqual(write);
});

it("ties a browser resource read to the saved identity and the canonical page on its authorized origin", async () => {
  const { browserReadObservation } = await import("../../src/services/access-observations");
  const login = { id: "33171227-9d61-41c8-92df-61c923fdc9ed", origins: ["https://studio.example"], status: "signed_in", hasState: true };
  const page = { url: "https://studio.example/ledgers/7", canonical: "https://studio.example/ledgers/7", status: 200 };
  expect(browserReadObservation(login, page)).toMatchObject({ resourceId: page.canonical, operation: "read", identityId: login.id });
  for (const change of [{ status: 403 }, { canonical: "https://wrong.example/ledgers/7" }, { canonical: "" }, { url: "https://wrong.example/ledgers/7" }])
    expect(browserReadObservation(login, { ...page, ...change })).toBeNull();
});

it("records an embedded MCP resource read including empty content, and ignores a discovery link", () => {
  const resource = { uri: "ledger://purchasing/one", text: "" };
  expect(accessObservation({ content: [{ type: "resource", resource }] }, "read", "supplier")).toEqual({
    resourceId: resource.uri, service: "supplier", operation: "read", kind: "read", embeddedResource: true,
  });
  expect(accessObservation({ content: [{ type: "resource_link", uri: resource.uri }] }, "read", "supplier")).toBeNull();
});

it("only accepts a typed scoped denial from a non-mutating probe", () => {
  const read = { ...input, kind: "denied", denial: "resource_permission_required" };
  expect(accessObservation(answer(read), "read")).toEqual(read);
  expect(accessObservation(answer({ ...read, denial: "network_timeout" }), "read")).toBeNull();
  expect(accessObservation(answer({ ...read, kind: "read" }), "read")).toBeNull();
  expect(accessObservation(answer({ ...read, operation: "write" }), "read")).toBeNull();
  expect(accessObservation(answer({ ...read, operation: "write", permissionTool: "ledger__update" }), "write")).toBeNull();
});
