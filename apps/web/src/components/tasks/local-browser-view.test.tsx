import { fireEvent, screen, waitFor } from "@testing-library/react";
import { api, company, ids } from "@/test/fixtures";
import { mockFetch } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { LocalBrowserView } from "./local-browser-view";

const co = company();
const browserId = "0b1f4e1e-5a7c-4a0e-9a2e-0d5f3c6b7a81";
const base = api(`/companies/${ids.company}/tasks/${ids.task1}/browsers/${browserId}`);

/** jsdom has no EventSource; this one hands the test its listeners so frames can be pushed. */
function fakeEventSource() {
  const listeners: Record<string, (e: { data: string }) => void> = {};
  const opened: string[] = [];
  class FakeEventSource {
    onerror: (() => void) | null = null;
    constructor(url: string) {
      opened.push(url);
    }
    addEventListener(name: string, handler: (e: { data: string }) => void) {
      listeners[name] = handler;
    }
    close() {}
  }
  (globalThis as { EventSource?: unknown }).EventSource = FakeEventSource;
  return { listeners, opened };
}
beforeAll(() => {
  // jsdom has no PointerEvent either; a MouseEvent carries the same coordinates, which is all the view reads.
  (globalThis as { PointerEvent?: unknown }).PointerEvent = MouseEvent;
});
afterEach(() => {
  delete (globalThis as { EventSource?: unknown }).EventSource;
});

describe("the live view of a browser this instance runs", () => {
  it("draws the frame at the size it is given and holds the reserved box until one arrives", async () => {
    const source = fakeEventSource();
    mockFetch([{ method: "POST", path: `${base}/input`, status: 204, body: null }]);
    renderWithProviders(
      <LocalBrowserView companyId={ids.company} taskId={ids.task1} browserId={browserId} streamUrl={`${base}/stream`} style={{ maxWidth: "100%", height: "auto" }} placeholderStyle={{ width: "100%", aspectRatio: "16 / 10" }} />,
      { company: co },
    );
    // Before a frame: the reserved box, so the page does not jump when one lands. (jsdom drops `aspect-ratio`.)
    expect(screen.getByText("Connecting to the browser…").getAttribute("style")).toContain("width: 100%");
    source.listeners.frame!({ data: JSON.stringify({ data: "/9j/abc", width: 1280, height: 800 }) });
    const img = await screen.findByRole("img", { name: "Live browser" });
    // The frame keeps its own proportions: a width and a height together stretch the page sideways.
    expect(img.getAttribute("style")).toContain("max-width: 100%");
    expect(img.getAttribute("style")).not.toContain("aspect-ratio");
  });

  it("paints the newest frame and drops the ones behind it, so a burst of frames cannot eat the tab", async () => {
    const source = fakeEventSource();
    mockFetch([{ method: "POST", path: `${base}/input`, status: 204, body: null }]);
    renderWithProviders(<LocalBrowserView companyId={ids.company} taskId={ids.task1} browserId={browserId} streamUrl={`${base}/stream`} style={{ maxWidth: "100%" }} />, { company: co });
    // Typing repaints the page on every keystroke, so frames arrive far faster than a screen can draw them.
    for (let n = 0; n < 12; n++) source.listeners.frame!({ data: JSON.stringify({ data: `/9j/frame${n}`, width: 1280, height: 800 }) });
    const img = await screen.findByRole("img", { name: "Live browser" });
    await waitFor(() => expect(img).toHaveAttribute("src", "data:image/jpeg;base64,/9j/frame11"));
  });

  it("draws the frames it is sent, and sends the person's clicks and keys back scaled to the page", async () => {
    const source = fakeEventSource();
    const calls = mockFetch([{ method: "POST", path: `${base}/input`, status: 204, body: null }]);
    renderWithProviders(<LocalBrowserView companyId={ids.company} taskId={ids.task1} browserId={browserId} streamUrl={`${base}/stream`} style={{ width: "100%" }} />, { company: co });
    expect(source.opened).toEqual([`${base}/stream`]);
    expect(screen.getByText("Connecting to the browser…")).toBeInTheDocument();
    source.listeners.frame!({ data: JSON.stringify({ data: "/9j/abc", width: 1280, height: 800 }) });
    const img = await screen.findByRole("img", { name: "Live browser" });
    // The frame is painted on the next animation frame, outside React: the newest one wins and the rest are dropped.
    await waitFor(() => expect(img).toHaveAttribute("src", "data:image/jpeg;base64,/9j/abc"));
    // The image is drawn at half size; a click at (100, 50) on it is (200, 100) on the page.
    jest.spyOn(img, "getBoundingClientRect").mockReturnValue({ left: 0, top: 0, width: 640, height: 400, right: 640, bottom: 400, x: 0, y: 0, toJSON: () => ({}) });
    fireEvent.pointerDown(img, { clientX: 100, clientY: 50, button: 0 });
    fireEvent.pointerUp(img, { clientX: 100, clientY: 50, button: 0 });
    fireEvent.keyDown(screen.getByRole("application"), { key: "a", code: "KeyA" });
    await waitFor(() => expect(calls.some((c) => c.method === "POST")).toBe(true));
    const batch = calls.find((c) => c.method === "POST")!.body as { events: unknown[] };
    expect(batch.events).toEqual([
      { type: "mouse", kind: "down", x: 200, y: 100, button: "left", clickCount: 1 },
      { type: "mouse", kind: "up", x: 200, y: 100, button: "left", clickCount: 1 },
      { type: "key", kind: "down", key: "a", code: "KeyA", modifiers: 0 },
    ]);
  });
});
