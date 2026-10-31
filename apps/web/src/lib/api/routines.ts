"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  DocumentAnnotation,
  DocumentAnnotationList,
  Routine,
  RoutineFireResult,
  RoutineList,
  RoutineNextFires,
  RoutineRevisionList,
  RoutineRunList,
  RoutineTrigger,
  RoutineTriggerSecret,
  type AnnotationCommentCreate,
  type DocumentAnnotationCreate,
  type RoutineCreate,
  type RoutinePatch,
  type RoutineTriggerCreate,
  type RoutineTriggerPatch,
} from "@hindsight-os/shared";
import { apiFetch } from "./client";
import { useErrorToast } from "./errors";
import { queryKeys } from "./keys";

/**
 * Every write invalidates the whole routines prefix.
 *
 * A firing changes the routine's last run, the runs list and the next due time; a trigger edit changes the
 * routine row. Naming each of those at every call site is how one of them goes stale.
 */
function useRoutineWrite<TArgs, TResult>(companyId: string, call: (args: TArgs) => Promise<TResult>) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: call,
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: queryKeys.routinesRoot(companyId) }),
    onError: (err) => toastError(err),
  });
}

export function useRoutines(companyId: string) {
  return useQuery({ queryKey: queryKeys.routines(companyId), queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/routines`, { schema: RoutineList, signal }) });
}

export function useRoutine(companyId: string, routineId: string) {
  return useQuery({ queryKey: queryKeys.routine(companyId, routineId), queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/routines/${routineId}`, { schema: Routine, signal }) });
}

export function useRoutineRuns(companyId: string, routineId?: string, enabled = true) {
  return useQuery({
    queryKey: queryKeys.routineRuns(companyId, routineId ?? "all"),
    queryFn: ({ signal }) => apiFetch(routineId ? `/companies/${companyId}/routines/${routineId}/runs` : `/companies/${companyId}/routine-runs`, { schema: RoutineRunList, signal }),
    enabled,
  });
}

export function useRoutineRevisions(companyId: string, routineId: string, enabled = true) {
  return useQuery({
    queryKey: queryKeys.routineRevisions(companyId, routineId),
    queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/routines/${routineId}/revisions`, { schema: RoutineRevisionList, signal }),
    enabled,
  });
}

/** Task 8.2: the next five fires, and what the routine's policy does with each. */
export function useRoutineNextFires(companyId: string, routineId: string, enabled = true) {
  return useQuery({
    queryKey: queryKeys.routineNextFires(companyId, routineId),
    queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/routines/${routineId}/next-fires`, { schema: RoutineNextFires, signal }),
    enabled,
  });
}

/** The secret comes back on the create that minted it, and is never readable again. */
export function useCreateRoutine(companyId: string) {
  return useRoutineWrite(companyId, (input: RoutineCreate) => apiFetch(`/companies/${companyId}/routines`, { method: "POST", body: input, schema: Routine.extend({ secret: RoutineTriggerSecret.shape.secret.nullable() }) }));
}

export function usePatchRoutine(companyId: string) {
  return useRoutineWrite(companyId, ({ routineId, patch }: { routineId: string; patch: RoutinePatch }) =>
    apiFetch(`/companies/${companyId}/routines/${routineId}`, { method: "PATCH", body: patch, schema: Routine }),
  );
}

export function useDeleteRoutine(companyId: string) {
  return useRoutineWrite(companyId, (routineId: string) => apiFetch(`/companies/${companyId}/routines/${routineId}`, { method: "DELETE" }));
}

export function useRunRoutineNow(companyId: string) {
  return useRoutineWrite(companyId, (routineId: string) => apiFetch(`/companies/${companyId}/routines/${routineId}/run`, { method: "POST", schema: RoutineFireResult }));
}

export function useRestoreRoutineRevision(companyId: string) {
  return useRoutineWrite(companyId, ({ routineId, revisionNumber }: { routineId: string; revisionNumber: number }) =>
    apiFetch(`/companies/${companyId}/routines/${routineId}/revisions/${revisionNumber}/restore`, { method: "POST", schema: Routine }),
  );
}

export function useAddRoutineTrigger(companyId: string) {
  return useRoutineWrite(companyId, ({ routineId, input }: { routineId: string; input: RoutineTriggerCreate }) =>
    apiFetch(`/companies/${companyId}/routines/${routineId}/triggers`, { method: "POST", body: input, schema: RoutineTriggerSecret.partial({ secret: true }) }),
  );
}

export function usePatchRoutineTrigger(companyId: string) {
  return useRoutineWrite(companyId, ({ routineId, triggerId, patch }: { routineId: string; triggerId: string; patch: RoutineTriggerPatch }) =>
    apiFetch(`/companies/${companyId}/routines/${routineId}/triggers/${triggerId}`, { method: "PATCH", body: patch, schema: RoutineTrigger }),
  );
}

export function useDeleteRoutineTrigger(companyId: string) {
  return useRoutineWrite(companyId, ({ routineId, triggerId }: { routineId: string; triggerId: string }) =>
    apiFetch(`/companies/${companyId}/routines/${routineId}/triggers/${triggerId}`, { method: "DELETE" }),
  );
}

export function useRotateRoutineSecret(companyId: string) {
  return useRoutineWrite(companyId, ({ routineId, triggerId }: { routineId: string; triggerId: string }) =>
    apiFetch(`/companies/${companyId}/routines/${routineId}/triggers/${triggerId}/rotate-secret`, { method: "POST", schema: RoutineTriggerSecret }),
  );
}

export function useTestRoutineTrigger(companyId: string) {
  return useRoutineWrite(companyId, ({ routineId, triggerId }: { routineId: string; triggerId: string }) =>
    apiFetch(`/companies/${companyId}/routines/${routineId}/triggers/${triggerId}/test`, { method: "POST", schema: RoutineFireResult }),
  );
}

// ---- annotations, which are a property of documents ----

export function useDocumentAnnotations(companyId: string, documentId: string, enabled = true) {
  return useQuery({
    queryKey: queryKeys.documentAnnotations(companyId, documentId),
    queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/documents/${documentId}/annotations`, { schema: DocumentAnnotationList, signal }),
    enabled,
  });
}

function useAnnotationWrite<TArgs, TResult>(companyId: string, documentId: string, call: (args: TArgs) => Promise<TResult>) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: call,
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: queryKeys.documentAnnotations(companyId, documentId) }),
    onError: (err) => toastError(err),
  });
}

export function useCreateAnnotation(companyId: string, documentId: string) {
  return useAnnotationWrite(companyId, documentId, (input: DocumentAnnotationCreate) =>
    apiFetch(`/companies/${companyId}/documents/${documentId}/annotations`, { method: "POST", body: input, schema: DocumentAnnotation }),
  );
}

export function useCommentOnAnnotation(companyId: string, documentId: string) {
  return useAnnotationWrite(companyId, documentId, ({ annotationId, input }: { annotationId: string; input: AnnotationCommentCreate }) =>
    apiFetch(`/companies/${companyId}/documents/${documentId}/annotations/${annotationId}/comments`, { method: "POST", body: input, schema: DocumentAnnotation }),
  );
}

export function useResolveAnnotation(companyId: string, documentId: string) {
  return useAnnotationWrite(companyId, documentId, ({ annotationId, resolved }: { annotationId: string; resolved: boolean }) =>
    apiFetch(`/companies/${companyId}/documents/${documentId}/annotations/${annotationId}`, { method: "PATCH", body: { resolved }, schema: DocumentAnnotation }),
  );
}

export function useDeleteAnnotation(companyId: string, documentId: string) {
  return useAnnotationWrite(companyId, documentId, (annotationId: string) =>
    apiFetch(`/companies/${companyId}/documents/${documentId}/annotations/${annotationId}`, { method: "DELETE" }),
  );
}
