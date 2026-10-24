import { act, renderHook } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { api, ids, keyResult } from "@/test/fixtures";
import { mockFetch } from "@/test/mock-fetch";
import { usePatchKeyResult } from "./key-results";
import { queryKeys } from "./keys";

const base = api(`/companies/${ids.company}`);

describe("key results api", () => {
  it("patches one key result and refreshes the Chief's board and the goal it belongs to", async () => {
    const calls = mockFetch([{ method: "PATCH", path: `${base}/key-results/${ids.keyResult1}`, body: keyResult({ target: 800 }) }]);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const invalidate = jest.spyOn(client, "invalidateQueries");
    const wrapper = ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
    const { result } = renderHook(() => usePatchKeyResult(ids.company), { wrapper });
    await act(async () => {
      await expect(result.current.mutateAsync({ keyResultId: ids.keyResult1, patch: { target: 800 } })).resolves.toMatchObject({ target: 800 });
    });
    expect(calls).toEqual([{ method: "PATCH", url: `${base}/key-results/${ids.keyResult1}`, body: { target: 800 } }]);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: queryKeys.chief(ids.company) });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: queryKeys.goals(ids.company) });
  });
});
