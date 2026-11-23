"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { LessonBoard, LessonVersionPreview, LessonWork } from "@hindsight-os/shared";
import { apiFetch } from "./client";
import { useErrorToast } from "./errors";
import { queryKeys } from "./keys";

/** The owner of a list of lessons: a skill or an agent. The path segment of the API. */
export type LessonOwner = "skills" | "agents";

const path = (companyId: string, owner: LessonOwner, id: string) => `/companies/${companyId}/${owner}/${id}/lessons`;

/** Plan Task B3: the lessons of one skill or one agent, with the active version, its sources and every version. */
export function useLessons(companyId: string, owner: LessonOwner, id: string) {
  return useQuery({
    queryKey: queryKeys.lessons(companyId, owner, id),
    queryFn: ({ signal }) => apiFetch(path(companyId, owner, id), { schema: LessonBoard, signal }),
    enabled: companyId !== "" && id !== "",
  });
}

/** What a revert to one version brings back. It loads when the person asks to go back, so the dialog can show it. */
export function useLessonVersion(companyId: string, owner: LessonOwner, id: string, versionNumber: number, enabled: boolean) {
  return useQuery({
    queryKey: [...queryKeys.lessons(companyId, owner, id), "version", versionNumber] as const,
    queryFn: ({ signal }) => apiFetch(`${path(companyId, owner, id)}/versions/${versionNumber}`, { schema: LessonVersionPreview, signal }),
    enabled: enabled && companyId !== "" && id !== "",
  });
}

/** Plan Task G3: the work made while one lesson was in use, and each review answer to it. It loads when the lesson opens. */
export function useLessonWork(companyId: string, owner: LessonOwner, id: string, lessonId: string, enabled: boolean) {
  return useQuery({
    queryKey: [...queryKeys.lessons(companyId, owner, id), "work", lessonId] as const,
    queryFn: ({ signal }) => apiFetch(`${path(companyId, owner, id)}/${lessonId}/work`, { schema: LessonWork, signal }),
    enabled: enabled && companyId !== "" && id !== "",
  });
}

/** Each write returns the new board, so the cache takes it as it is. */
function useLessonWrite<TArgs>(companyId: string, owner: LessonOwner, id: string, call: (args: TArgs) => Promise<LessonBoard>) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: call,
    onSuccess: (board) => queryClient.setQueryData(queryKeys.lessons(companyId, owner, id), board),
    onError: (err: unknown) => toastError(err),
  });
}

export function useEditLesson(companyId: string, owner: LessonOwner, id: string) {
  return useLessonWrite(companyId, owner, id, ({ lessonId, text }: { lessonId: string; text: string }) => apiFetch(`${path(companyId, owner, id)}/${lessonId}`, { method: "PATCH", body: { text }, schema: LessonBoard }));
}

export function useRemoveLesson(companyId: string, owner: LessonOwner, id: string) {
  return useLessonWrite(companyId, owner, id, (lessonId: string) => apiFetch(`${path(companyId, owner, id)}/${lessonId}`, { method: "DELETE", schema: LessonBoard }));
}

export function useRevertLessons(companyId: string, owner: LessonOwner, id: string) {
  return useLessonWrite(companyId, owner, id, (versionNumber: number) => apiFetch(`${path(companyId, owner, id)}/revert`, { method: "POST", body: { versionNumber }, schema: LessonBoard }));
}
