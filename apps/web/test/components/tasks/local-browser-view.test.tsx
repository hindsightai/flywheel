import { fireEvent, screen, waitFor } from "@testing-library/react";
import { api, company, ids } from "@test/fixtures";
import { renderWithProviders } from "@test/render";
import { LocalBrowserView, socketUrlOf } from "../../../src/components/tasks/local-browser-view";

const co = company();
const browserId = "0b1f4e1e-5a7c-4a0e-9a2e-0d5f3c6b7a81";
const base = api(`/companies/${ids.company}/tasks/${ids.task1}/browsers/${browserId}`);

/** A frame on the wire: two shorts of page size, then the JPEG. */
const frameOf = (width: number, height: number, jpeg: number[]) => {
  const buffer = new ArrayBuffer(4 + jpeg.length);
  const view = new DataView(buffer);
  view.setUint16(0, width);
  view.setUint16(2, height);
  new Uint8Array(buffer, 4).set(jpeg);
  return buffer;
};

/** jsdom has no WebSocket; this one hands the test the socket so frames can be pushed and messages read. */
function fakeSocket() {
  const sent: string[] = [];
  const opened: string[] = [];
  const held: { socket: FakeSocket | null } = { socket: null };
  class FakeSocket {
    static OPEN = 1;
    readyState = 1;
    binaryType = "blob";
    onmessage: ((e: { data: ArrayBuffer | string }) => void) | null = null;
    onopen: (() => void) | null = null;
    onerror: (() => void) | null = null;
    onclose: (() => void) | null = null;
    closed = 0;
    constructor(url: string) {
      opened.push(url);
      held.socket = this;
    }
    send(data: string) {
      sent.push(data);
    }
    close() {
      this.closed++;
      this.readyState = 3;
    }
  }
  (globalThis as { WebSocket?: unknown }).WebSocket = FakeSocket;
  return { sent, opened, held };
}

beforeAll(() => {
  // jsdom has neither PointerEvent nor an image decoder; a MouseEvent carries the coordinates the view reads.
  (globalThis as { PointerEvent?: unknown }).PointerEvent = MouseEvent;
  (globalThis as { createImageBitmap?: unknown }).createImageBitmap = async (blob: Blob) => ({ width: (blob.size - 0) * 2, height: blob.size, close: () => {} });
  HTMLCanvasElement.prototype.getContext = (() => ({ drawImage: () => {} })) as unknown as HTMLCanvasElement["getContext"];
});
afterEach(() => {
  delete (globalThis as { WebSocket?: unknown }).WebSocket;
});

describe("the live view of a browser this instance runs", () => {
  it("builds the socket address from the page it is on, and leaves an absolute one alone", () => {
    expect(socketUrlOf("/api/v1/x/live?ticket=t", { protocol: "http:", host: "localhost:3200" })).toBe("ws://localhost:3200/api/v1/x/live?ticket=t");
    // A page served over https may only open a secure socket, whatever the path it was given.
    expect(socketUrlOf("/api/v1/x/live?ticket=t", { protocol: "https:", host: "hindsight.example" })).toBe("wss://hindsight.example/api/v1/x/live?ticket=t");
    expect(socketUrlOf("ws://localhost:4800/api/v1/x/live?ticket=t", { protocol: "https:", host: "hindsight.example" })).toBe("ws://localhost:4800/api/v1/x/live?ticket=t");
  });

  it("draws the frames it is sent and holds the reserved box until the first one arrives", async () => {
    const socket = fakeSocket();
    renderWithProviders(
      <LocalBrowserView streamUrl={`${base}/live?ticket=t`} style={{ maxWidth: "100%", height: "auto" }} placeholderStyle={{ width: "100%", aspectRatio: "16 / 10" }} />,
      { company: co },
    );
    expect(socket.opened).toEqual([`ws://localhost${base}/live?ticket=t`]);
    expect(screen.getByText("Connecting to the browser…")).toBeInTheDocument();
    socket.held.socket!.onmessage!({ data: frameOf(640, 400, [1, 2, 3, 4]) });
    await waitFor(() => expect(screen.getByTestId("browser-frame")).not.toHaveAttribute("hidden"));
    expect(screen.getByTestId("browser-frame").tagName).toBe("CANVAS");
    expect(screen.queryByText("Connecting to the browser…")).toBeNull();
  });

  it("sends the person's clicks and keys up the same socket, scaled to the page", async () => {
    const socket = fakeSocket();
    renderWithProviders(<LocalBrowserView streamUrl={`${base}/live?ticket=t`} style={{ maxWidth: "100%" }} />, { company: co });
    socket.held.socket!.onmessage!({ data: frameOf(640, 400, [1, 2, 3, 4]) });
    const canvas = screen.getByTestId("browser-frame");
    await waitFor(() => expect(canvas).not.toHaveAttribute("hidden"));
    // Drawn at half the page's size, so a click at (100, 50) on it is (200, 100) on the page.
    jest.spyOn(canvas, "getBoundingClientRect").mockReturnValue({ left: 0, top: 0, width: 320, height: 200, right: 320, bottom: 200, x: 0, y: 0, toJSON: () => ({}) } as DOMRect);
    fireEvent.pointerDown(canvas, { clientX: 100, clientY: 50, button: 0 });
    fireEvent.pointerUp(canvas, { clientX: 100, clientY: 50, button: 0 });
    fireEvent.keyDown(screen.getByRole("application"), { key: "a", code: "KeyA" });

    await waitFor(() => expect(socket.sent.length).toBeGreaterThan(0));
    const events = socket.sent.flatMap((message) => JSON.parse(message) as Array<Record<string, unknown>>);
    expect(events[0]).toMatchObject({ type: "mouse", kind: "down", x: 200, y: 100, button: "left" });
    // A character goes as the character it is: `@` is a modifier combination on every layout, and rebuilding it
    // from a key code and modifier bits at the far end is what stopped a person signing in.
    expect(events.at(-1)).toMatchObject({ type: "text", text: "a" });
  });

  it("lets the button go when the press ends outside the view, so the far end is not left holding it", async () => {
    const socket = fakeSocket();
    renderWithProviders(<LocalBrowserView streamUrl={`${base}/live?ticket=t`} style={{ maxWidth: "100%" }} />, { company: co });
    socket.held.socket!.onmessage!({ data: frameOf(640, 400, [1, 2, 3, 4]) });
    const canvas = screen.getByTestId("browser-frame");
    await waitFor(() => expect(canvas).not.toHaveAttribute("hidden"));
    jest.spyOn(canvas, "getBoundingClientRect").mockReturnValue({ left: 0, top: 0, width: 640, height: 400, right: 640, bottom: 400, x: 0, y: 0, toJSON: () => ({}) } as DOMRect);
    socket.sent.length = 0;

    // A press whose release never comes back leaves a button held down at the far end, and every click after it
    // is one long drag that presses nothing.
    fireEvent.pointerDown(canvas, { clientX: 10, clientY: 10, button: 0, pointerId: 1 });
    fireEvent.lostPointerCapture(canvas, { clientX: 10, clientY: 10, pointerId: 1 });
    await waitFor(() => expect(socket.sent.length).toBeGreaterThan(0));
    const events = socket.sent.flatMap((message) => JSON.parse(message) as Array<Record<string, unknown>>);
    expect(events[0]).toMatchObject({ type: "mouse", kind: "down" });
    expect(events.at(-1)).toMatchObject({ type: "mouse", kind: "up", button: "left" });
  });

  it("holds the person's clicks while the socket is away and sends them when it comes back", async () => {
    const socket = fakeSocket();
    renderWithProviders(<LocalBrowserView streamUrl={`${base}/live?ticket=t`} style={{ maxWidth: "100%" }} />, { company: co });
    socket.held.socket!.onmessage!({ data: frameOf(640, 400, [1, 2, 3, 4]) });
    const canvas = screen.getByTestId("browser-frame");
    await waitFor(() => expect(canvas).not.toHaveAttribute("hidden"));
    jest.spyOn(canvas, "getBoundingClientRect").mockReturnValue({ left: 0, top: 0, width: 640, height: 400, right: 640, bottom: 400, x: 0, y: 0, toJSON: () => ({}) } as DOMRect);

    // The socket drops, and the person goes on clicking. Throwing that away is how a browser comes back to life
    // having ignored everything that was done to it.
    socket.held.socket!.readyState = 3;
    socket.held.socket!.onclose!();
    socket.sent.length = 0;
    fireEvent.pointerDown(canvas, { clientX: 10, clientY: 10, button: 0 });
    fireEvent.keyDown(screen.getByRole("application"), { key: "q", code: "KeyQ" });
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(socket.sent).toEqual([]);

    await waitFor(() => expect(socket.opened.length).toBe(2), { timeout: 3000 });
    socket.held.socket!.onopen!();
    await waitFor(() => expect(socket.sent.length).toBeGreaterThan(0));
    const events = socket.sent.flatMap((message) => JSON.parse(message) as Array<Record<string, unknown>>);
    expect(events[0]).toMatchObject({ type: "mouse", kind: "down" });
    expect(events.at(-1)).toMatchObject({ type: "text", text: "q" });
  });

  it("says so when the socket drops, and takes the picture back when it returns", async () => {
    const socket = fakeSocket();
    renderWithProviders(<LocalBrowserView streamUrl={`${base}/live?ticket=t`} style={{ maxWidth: "100%" }} />, { company: co });
    socket.held.socket!.onmessage!({ data: frameOf(640, 400, [1, 2, 3, 4]) });
    await waitFor(() => expect(screen.getByTestId("browser-frame")).not.toHaveAttribute("hidden"));
    socket.held.socket!.onclose!();
    expect(await screen.findByText("The live view was lost. Reconnecting…")).toBeInTheDocument();
    // It comes back on its own: the ticket in the address is good for a minute.
    await waitFor(() => expect(socket.opened.length).toBe(2), { timeout: 3000 });
    socket.held.socket!.onmessage!({ data: frameOf(640, 400, [5, 6, 7, 8]) });
    await waitFor(() => expect(screen.queryByText("The live view was lost. Reconnecting…")).toBeNull());
  });
});
