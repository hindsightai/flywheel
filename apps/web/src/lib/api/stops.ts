"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Stop, StopList, type StopSetting } from "@hindsight-os/shared";
import { apiFetch } from "./client";
import { useErrorToast } from "./errors";
import { queryKeys } from "./keys";

/**
 * The acts one function waits on a person for, with the record behind each one.
 *
 * One request fills one function's rows: the act, the setting now, how many approvals carried no change, how
 * many times a person asked for one, and where the setting may move.
 */
export function useStops(companyId: string, functionId: string) {
  return useQuery({
    queryKey: queryKeys.stops(companyId, functionId),
    queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/business-functions/${functionId}/stops`, { schema: StopList, signal }),
    enabled: companyId !== "" && functionId !== "",
  });
}

/**
 * A person moves one stop's setting.
 *
 * The server holds the rule: it refuses a loosening the solution never offered, and allows a tightening
 * whatever the solution offered. A refusal arrives as the server's own sentence, which the toast shows.
 */
export function useSetStopSetting(companyId: string, functionId: string) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: ({ actKey, setting }: { actKey: string; setting: StopSetting }) =>
      apiFetch(`/companies/${companyId}/business-functions/${functionId}/stops/${actKey}`, { method: "PUT", body: { setting }, schema: Stop }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: queryKeys.stops(companyId, functionId) }),
    onError: (err) => toastError(err),
  });
}

/**
 * A person answers the offer to loosen one stop.
 *
 * Yes moves the setting to the one the offer named. No leaves the setting and the record where they are. The
 * server reads the offer again before it writes, so an answer to an offer the record no longer earns is refused.
 */
export function useAnswerStopOffer(companyId: string, functionId: string) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: ({ actKey, answer }: { actKey: string; answer: "yes" | "no" }) =>
      apiFetch(`/companies/${companyId}/business-functions/${functionId}/stops/${actKey}/offer`, { method: "POST", body: { answer }, schema: Stop }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: queryKeys.stops(companyId, functionId) }),
    onError: (err) => toastError(err),
  });
}
