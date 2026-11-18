import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { mediaEnv, mediaPaths } from "./media-env";

/**
 * `hindsight-os media install` puts the media tools under `<instance>/media`. A run of an agent finds them on its
 * PATH, and finds the Python environment and the models by name.
 */
describe("the media tools in an agent's environment", () => {
  let instance: string;
  beforeEach(() => {
    instance = mkdtempSync(join(tmpdir(), "hos-media-env-"));
  });
  afterEach(() => rmSync(instance, { recursive: true, force: true }));

  const touch = (path: string) => {
    mkdirSync(join(path, ".."), { recursive: true });
    writeFileSync(path, "");
  };

  it("names the layout under the instance", () => {
    expect(mediaPaths("/srv/hos")).toEqual({
      root: "/srv/hos/media",
      bin: "/srv/hos/media/bin",
      lib: "/srv/hos/media/lib",
      venv: "/srv/hos/media/venv",
      python: "/srv/hos/media/venv/bin/python",
      node: "/srv/hos/media/node",
      nodeModules: "/srv/hos/media/node/node_modules",
      browsers: "/srv/hos/media/ms-playwright",
      asrModel: "/srv/hos/media/models/faster-whisper-small.en",
      voiceModel: "/srv/hos/media/models/kokoro/kokoro-v1.0.onnx",
      voiceVoices: "/srv/hos/media/models/kokoro/voices-v1.0.bin",
      sfxLibrary: "/srv/hos/media/sfx-library",
      soundFont: "/srv/hos/media/sfx-library/soundfonts/GeneralUser-GS.sf2",
      tools: "/srv/hos/media/tools",
      platformTools: "/srv/hos/media/platform-tools",
    });
  });

  it("adds nothing when the media tools are not installed, or when the server has no instance directory", () => {
    expect(mediaEnv(instance, "/usr/bin")).toEqual({});
    expect(mediaEnv(undefined, "/usr/bin")).toEqual({});
  });

  it("puts the media bin and the tools' bins first on PATH, and names what the media tools read", () => {
    const paths = mediaPaths(instance);
    for (const dir of [paths.bin, join(paths.tools, "bin"), join(paths.platformTools, "bin"), paths.sfxLibrary, paths.browsers, join(paths.nodeModules, "playwright")]) mkdirSync(dir, { recursive: true });
    for (const file of [paths.python, join(paths.asrModel, "model.bin"), paths.voiceModel, paths.voiceVoices, paths.soundFont]) touch(file);
    expect(mediaEnv(instance, ["/usr/local/bin", "/usr/bin"].join(delimiter))).toEqual({
      PATH: [paths.bin, join(paths.tools, "bin"), join(paths.platformTools, "bin"), "/usr/local/bin", "/usr/bin"].join(delimiter),
      MEDIA_VENV: paths.venv,
      QC_VENV: paths.venv,
      ASR_MODEL: paths.asrModel,
      QC_ASR_MODEL: paths.asrModel,
      VOICE_MODEL: paths.voiceModel,
      VOICE_VOICES: paths.voiceVoices,
      SFX_LIBRARY: paths.sfxLibrary,
      MUSIC_SOUNDFONT: paths.soundFont,
      NODE_PATH: paths.nodeModules,
      PLAYWRIGHT_BROWSERS_PATH: paths.browsers,
    });
  });

  it("names only the parts that are there", () => {
    const paths = mediaPaths(instance);
    mkdirSync(paths.bin, { recursive: true });
    touch(paths.voiceModel);
    expect(mediaEnv(instance, undefined)).toEqual({ PATH: paths.bin });
  });
});
