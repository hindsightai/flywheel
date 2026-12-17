import { z } from "zod";

export function rejectProjectScope<T extends z.ZodObject>(schema: T, field: "hiredForProjectId" | "projectId") {
  return z.preprocess((input: z.input<T>, ctx) => {
    if (input && typeof input === "object" && field in input && input[field] != null) {
      ctx.addIssue({ code: "custom", path: [field], message: "Project scopes have been retired" });
      return z.NEVER;
    }
    return input;
  }, schema);
}
