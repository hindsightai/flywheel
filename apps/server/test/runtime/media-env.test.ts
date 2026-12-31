import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { mediaEnv, mediaPaths, managedNarrationNotice } from "../../src/runtime/media-env";

/**
 * `flywheel media install` puts the media tools under `<instance>/media`. A run of an agent finds them on its
 * PATH, and finds the Python environment and the models by name.
 */
describe("the media tools in an agent's environment", () => {
  let instance: string;
  beforeEach(() => {
    instance = mkdtempSync(join(tmpdir(), "flywheel-media-env-"));
  });
  afterEach(() => rmSync(instance, { recursive: true, force: true }));

  const touch = (path: string) => {
    mkdirSync(join(path, ".."), { recursive: true });
    writeFileSync(path, "");
  };

  it("names the layout under the instance", () => {
    expect(mediaPaths("/srv/flywheel")).toEqual({
      root: "/srv/flywheel/media",
      bin: "/srv/flywheel/media/bin",
      lib: "/srv/flywheel/media/lib",
      venv: "/srv/flywheel/media/venv",
      python: "/srv/flywheel/media/venv/bin/python",
      node: "/srv/flywheel/media/node",
      nodeModules: "/srv/flywheel/media/node/node_modules",
      browsers: "/srv/flywheel/media/ms-playwright",
      asrModel: "/srv/flywheel/media/models/faster-whisper-small.en",
      voiceModel: "/srv/flywheel/media/models/kokoro/kokoro-v1.0.onnx",
      voiceVoices: "/srv/flywheel/media/models/kokoro/voices-v1.0.bin",
      sfxLibrary: "/srv/flywheel/media/sfx-library",
      soundFont: "/srv/flywheel/media/sfx-library/soundfonts/GeneralUser-GS.sf2",
      tools: "/srv/flywheel/media/tools",
    });
  });

  it("adds nothing when the media tools are not installed, or when the server has no instance directory", () => {
    expect(mediaEnv(instance, "/usr/bin")).toEqual({});
    expect(mediaEnv(undefined, "/usr/bin")).toEqual({});
  });

  it("puts the media bin and the toolkit's bin first on PATH, and names what the media tools read", () => {
    const paths = mediaPaths(instance);
    for (const dir of [paths.bin, join(paths.tools, "bin"), paths.sfxLibrary, paths.browsers, join(paths.nodeModules, "playwright")]) mkdirSync(dir, { recursive: true });
    for (const file of [paths.python, join(paths.asrModel, "model.bin"), paths.voiceModel, paths.voiceVoices, paths.soundFont, join(paths.tools, "video-engine", "build.sh")]) touch(file);
    expect(mediaEnv(instance, ["/usr/local/bin", "/usr/bin"].join(delimiter))).toEqual({
      PATH: [paths.bin, join(paths.tools, "bin"), "/usr/local/bin", "/usr/bin"].join(delimiter),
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
      VIDEO_ENGINE: join(paths.tools, "video-engine"),
    });
  });

  it("names only the parts that are there", () => {
    const paths = mediaPaths(instance);
    mkdirSync(paths.bin, { recursive: true });
    touch(paths.voiceModel);
    expect(mediaEnv(instance, undefined)).toEqual({ PATH: paths.bin });
  });
});

it("identifies an installed renderer that needs an update for managed narration", () => {
  const tools = mkdtempSync(join(tmpdir(), "flywheel-old-renderer-"));
  try {
    const engine = join(tools, "video-engine");
    mkdirSync(join(engine, "engine"), { recursive: true });
    writeFileSync(join(tools, "COMMIT"), "old-install");
    expect(managedNarrationNotice(engine)).toContain("old-install");
    expect(managedNarrationNotice(engine)).toContain("flywheel media install");
    writeFileSync(join(engine, "engine", "managed_narration.py"), "");
    expect(managedNarrationNotice(engine)).toBe("");
  } finally {
    rmSync(tools, { recursive: true, force: true });
  }
});
