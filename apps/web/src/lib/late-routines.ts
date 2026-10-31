import type { BusinessFunction, Routine } from "@hindsight-os/shared";

/**
 * Task 8.3: the routines of a team's functions that missed their time.
 *
 * The server says which routine is late. The rail row and the team dashboard both read this, so they show the
 * same number. A routine with no function belongs to no team, so no team counts it.
 */
export function lateRoutinesOf(routines: readonly Routine[], functions: readonly BusinessFunction[]): Routine[] {
  const ids = new Set(functions.map((fn) => fn.id));
  return routines.filter((routine) => routine.late && routine.businessFunctionId !== null && ids.has(routine.businessFunctionId));
}
