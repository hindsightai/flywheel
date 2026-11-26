import { render, screen } from "@testing-library/react";

import { AgentCharacter } from "../../../src/components/agent-character/agent-character";
import { getCharacters, isNearestCompact } from "../../../src/components/agent-character/character-registry";

const color = { l: 0.66, c: 0.17, h: 25 };

describe("AgentCharacter", () => {
  it("draws an empty box with its name, and puts the box in the registry for the shared canvas", () => {
    const { rerender, unmount } = render(<AgentCharacter color={color} state="idle" size={28} label="Editor, idle" />);
    const box = screen.getByRole("img", { name: "Editor, idle" });
    expect(box).toBeEmptyDOMElement();
    expect(getCharacters()).toHaveLength(1);
    expect(getCharacters()[0]).toMatchObject({ state: "idle", compact: true });
    expect(getCharacters()[0]!.track.current).toBe(box);

    rerender(<AgentCharacter color={color} state="active" size={112} label="Editor, working" />);
    expect(getCharacters()[0]).toMatchObject({ state: "active", compact: false });

    unmount();
    expect(getCharacters()).toHaveLength(0);
  });

  it("lets only the menu icon nearest the pointer look, within 12 pixels", () => {
    // Two 28-pixel icons, 6 pixels apart, as the rail draws them.
    render(
      <>
        <AgentCharacter color={color} state="idle" size={28} label="Writer, idle" />
        <AgentCharacter color={color} state="idle" size={28} label="Editor, idle" />
      </>,
    );
    const [writer, editor] = getCharacters();
    const at = (top: number) => ({ left: 12, right: 40, top, bottom: top + 28, width: 28, height: 28, x: 12, y: top, toJSON: () => ({}) });
    jest.spyOn(writer!.track.current!, "getBoundingClientRect").mockReturnValue(at(458) as DOMRect);
    jest.spyOn(editor!.track.current!, "getBoundingClientRect").mockReturnValue(at(492) as DOMRect);
    // On the top edge of the Editor icon, 8 pixels below the Writer icon: only the Editor looks.
    expect(isNearestCompact(editor!.id, 30, 494, 12)).toBe(true);
    expect(isNearestCompact(writer!.id, 30, 494, 12)).toBe(false);
    // 10 pixels right of the Editor icon: still near enough.
    expect(isNearestCompact(editor!.id, 50, 505, 12)).toBe(true);
    // 20 pixels right: nobody looks.
    expect(isNearestCompact(editor!.id, 60, 505, 12)).toBe(false);
  });
});
