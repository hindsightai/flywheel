import { describe, expect, it } from "vitest";
import { agentActionSentenceKey, agentActionTool, shapeOf } from "../../src/api/agent-actions";

describe("agent action sentences", () => {
  it("reads a tool call as the use of the tool the path names", () => {
    expect(agentActionSentenceKey("POST /agents/me/tools/notion__search_pages/call")).toBe("useTool");
    expect(agentActionTool("POST /agents/me/tools/notion__search_pages/call")).toBe("notion__search_pages");
  });

  it("names no tool for any other action", () => {
    expect(agentActionTool("POST /agents/me/tasks")).toBeNull();
    expect(agentActionSentenceKey("POST /agents/me/tools/a/b/call")).toBeNull();
  });

  it("reads an edit_skill call with a real slug as the change of 1 part of a skill", () => {
    const action = `POST ${shapeOf("/api/v1/agents/me/skills/writing-a-script/edit")}`;
    expect(action).toBe("POST /agents/me/skills/writing-a-script/edit");
    expect(agentActionSentenceKey(action)).toBe("editSkill");
    expect(agentActionSentenceKey("POST /agents/me/skills/a/b/edit")).toBeNull();
  });
});
