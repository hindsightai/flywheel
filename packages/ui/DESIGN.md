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
   skill, an organization) is `Identity` with `plain`.
6. **Cards are `rounded-lg` (12px).** Surfaces separate by a hairline border or by spacing, not both; the page
   background is one step darker than the card so a card reads as a surface without a heavy edge.
7. **Nothing but identity and the one primary paints the brand gradient.** Not the active nav item, not a chip,
   not a heading.
8. **Machine values look machine-made.** Identifiers, run ids, model names, token counts and money use
   `font-mono` or `tabular-nums` and the formatters in `apps/web/src/lib/format.ts`.
9. **Words are part of the system.** One name per concept: task, agent, organization, run, routine, case. Buttons name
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

The rail is the organization's menu, on every page inside an organization. From the top:

1. One switcher. It shows the organization in small type over the team in large type, the team's waiting count
   and a status dot. The dot is green while an agent of the team works now. Its menu lists every team with its
   waiting count and its state in a word, then Add a team. The organization comes last in quiet type: its name
   and Create an organization, or the list of organizations when there are more than one.
2. Search, Home and Waiting on you. With two teams or more, Home opens the organization overview. With one
   team, it opens the dashboard of that team. Waiting on you carries
   the organization's count in the warning tokens.
3. The team's rows: Work in progress, Tasks and Published work, each with its count. Then the business functions,
   then up to five agents and All agents, then Team settings.
4. The running signal, when something runs.
5. The account menu: Organization settings, the theme and the account.

Each agent row says its state in a word: working, idle, paused, needs help or approval. A dot repeats the state.
Needs help and approval take the warning colour. An amber count says what of the agent waits on the person. Every
count has its own words for a screen reader, such as ", 2 items". On a task page the rail marks the row the person
came from, or the team's Work in progress row, with `aria-current="location"`.

The rail is 240px wide, or 56px as the icon rail. The icon rail keeps the number on Waiting on you and the dot on
the team. Below `md` the rail is the icon rail, and a menu button in the page header opens the full rail as a
drawer.

The first stop of the keyboard on every organization page is a Skip to content link. It moves focus past the rail.

There is no global header. Each page carries a 48px header with the section name, a breadcrumb for detail pages,
and its actions. Organization settings keeps the rail. Its sections are a second `SubNav` column beside the rail,
with a Back to the team link at the top and the technical pages under a closed Advanced group. Below `md` the
sections are a select.

Every dropdown menu item draws a ring in the ring token on keyboard focus, because the focus fill alone is too
faint to see.
