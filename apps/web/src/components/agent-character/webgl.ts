import { useSyncExternalStore } from "react";

/** Renderer names of WebGL drawn on the CPU. Chrome with no GPU draws with SwiftShader, Mesa with llvmpipe. */
const SOFTWARE_RENDERER = /swiftshader|llvmpipe|softpipe|software|basic render driver/i;

let found: boolean | null = null;

/**
 * True when this browser draws WebGL on a GPU.
 *
 * The character canvas covers the window and draws every frame. Drawn on the CPU, it holds the main thread, and a
 * page can take 20 seconds to load. So with no GPU, an agent shows its still image. The answer is found once.
 */
export function hasGpuWebGL(): boolean {
  if (found !== null) return found;
  found = false;
  if (typeof document === "undefined" || typeof WebGLRenderingContext === "undefined") return found;
  try {
    const gl = document.createElement("canvas").getContext("webgl", { failIfMajorPerformanceCaveat: true });
    if (!gl) return found;
    const info = gl.getExtension("WEBGL_debug_renderer_info");
    const renderer = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER) ?? "");
    found = !SOFTWARE_RENDERER.test(renderer);
    gl.getExtension("WEBGL_lose_context")?.loseContext();
  } catch {
    found = false;
  }
  return found;
}

/** Forgets the answer. Only tests call it. */
export function resetGpuWebGL() {
  found = null;
}

const subscribe = () => () => {};

/** `hasGpuWebGL` for a component. The server and the first render say false, so the page hydrates with the still. */
export function useGpuWebGL(): boolean {
  return useSyncExternalStore(subscribe, hasGpuWebGL, () => false);
}
