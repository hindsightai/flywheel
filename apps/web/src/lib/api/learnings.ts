"use client";

import { useQuery } from "@tanstack/react-query";
import { LearningEventList } from "@hindsight-os/shared";
import { apiFetch } from "./client";

const key = (companyId: string, ...rest: string[]) => ["company", companyId, "learnings", ...rest] as const;

/** What the company learned, newest first, a page at a time. */
export function useLearnings(companyId: string, before: string | null) {
  return useQuery({ queryKey: key(companyId, "learnings", before ?? "latest"), queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/learnings?limit=50${before ? `&before=${encodeURIComponent(before)}` : ""}`, { schema: LearningEventList, signal }) });
}
