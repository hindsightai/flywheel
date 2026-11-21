import * as p from "@clack/prompts";
import { readEnvFile } from "./config";
import type { Exec } from "./exec";
import { codexSignedIn, writeEnvValue } from "./harness-setup";

/**
 * How agents make images: `imagegen gemini` with a Gemini API key, or `imagegen luna` with a Codex sign-in.
 *
 * On 2026-11-20 a video team made 11 videos with no image at all. Neither backend was ready on its machine, and
 * nothing said so. Setup now asks whether the agents will make images, and sets up the backend the person picks.
 */
export type ImageChoice = "gemini" | "codex" | "none";

export const GEMINI_KEY = "GEMINI_API_KEY";
export const GEMINI_KEY_PAGE = "https://aistudio.google.com/apikey";

export interface ImageSetupDeps {
  exec: Exec;
  envFile: string;
  env: NodeJS.ProcessEnv;
  say: (line: string) => void;
  choose: () => Promise<ImageChoice>;
  askSecret: (message: string) => Promise<string | null>;
  /** Installs Codex when it is missing and runs its sign-in. Answers whether Codex is signed in after it. */
  setUpCodex: () => Promise<boolean>;
}

/** The backend that is ready on this machine: a Gemini key in the environment or the instance .env, then a Codex sign-in. */
export async function readyImageBackend(exec: Exec, envFile: string, env: NodeJS.ProcessEnv): Promise<"gemini" | "codex" | null> {
  if (env[GEMINI_KEY] || readEnvFile(envFile)[GEMINI_KEY]) return "gemini";
  if (await codexSignedIn(exec)) return "codex";
  return null;
}

/**
 * Asks only when no backend is ready. A Gemini key goes into the instance .env, and the server gives it to every run.
 * Answers whether the .env changed, because a running server reads it only when it starts.
 */
export async function setUpImages(deps: ImageSetupDeps): Promise<boolean> {
  const ready = await readyImageBackend(deps.exec, deps.envFile, deps.env);
  if (ready) {
    deps.say(ready === "gemini" ? "Agents make images with your Gemini key." : "Agents make images with your Codex sign-in.");
    return false;
  }
  const choice = await deps.choose();
  if (choice === "none") {
    deps.say(`Agents make no images. To set this up later, run hindsight-os onboard again, or add ${GEMINI_KEY} to an organization's secrets.`);
    return false;
  }
  if (choice === "codex") {
    deps.say((await deps.setUpCodex()) ? "Agents make images with your Codex sign-in." : `Codex is not signed in, so agents make no images yet. Run codex login, or add ${GEMINI_KEY} to an organization's secrets.`);
    return false;
  }
  const key = await deps.askSecret(`${GEMINI_KEY} (make one at ${GEMINI_KEY_PAGE}):`);
  if (!key?.trim()) {
    deps.say(`Skipped ${GEMINI_KEY}. Agents make no images until a key is set.`);
    return false;
  }
  writeEnvValue(deps.envFile, GEMINI_KEY, key.trim());
  deps.say(`Saved ${GEMINI_KEY} in ${deps.envFile}. Agents make images and run the cold-viewer check with it.`);
  return true;
}

/** The real prompts. */
export function terminalImageChoice(): Promise<ImageChoice> {
  return p
    .select<ImageChoice>({
      message: "Will your agents make images? For example pictures for blog posts, social posts or YouTube videos.",
      options: [
        { value: "gemini", label: "Yes, with a Gemini API key", hint: "recommended. Google bills each image to the key" },
        { value: "codex", label: "Yes, with Codex and a ChatGPT subscription" },
        { value: "none", label: "No, not now" },
      ],
      initialValue: "gemini",
    })
    .then((answer) => (p.isCancel(answer) ? "none" : answer));
}
