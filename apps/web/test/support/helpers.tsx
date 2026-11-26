import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactElement } from "react";
import type { Company } from "@hindsight-os/shared";
import { renderWithProviders } from "./render";

/**
 * The phone-width rule, as a jsdom test can state it. jsdom computes no layout, so this cannot measure real
 * overflow; what it *can* catch is the two mistakes that actually cause it: a fixed pixel width or min-width
 * wider than the viewport, and a table or grid that is not inside its own `overflow-x` container. That is the
 * rule the P3 pages were reviewed against by eye, written down so it is reviewed on every run instead.
 */
export async function expectNoHorizontalOverflow(ui: ReactElement, opts: { company?: Company | undefined; width?: number; settled?: string }): Promise<void> {
  const width = opts.width ?? 390;
  const { container } = renderWithProviders(ui, opts.company ? { company: opts.company } : {});
  // A skeleton is not the layout under review: wait for the loaded page before measuring it.
  if (opts.settled) await within(container).findByText(opts.settled);
  for (const el of container.querySelectorAll<HTMLElement>("*")) {
    const style = el.style;
    for (const prop of ["width", "minWidth"] as const) {
      const value = style[prop];
      const px = /^(\d+)px$/.exec(value)?.[1];
      if (px && Number(px) > width) throw new Error(`${el.tagName.toLowerCase()} has an inline ${prop} of ${value}, wider than ${width}px`);
    }
    const className = typeof el.className === "string" ? el.className : "";
    const minw = /\bmin-w-\[(\d+)px\]/.exec(className);
    if (minw && Number(minw[1]) > width) throw new Error(`${el.tagName.toLowerCase()} has min-w-[${minw[1]}px], wider than ${width}px`);
  }
  for (const table of container.querySelectorAll("table")) {
    const scroller = table.closest("[class*='overflow-x']");
    if (!scroller) throw new Error("a table is not inside an overflow-x container, so it will push the page sideways at phone width");
  }
}

/**
 * One gradient button per view. `Avatar` paints itself with the same gradient token, so the rule is about
 * buttons — the same reasoning the hand-rolled version in approval-detail.test.tsx carries in its comment.
 * Pass the expected label so the test says *which* action is the primary one, not merely that there is one.
 */
export function expectOneGradientButton(container: HTMLElement, label: string): void {
  const gradients = container.querySelectorAll("button.bg-primary-gradient");
  if (gradients.length !== 1) throw new Error(`expected exactly one gradient button, found ${gradients.length}: ${[...gradients].map((b) => b.textContent).join(", ")}`);
  if (!gradients[0]!.textContent?.includes(label)) throw new Error(`the gradient button is "${gradients[0]!.textContent}", expected "${label}"`);
}

/** Pick an option in a `packages/ui` Select by its label and the option's visible text. */
export async function selectOption(label: string, option: string): Promise<void> {
  await userEvent.click(screen.getByLabelText(label));
  await userEvent.click(await screen.findByRole("option", { name: option }));
}
