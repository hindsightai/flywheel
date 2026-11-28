"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { LearnedRuleList, RepeatRate, Rule, RuleHolding, RuleList, type RuleChange, type RuleCreateInput, type RuleSetting } from "@hindsight-os/shared";
import { apiFetch } from "./client";
import { useErrorToast } from "./errors";
import { queryKeys } from "./keys";

/**
 * Every write invalidates the whole rules prefix.
 *
 * A change writes a new row and retires the old one. So every list that shows the rule, and its history, changes.
 * The add and change forms show the server's sentence beside the field, so those two do not toast.
 *
 * `replaced` gives the id of the row that the answer replaces. The lists then show the answer before the server
 * sends them again. So the person never reads the old row, and its Change form never opens with the old values.
 */
function useRuleWrite<TArgs, TResult>(
  companyId: string,
  call: (args: TArgs) => Promise<TResult>,
  options: { toast: boolean; onSuccess?: ((result: TResult) => void) | undefined; replaced?: (args: TArgs, result: TResult) => { id: string; by: Rule } },
) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: call,
    onSuccess: (result, args) => {
      const replaced = options.replaced?.(args, result);
      if (replaced) queryClient.setQueriesData<RuleList>({ queryKey: queryKeys.ruleLists(companyId) }, (list) => list && { items: list.items.map((row) => (row.id === replaced.id ? replaced.by : row)) });
      // The mutation's own callback runs after the component that started it unmounts. A callback given to `mutate`
      // does not.
      options.onSuccess?.(result);
      // A drop or a change can release the requests the rule held, and their tasks move on. So every read of the
      // organization is read again. A proposed rule waits on the person, so "Waiting on you" is named too.
      void queryClient.invalidateQueries({ queryKey: queryKeys.company(companyId) });
      for (const queryKey of [queryKeys.waiting(companyId), queryKeys.attention(companyId), queryKeys.sidebarBadges(companyId), queryKeys.improvements(companyId)]) void queryClient.invalidateQueries({ queryKey });
    },
    ...(options.toast ? { onError: (err: unknown) => toastError(err) } : {}),
  });
}

/**
 * The active and proposed rules of one function, with the rules for every team. No function reads every rule.
 *
 * The options alone, so the team page reads one list per function with `useQueries`.
 */
export function rulesQuery(companyId: string, functionId: string | null) {
  return {
    queryKey: queryKeys.rules(companyId, functionId),
    queryFn: ({ signal }: { signal: AbortSignal }) => apiFetch(functionId ? `/companies/${companyId}/rules?businessFunctionId=${functionId}` : `/companies/${companyId}/rules`, { schema: RuleList, signal }),
    enabled: companyId !== "",
  };
}

export function useRules(companyId: string, functionId: string | null, enabled = true) {
  const query = rulesQuery(companyId, functionId);
  return useQuery({ ...query, enabled: query.enabled && enabled });
}

/**
 * What a stop of one rule lets go ahead now: where it applies, the requests it holds, and the acts nobody can undo.
 * With a request, the count splits into that request's function and the others.
 */
export function useRuleHolding(companyId: string, ruleId: string, requestId: string | null, enabled = true) {
  return useQuery({
    queryKey: queryKeys.ruleHolding(companyId, ruleId, requestId),
    queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/rules/${ruleId}/holding${requestId ? `?requestId=${requestId}` : ""}`, { schema: RuleHolding, signal }),
    enabled,
  });
}

/** The rows of one rule, oldest first. */
export function useRuleHistory(companyId: string, ruleId: string, enabled = true) {
  return useQuery({
    queryKey: queryKeys.ruleHistory(companyId, ruleId),
    queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/rules/${ruleId}/history`, { schema: RuleList, signal }),
    enabled,
  });
}

export function useCreateRule(companyId: string) {
  return useRuleWrite(companyId, (input: RuleCreateInput) => apiFetch(`/companies/${companyId}/rules`, { method: "POST", body: input, schema: Rule }), { toast: false });
}

/** The server answers 400 when the change changes nothing. The form shows its sentence. */
export function useChangeRule(companyId: string) {
  return useRuleWrite(companyId, ({ ruleId, change }: { ruleId: string; change: RuleChange }) => apiFetch(`/companies/${companyId}/rules/${ruleId}`, { method: "PATCH", body: change, schema: Rule }), { toast: false, replaced: ({ ruleId }, rule) => ({ id: ruleId, by: rule }) });
}

/** The person removes a rule. The route is named drop. */
export function useRemoveRule(companyId: string) {
  return useRuleWrite(companyId, (ruleId: string) => apiFetch(`/companies/${companyId}/rules/${ruleId}/drop`, { method: "POST", body: {}, schema: Rule }), { toast: true });
}

/** The person accepts a proposal. The answer is a new row with a new id. */
export function useAcceptRule(companyId: string) {
  return useRuleWrite(companyId, (ruleId: string) => apiFetch(`/companies/${companyId}/rules/${ruleId}/accept`, { method: "POST", body: {}, schema: Rule }), { toast: true });
}

/** The person takes the offer: the rule changes to the setting the server offers. */
export function useTakeRuleOffer(companyId: string) {
  return useRuleWrite(companyId, ({ ruleId, setting }: { ruleId: string; setting: RuleSetting }) => apiFetch(`/companies/${companyId}/rules/${ruleId}`, { method: "PATCH", body: { setting }, schema: Rule }), { toast: true, replaced: ({ ruleId }, rule) => ({ id: ruleId, by: rule }) });
}

/**
 * Task A5: the person takes the offer to allow a tool. The server sets the tool to Allow for the rule's team, or for
 * every team on a rule for every team. It writes no rule.
 */
export function useAllowRuleTool(companyId: string) {
  return useRuleWrite(companyId, (ruleId: string) => apiFetch(`/companies/${companyId}/rules/${ruleId}/allow-tool`, { method: "POST", schema: Rule }), { toast: true });
}

export function useDeclineRuleOffer(companyId: string) {
  return useRuleWrite(companyId, (ruleId: string) => apiFetch(`/companies/${companyId}/rules/${ruleId}/decline-offer`, { method: "POST", schema: Rule }), { toast: true });
}

/**
 * "Stop asking". The card and the rules screen both use it. The server drops the hold, as a drop does, and releases
 * each request that no rule holds now. It answers the dropped rule, so the card can ask again with useCreateRule and
 * the same text, act and setting. `onStopped` runs even when the card that stopped the rule has gone.
 */
export function useStopHolding(companyId: string, onStopped?: (rule: Rule) => void) {
  return useRuleWrite(companyId, (ruleId: string) => apiFetch(`/companies/${companyId}/rules/${ruleId}/stop-holding`, { method: "POST", schema: Rule }), { toast: true, onSuccess: onStopped });
}

/** The rules from the person's notes that the person removed in the last 30 days, for one team. */
export function useLearnedRules(companyId: string, teamId: string) {
  return useQuery({
    queryKey: queryKeys.learnedRules(companyId, teamId),
    queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/rules/learned?teamId=${teamId}`, { schema: LearnedRuleList, signal }),
    enabled: companyId !== "" && teamId !== "",
  });
}

/** Plan Part K, Task K1: how many of the person's notes to one team in the last `days` days repeated a rule. */
export function useRepeatRate(companyId: string, teamId: string, days = 30) {
  return useQuery({
    queryKey: queryKeys.repeatRate(companyId, teamId, days),
    queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/rules/repeat-rate?teamId=${teamId}&days=${days}`, { schema: RepeatRate, signal }),
    enabled: companyId !== "" && teamId !== "",
  });
}

/** Plan Part C, Task C4: the person restores a removed rule. The server writes a new active row under the same key. */
export function useRestoreRule(companyId: string) {
  return useRuleWrite(companyId, (key: string) => apiFetch(`/companies/${companyId}/rules/${key}/restore`, { method: "POST", body: {}, schema: Rule }), { toast: true });
}
