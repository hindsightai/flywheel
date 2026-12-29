import {expect, it} from "vitest";
import {DELIVERY_OWNER} from "../../src/runtime/prompt/execution";
import {planSection} from "../../src/runtime/prompt/plan";

it("keeps the decision to commit with the owner without requiring universal planning", () => {
  const context = planSection({plan:{byLead:true, optionalPlanning:true, body:"", businessFunctionId:"example"}} as Parameters<typeof planSection>[0]).join("\n");
  expect(context).not.toMatch(/keep working without waiting/i);
  expect(DELIVERY_OWNER).not.toMatch(/give specialists real work|cannot proceed safely|start the first action/i);
  expect(DELIVERY_OWNER).toContain('decisionScope');
  expect(DELIVERY_OWNER).toMatch(/bounded request.*directly/i);
  expect(DELIVERY_OWNER).not.toMatch(/signup|sales funnel|enterprise|vectorize|battlecard/i);
});

it("distinguishes missing evidence from an opportunity to replace an existing system", () => {
  expect(DELIVERY_OWNER).toMatch(/missing access.*existing/i);
  expect(DELIVERY_OWNER).toMatch(/request_access.*permitted/i);
  expect(DELIVERY_OWNER).toMatch(/provisional.*without waiting/i);
  expect(DELIVERY_OWNER).not.toContain("For measurable goals, propose a target");
});
