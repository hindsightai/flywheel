"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useEffect, useState, type ReactNode } from "react";
import { listenForHarnessAccountChanges } from "./harness-cache";
import { isApiError } from "@/lib/api/client";

/** A 4xx or a body that fails the schema will not change on retry; a network blip or 5xx gets one more attempt. */
export function shouldRetry(failureCount: number, error: unknown): boolean {
  if (isApiError(error) && (error.code === "unexpected_response" || (error.status >= 400 && error.status < 500))) return false;
  return failureCount < 1;
}

export function QueryProvider({ children }: { children: ReactNode }) {
  const [client] = useState(
    () => new QueryClient({ defaultOptions: { queries: { staleTime: 30_000, refetchOnWindowFocus: false, retry: shouldRetry }, mutations: { retry: false } } }),
  );
  useEffect(() => listenForHarnessAccountChanges(client), [client]);
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}
