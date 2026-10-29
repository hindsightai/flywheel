# Which plans are live

The Boss replaced the roadmap on 29 October 2026. **The solution catalog program is the roadmap.**
Nothing agreed before it holds.

## The live set, and nothing else

| File | Phase | State |
| --- | --- | --- |
| `2026-10-28-p12-program.md` | the program, P0 to P6 | live |
| `2026-10-28-p1-delete-the-old-model.md` | P1 | done |
| `2026-10-28-p2-one-function-end-to-end.md` | P2 | done |
| `2026-10-28-p3-measure-from-connectors.md` | P3 | done |
| `2026-10-28-p4-add-the-case-work-type.md` | P4 | done |
| `2026-10-28-p5-stops-and-moving-them.md` | P5 | done |
| `2026-10-29-p6-make-the-catalog-the-entry-point.md` | P6 | in progress |

Read these first, in this order: `2026-10-28-p12-program.md`, then the phase you are working on.

## Every other file here is superseded

The other 29 files belong to the roadmap that ran from 18 October to 27 October 2026. Each one now
carries a banner at the top saying so. They stay in this directory because the specs and the commit
history point at them, and a moved file makes those references rot.

**Read a superseded plan only to learn why some code is the way it is. Never take work from one.**

## The phase numbers collide

This is the trap. The old roadmap numbered its phases P0 to P11e, and the live one numbers P0 to P6.
Six numbers mean two different things:

| Number | The old roadmap | The live roadmap |
| --- | --- | --- |
| P1 | install onboarding | delete the old model |
| P2 | runtime core | one function, end to end |
| P3 | governance and money | measure from connectors |
| P4 | environments and sandboxes (P4a), browsers (P4b) | add the case work type |
| P5 | secrets and tool access (P5a), close (P5b) | stops, and moving them |
| P6 | the rest of Paperclip (P6b) | make the catalog the entry point |

So "the P2 plan" names two files. Always use the full filename, and check the date in it.

## What the live program leaves out

Its own closing section names four things, and they are not a later phase of it: domain skills, the
incident and experiment presets, a connector for every slot, and multi-tenancy and billing. Each one
needs its own program.

`2026-10-22-p7-supervisor.md` is a superseded file, and the supervisor it describes shipped.
`apps/server/src/services/supervision.ts` is live. There is no P7 in the live program.
