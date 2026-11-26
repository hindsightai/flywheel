import { hasGpuWebGL, resetGpuWebGL } from "../../../src/components/agent-character/webgl";

/** A WebGL context whose renderer has this name, or no context at all. */
function browserWith(renderer: string | null) {
  const gl = renderer === null ? null : { RENDERER: 1, getExtension: (name: string) => (name === "WEBGL_debug_renderer_info" ? { UNMASKED_RENDERER_WEBGL: 2 } : null), getParameter: (key: number) => (key === 2 ? renderer : "WebKit WebGL") };
  jest.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(gl as unknown as RenderingContext);
}

describe("hasGpuWebGL", () => {
  beforeEach(() => {
    resetGpuWebGL();
    (globalThis as { WebGLRenderingContext?: unknown }).WebGLRenderingContext = function WebGLRenderingContext() {};
  });
  afterEach(() => {
    jest.restoreAllMocks();
    delete (globalThis as { WebGLRenderingContext?: unknown }).WebGLRenderingContext;
  });

  it("says yes for a GPU", () => {
    browserWith("ANGLE (Apple, ANGLE Metal Renderer: Apple M2, Unspecified Version)");
    expect(hasGpuWebGL()).toBe(true);
  });

  it("says no for Chrome drawing on the CPU with SwiftShader, as a machine with no GPU does", () => {
    browserWith("ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (LLVM 10.0.0) (0x0000C0DE)), SwiftShader driver)");
    expect(hasGpuWebGL()).toBe(false);
  });

  it("says no for Mesa llvmpipe", () => {
    browserWith("llvmpipe (LLVM 15.0.7, 256 bits)");
    expect(hasGpuWebGL()).toBe(false);
  });

  it("says no when the browser gives no WebGL context", () => {
    browserWith(null);
    expect(hasGpuWebGL()).toBe(false);
  });

  it("says no where WebGL does not exist", () => {
    delete (globalThis as { WebGLRenderingContext?: unknown }).WebGLRenderingContext;
    expect(hasGpuWebGL()).toBe(false);
  });
});
