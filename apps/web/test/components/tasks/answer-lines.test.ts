import messages from "@/messages/en.json";

/**
 * The section "What your answer does" has 1 line for each button of the card. A person reads the line to learn what
 * the button does, so the line starts with the label of the button. A new label fails here until the line has it.
 */
const BUTTON_OF_LINE: Readonly<Record<string, keyof typeof messages.interactions>> = {
  approveOnceOnly: "approveOnce",
  approveOnce: "approveOnce",
  approveRemembers: "approve",
  approveAllow: "approveAndAllow",
  approveAllowConnection: "approveAndAllowConnection",
  allowSetting: "approveAndAllowTool",
  declineTool: "decline",
  approveHire: "approve",
  declineHire: "decline",
  approveNewGoal: "approve",
  declineNewGoal: "decline",
  approveGoalChange: "approve",
  declineGoalChange: "decline",
  approveGoalEnd: "approve",
  declineGoalEnd: "decline",
  approveNorthStar: "approve",
  askNorthStarChange: "askForAChange",
  askFirstNorthStarChange: "askForAChange",
  approveHypothesis: "approve",
  declineHypothesis: "decline",
  approvePacing: "approve",
  declinePacing: "decline",
  approveSchedule: "approve",
  declineSchedule: "decline",
};

describe("the lines of What your answer does", () => {
  const held: Record<string, unknown> = messages.interactions.held;

  it("has a button for each line that says what an approve, a decline or a change asked does", () => {
    const lines = Object.keys(held).filter((key) => /^(approve|decline|ask)/u.test(key));
    expect(lines.filter((key) => !(key in BUTTON_OF_LINE))).toEqual([]);
  });

  it.each(Object.entries(BUTTON_OF_LINE))("%s starts with the label of the button %s", (line, button) => {
    const start = `${messages.interactions[button] as string}: `;
    expect(String(held[line]).slice(0, start.length)).toBe(start);
  });
});
