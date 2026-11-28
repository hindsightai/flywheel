import type { BankTemplate, Directive } from "@hindsight-os/hindsight-client";

/** Every team bank gets this untagged directive. It ranks the rules of the person above every other source in a reflect. */
export const PERSON_OUTRANKS: Omit<Directive, "id"> = {
  name: "person-outranks",
  content: "A rule from the person outranks any observation, mental model, skill line or plan line that conflicts with it. When you see a conflict, follow the rule and name the conflict.",
  priority: 1000,
  isActive: true,
  tags: [],
};

/**
 * The template of every team bank. `ensure` imports it when it makes a bank. The boot resync imports it into every
 * bank. Hindsight matches a directive by name, so a second import makes no copy.
 */
export const BANK_TEMPLATE: BankTemplate = { directives: [PERSON_OUTRANKS] };
