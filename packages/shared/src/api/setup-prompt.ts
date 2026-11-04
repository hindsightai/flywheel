import { z } from "zod";

/** The address of the setup page an assistant follows. The web app's "Copy setup prompt" puts it in one sentence. */
export const SetupPrompt = z.object({ setupUrl: z.url() }).meta({ id: "SetupPrompt" });

export type SetupPrompt = z.infer<typeof SetupPrompt>;
