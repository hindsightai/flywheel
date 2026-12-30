import { act, screen, within } from "@testing-library/react";
import { harness, harnessList, ids } from "@test/fixtures";
import { failingFetch, mockFetch } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { listenForHarnessAccountChanges } from "@/lib/harness-cache";
import { queryKeys } from "@/lib/api/keys";
import { useHarnesses } from "@/lib/api/harnesses";

function Choices({ name }: { name: string }) {
  const query = useHarnesses(ids.company);
  return <section aria-label={name}>{query.data?.items[0]?.models.map(m => m.id).join(",") ?? (query.error ? "Unavailable" : "Checking")}</section>;
}

function Picker({ visit }: { visit: number }) {
  // The page's existing harness label keeps the company query observed between picker visits.
  return <><Choices name="Existing view" /><Choices key={visit} name="Picker" /></>;
}

it("validates membership and account scope on each picker visit, including while offline", async () => {
  const serve = (id: string) => mockFetch([{ path: /instance\/harnesses/, body: harnessList([harness({ models: [{ id, detail: "" }] })]) }]);
  serve("account-a-only");
  const { rerender } = renderWithProviders(<Picker visit={0} />);
  const picker = () => within(screen.getByRole("region", { name: "Picker" }));
  expect(await picker().findByText("account-a-only")).toBeVisible();
  failingFetch();
  rerender(<Picker visit={1} />);
  expect(picker().getByText("Checking")).toBeVisible();
  expect(await picker().findByText("Unavailable")).toBeVisible();
  expect(picker().queryByText("account-a-only")).toBeNull();
  serve("account-b-only");
  rerender(<Picker visit={2} />);
  expect(await picker().findByText("account-b-only")).toBeVisible();
  expect(screen.queryByText("account-a-only")).toBeNull();
});

it("clears choices in an open picker when another tab changes accounts during a read", async () => {
  const response = (id: string) => harnessList([harness({ models: [{ id, detail: "" }] })]);
  const route = /instance\/harnesses/;
  mockFetch([{ path: route, body: response("old-account") }]);
  const { client } = renderWithProviders(<Choices name="Picker" />);
  expect(await screen.findByText("old-account")).toBeVisible();
  const otherTab = new EventTarget();
  const original = globalThis.BroadcastChannel;
  Object.defineProperty(globalThis, "BroadcastChannel", { configurable: true, value: jest.fn(() => otherTab) });
  const stop = listenForHarnessAccountChanges(client);
  try {
    let finishOld!: (value: ReturnType<typeof response>) => void;
    mockFetch([{ path: route, body: new Promise(resolve => { finishOld = resolve; }) }]);
    const pending = client.refetchQueries({ queryKey: queryKeys.harnesses(ids.company) });
    let finishNew!: (value: ReturnType<typeof response>) => void;
    mockFetch([{ path: route, body: new Promise(resolve => { finishNew = resolve; }) }]);
    act(() => { otherTab.dispatchEvent(new MessageEvent("message", { data: { companyId: ids.company } })); });
    expect(await screen.findByText("Checking")).toBeVisible();
    expect(screen.queryByText("old-account")).toBeNull();
    await act(async () => { finishNew(response("new-account")); });
    expect(await screen.findByText("new-account")).toBeVisible();
    await act(async () => { finishOld(response("superseded")); await pending; });
    expect(screen.getByText("new-account")).toBeVisible();
    expect(screen.queryByText("superseded")).toBeNull();
  } finally {
    stop();
    Object.defineProperty(globalThis, "BroadcastChannel", { configurable: true, value: original });
  }
});
