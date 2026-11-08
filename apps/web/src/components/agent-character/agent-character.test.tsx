import { render, screen } from "@testing-library/react";

import { AgentCharacter } from "./agent-character";
import { getCharacters } from "./character-registry";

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
});
