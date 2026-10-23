# Hindsight OS design rules

The code in `apps/web` and `packages/ui` cites this file. It is short on purpose: a rule that cannot be checked in
review is a preference, and a preference is what every page drifts away from. `scripts/check-design-tokens.mjs`
enforces the mechanical half of what is below; the rest is for the person reviewing.

## Where values live

`packages/ui/src/tokens.css` is the only place a colour, radius, shadow or type scale is written down. Components
use the utilities Tailwind generates from it (`bg-card`, `text-status-done`, `rounded-lg`). No hex, no palette
class (`text-zinc-400`), no arbitrary radius in a component. The chart palette is the one exception the lint allows,
because there the colour is the data's identity.

## The vocabulary

1. **Lists use glyphs and relative time; detail pages use badges and absolute time.** A row carries a
   `TaskStatusGlyph` or `RunStatusGlyph` and a `RelativeTime` ("21m", "3d", "Oct 12", the instant in `title`). A
   task page or a run page carries `TaskStatusBadge` and `formatDateTime`. Never both in the same place.
2. **One filled primary button per page header.** Everything else is `outline`, `ghost` or an icon button. A
   second filled button is a second thing shouting.
3. **Section headings are `SectionLabel`.** 11px small caps, muted, a count in tabular figures, an action on the
   right. Page titles live in the page header, not in the body; the body never repeats the page's name.
4. **A blocked reason is a glyph and a pill in a list; the sentence is on the task.** A list of forty sentences
   is a list nobody scans. `BlockedPill` says the kind and how long; the sentence lives in the row's `title` and
   on the task page, pinned above the composer.
5. **Agents are `Identity`; people are `Avatar`.** A rounded square with a face on one of ten gradient pairs
   chosen by the agent's id; a circle of initials on the brand gradient for a person. A thing that is neither (a
   skill, a company) is `Identity` with `plain`.
6. **Cards are `rounded-lg` (12px).** Surfaces separate by a hairline border or by spacing, not both; the page
   background is one step darker than the card so a card reads as a surface without a heavy edge.
7. **Nothing but identity and the one primary paints the brand gradient.** Not the active nav item, not a chip,
   not a heading.
8. **Machine values look machine-made.** Identifiers, run ids, model names, token counts and money use
   `font-mono` or `tabular-nums` and the formatters in `apps/web/src/lib/format.ts`.
9. **Words are part of the system.** One name per concept: task, agent, company, run, routine, case. Buttons name
   the action ("Hire agent", not "Submit"). Empty states say what to do first. Every string is in `en.json`, and
   the test mock fails on a key that is not.

## Density

A list row is 36px: a 16px glyph, 13px text, 12px metadata, 12px side padding. A table is for data that needs
columns compared; a list is for things that are opened. A page's toolbar is one `Toolbar` row: search, view
segment, filter, sort, group.

A board card is the row turned sideways and nothing more: identifier, a two-line title, the waiting or blocked
pill when there is one, the assignee's mark. No priority, no sentence, no time. Columns are a fixed 260px with the
status glyph and colour in a sticky header, a faint wash of the same colour on the body, ten cards then "Show 10
more"; an empty lane folds to a rail. The board scrolls inside a bounded area so the headers stay and the scrollbar
is reachable.

## Shell

The sidebar is the company's home: its mark and name at the top, ten entries in three groups, the viewer's recent
tasks, the running signal, and the viewer's account at the bottom. Inside a company there is no global header; each
page carries a 48px header with the section name, a breadcrumb for detail pages, and its actions. Settings is an
area with its own left `SubNav`, not a page with buttons.
