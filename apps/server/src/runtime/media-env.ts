import { existsSync, readFileSync } from "node:fs";
import { delimiter, join } from "node:path";

/**
 * The media tools that `flywheel media install` puts under `<instance>/media`. The CLI installs to these paths
 * and the server reads them, so both use this one layout.
 *
 * - `bin`: `flywheel-say`, `flywheel-transcribe`, and links to the venv's `python3` and `yt-dlp` and to `uv`.
 * - `venv`: one Python environment with numpy, scipy, Pillow, svgelements, faster-whisper, kokoro-onnx and yt-dlp.
 * - `nodeModules`: Playwright, for the scenes the video engine draws in Chromium. `browsers` holds its Chromium.
 * - `asrModel`: the faster-whisper `small.en` model, for caption timing and speech checks.
 * - `voiceModel` and `voiceVoices`: the Kokoro model and its voices, for narration at no cost.
 * - `sfxLibrary`: the sound-effect library, with the GeneralUser GS SoundFont in `soundfonts/`.
 * - `tools`: the media toolkit (packages/media-toolkit) that the install copies in. Its `bin` goes on PATH, and
 *   VIDEO_ENGINE names its video engine.
 */
export interface MediaPaths {
  root: string;
  bin: string;
  lib: string;
  venv: string;
  python: string;
  node: string;
  nodeModules: string;
  browsers: string;
  asrModel: string;
  voiceModel: string;
  voiceVoices: string;
  sfxLibrary: string;
  soundFont: string;
  tools: string;
}

export function mediaPaths(instanceDir: string): MediaPaths {
  const root = join(instanceDir, "media");
  const venv = join(root, "venv");
  const node = join(root, "node");
  const sfxLibrary = join(root, "sfx-library");
  return {
    root,
    bin: join(root, "bin"),
    lib: join(root, "lib"),
    venv,
    python: join(venv, "bin", "python"),
    node,
    nodeModules: join(node, "node_modules"),
    browsers: join(root, "ms-playwright"),
    asrModel: join(root, "models", "faster-whisper-small.en"),
    voiceModel: join(root, "models", "kokoro", "kokoro-v1.0.onnx"),
    voiceVoices: join(root, "models", "kokoro", "voices-v1.0.bin"),
    sfxLibrary,
    soundFont: join(sfxLibrary, "soundfonts", "GeneralUser-GS.sf2"),
    tools: join(root, "tools"),
  };
}

/**
 * The variables that give a run on this machine the media tools. The media bin and the toolkit's bin go first on
 * PATH. The venv, the models, the libraries and Playwright are named with the variables the media tools
 * read. Only what is there is named. A server with no instance directory adds nothing.
 */
export function mediaEnv(instanceDir: string | undefined, basePath: string | undefined, exists: (path: string) => boolean = existsSync): Record<string, string> {
  if (!instanceDir) return {};
  const paths = mediaPaths(instanceDir);
  const env: Record<string, string> = {};
  const bins = [paths.bin, join(paths.tools, "bin")].filter(exists);
  if (bins.length > 0) env.PATH = [...bins, ...(basePath ? [basePath] : [])].join(delimiter);
  if (exists(paths.python)) {
    env.MEDIA_VENV = paths.venv;
    env.QC_VENV = paths.venv;
  }
  if (exists(join(paths.asrModel, "model.bin"))) {
    env.ASR_MODEL = paths.asrModel;
    env.QC_ASR_MODEL = paths.asrModel;
  }
  if (exists(paths.voiceModel) && exists(paths.voiceVoices)) {
    env.VOICE_MODEL = paths.voiceModel;
    env.VOICE_VOICES = paths.voiceVoices;
  }
  if (exists(paths.sfxLibrary)) env.SFX_LIBRARY = paths.sfxLibrary;
  if (exists(paths.soundFont)) env.MUSIC_SOUNDFONT = paths.soundFont;
  if (exists(join(paths.nodeModules, "playwright"))) env.NODE_PATH = paths.nodeModules;
  if (exists(paths.browsers)) env.PLAYWRIGHT_BROWSERS_PATH = paths.browsers;
  if (exists(join(paths.tools, "video-engine", "build.sh"))) env.VIDEO_ENGINE = join(paths.tools, "video-engine");
  return env;
}

/** Read the renderer selected for this local run, including a separately provisioned toolkit. */
export function managedNarrationNotice(videoEngine: string | undefined): string {
  if (!videoEngine || existsSync(join(videoEngine, "engine", "managed_narration.py"))) return "";
  let version: string;
  try {
    version = readFileSync(join(videoEngine, "..", "COMMIT"), "utf8").trim().slice(0, 64);
  } catch {
    version = "unknown version";
  }
  return `
The installed video engine at ${videoEngine} (${version}) needs an update before it can narrate through the ElevenLabs connector. If this work requires ElevenLabs narration, ask the operator to run \`flywheel media install\` on this worker before rendering.`;
}
