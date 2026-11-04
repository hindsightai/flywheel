import { useQuery } from "@tanstack/react-query";
import { SetupPrompt } from "@hindsight-os/shared";
import { apiFetch } from "./client";
import { queryKeys } from "./keys";

/** The address of the setup page an assistant follows. The server takes it from its own configuration. */
export function useSetupPrompt() {
  return useQuery({ queryKey: queryKeys.setupPrompt, queryFn: ({ signal }) => apiFetch("/setup-prompt", { schema: SetupPrompt, signal }), staleTime: Infinity });
}
