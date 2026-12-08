# Inbox writing replay

Run this manual evaluation when the inbox wake or its writing skills change. It uses model inference through a signed-in Claude Code CLI. CI can test the prompt wiring and recorded decisions deterministically.

From the root of the candidate checkout, set BASELINE to a second checkout with dependencies installed, then run the following commands. Keep both checkouts at the versions under comparison until generation finishes.

```sh
EVAL=apps/server/eval/inbox-writing
python3 "$EVAL/replay.py" generate "$BASELINE" --count 1 > /tmp/inbox-before.json
python3 "$EVAL/replay.py" generate . --count 3 > /tmp/inbox-after.json
python3 "$EVAL/replay.py" review /tmp/inbox-before.json /tmp/inbox-after.json > /tmp/inbox-review.json
```

Each sample starts a new Claude process in an empty temporary directory with customizations, tool use, MCP servers and session persistence disabled. The fixture uses the checkout’s real `buildRunPrompt`, its role system prompt and the bodies of the two installed writing skills in inline mode. One instruction captures the body the agent would send. Facts and review material are supplied to the prompt. This exercise measures composition given those inputs. Inbox delivery, acquisition of accurate state, rendering of real artifacts, and private-turn recovery need integration tests.

The reviewer receives the exchange, facts, visible material, reader’s need and randomly lettered drafts in a fresh session. It has no source labels, prompt, sample number, file path, or implementation details. Each judgment records the first sentence answering the reader, a deletable line, whether the message sounds like a colleague, factual and style flags, and a preferred draft. A false decision claim or unanswered direct question fails. The key in each saved review decodes the letters after grading. Variant 0 is the first input file. This is model review, with no human reader study.

The six audit-derived fixtures reconstruct the circumstances using invented work titles, turns, and reserved example URLs. Historical evidence in `cases.json` distinguishes quotations preserved in the audit from descriptions where the original message body is unavailable. Six additional fixtures exercise custom teams. The first pass held back the welcome desk and archive scenarios. After the missing-scan failure informed a skill edit, the second pass added the oral-history and ceramics scenarios. After that report was available, the third pass introduced the weaving and display-lighting scenarios. These last two were written after the production guidance was fixed, so neither scenario informed that edit. The custom cases have no historical outgoing message.

## Recorded comparison

The old prompt came from commit `3fb82257`. All drafts and judgments used Claude Code 2.1.218 and reported `claude-sonnet-5`. Input digests cover the assembled system prompt, run prompt and capture instruction. Generated email addresses have been pseudonymized.

| Files | What was compared |
| --- | --- |
| `baseline.json` | One draft per scenario from the old prompt. |
| `revised.json`, `review.json` | Three drafts per original scenario from the first revision of the skills and wake. The blind reviewer saw those three and the baseline. |
| `final.json`, `final-review.json` | Three new drafts per scenario after the additional instruction covering unverified events, button authority and unassigned commitments. The blind reviewer saw those three and the baseline. |

The second pass is preserved at commit `799dbb6c`. Two of three preview replies then offered to mark the review approved on the boss’s behalf. In the third pass, all three gave the verified revision link and correctly said that the boss could use the approval button. None offered to act on the boss’s behalf.

The third-pass blind reviewer preferred a revised draft in all twelve comparisons. Each comparison included three revised candidates and one baseline. The reviewer rated 32 of 36 revised drafts and five of twelve baseline drafts as sounding like a colleague who understood the exchange. It flagged a wrong decision or unanswered direct question in zero revised drafts and two baseline drafts. These figures describe the reviewer’s judgments within this sample. The candidate counts differ, and the reviewer accepted some inaccurate claims.

The new held-out scenarios exercised a technical constraint and a decision between two acceptable options. All three weaving drafts addressed the narrow loom’s width limit and offered the wider loom on Friday. All three lighting drafts recommended the neutral lamp and explained the visibility trade-off. On the format correction, the reviewer preferred a 61-word draft over a 23-word alternative because it explained that the previous request was closed and the rendered preview was still pending.

**The writing replay still fails the release criterion.** A reserved pickup and a missing handoff scan establish no departure status. All three courier drafts said the maps had not left. All three schedule updates correctly reported the saved times and missing reading, then promised monitoring or a later report without evidence of an assignment to do that. Two optional-map replies claimed the default was already set, although the fixture establishes only permission to choose and a planned blue print run. Two script reviews quoted the entire attachment. The release decision should account for these findings even though the blind reviewer preferred a revised draft in each of those cases.
