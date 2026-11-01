import type { Executor } from "@hindsight-os/db";
import { findSolution, type DeliverableField } from "@hindsight-os/shared";
import { ValidationError } from "../errors";
import { findFunction, type DeliverableTypeRow } from "../repos/business-functions";

/**
 * The field values of one piece of work, checked against its type's field list.
 *
 * A missing required field is a 400 here. The one who files the work is the one who knows the answer. `money` is
 * checked as a number, because a screen does arithmetic on the amount.
 */
export function validateDeliverableValues(fields: DeliverableField[], values: Record<string, unknown>): void {
  for (const field of fields) {
    const at = { field: `fields.${field.name}` };
    const value = values[field.name];
    const missing = value === undefined || value === null || value === "";
    if (field.required && missing) throw new ValidationError(`${field.name} is needed`, at);
    if (missing) continue;
    if ((field.kind === "number" || field.kind === "money") && typeof value !== "number") throw new ValidationError(`${field.name} is a number`, at);
    if (field.kind === "boolean" && typeof value !== "boolean") throw new ValidationError(`${field.name} is true or false`, at);
    if (field.kind === "date" && (typeof value !== "string" || Number.isNaN(Date.parse(value)))) throw new ValidationError(`${field.name} is a date`, at);
    if ((field.kind === "text" || field.kind === "file") && typeof value !== "string") throw new ValidationError(`${field.name} is text`, at);
  }
}

/**
 * A task's field values, checked against its type.
 *
 * A task refuses a field its type does not declare. A task with no type has no fields.
 */
export function validateTaskFields(declared: DeliverableField[], values: Record<string, unknown>, hasType: boolean): void {
  const names = new Set(declared.map((field) => field.name));
  for (const name of Object.keys(values)) {
    if (names.has(name)) continue;
    const message = hasType ? `${name} is not a field of this type` : `${name} needs a deliverable type that declares it`;
    throw new ValidationError(message, { field: `fields.${name}` });
  }
  validateDeliverableValues(declared, values);
}

/**
 * The name of the type's identity field, or undefined when it has none.
 *
 * A type stored before the identity flag existed has no flag on its fields. Then the catalog entry of the function
 * decides, because the entry is a typed constant.
 */
export async function identityFieldOf(db: Executor, companyId: string, type: DeliverableTypeRow): Promise<string | undefined> {
  const declared = (type.fields as DeliverableField[] | null) ?? [];
  const flagged = declared.find((field) => field.identity)?.name;
  if (flagged) return flagged;
  const fn = await findFunction(db, companyId, type.businessFunctionId);
  const solution = fn?.solutionKey ? findSolution(fn.solutionKey) : null;
  if (!solution) return undefined;
  for (const declaredType of [solution.tracks, ...solution.produces]) {
    if (declaredType.key !== type.key) continue;
    const name = declaredType.fields.find((field) => field.identity)?.name;
    if (name) return name;
  }
  return undefined;
}


/**
 * Part 4: the names of the type's choice fields, such as a video's hook.
 *
 * A type stored before the choice flag existed has no flag on its fields. Then the catalog entry of the function
 * decides, as it does for the identity.
 */
export async function choiceFieldsOf(db: Executor, companyId: string, type: DeliverableTypeRow): Promise<string[]> {
  const declared = (type.fields as DeliverableField[] | null) ?? [];
  const flagged = declared.filter((field) => field.choice).map((field) => field.name);
  if (flagged.length > 0) return flagged;
  const fn = await findFunction(db, companyId, type.businessFunctionId);
  const solution = fn?.solutionKey ? findSolution(fn.solutionKey) : null;
  if (!solution) return [];
  for (const declaredType of [solution.tracks, ...solution.produces]) {
    if (declaredType.key !== type.key) continue;
    const names = declaredType.fields.filter((field) => field.choice).map((field) => field.name);
    if (names.length > 0) return names;
  }
  return [];
}
