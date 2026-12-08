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

The six audit-derived fixtures reconstruct the circumstances using invented work titles, turns, and reserved example URLs. Historical evidence in `cases.json` distinguishes quotations preserved in the audit from descriptions where the original message body is unavailable. Four additional fixtures exercise custom teams. The first pass held back the welcome desk and archive scenarios. After the missing-scan failure informed a skill edit, the final pass added the oral-history and ceramics scenarios without sharing them with the writer of the instructions. The custom cases have no historical outgoing message.

## Recorded comparison

The old prompt came from commit `3fb82257`. All drafts and judgments used Claude Code 2.1.218 and reported `claude-sonnet-5`. Input digests cover the assembled system prompt, run prompt and capture instruction. Generated email addresses have been pseudonymized.

| Files | What was compared |
| --- | --- |
| `baseline.json` | One draft per scenario from the old prompt. |
| `revised.json`, `review.json` | Three drafts per original scenario from the first revision of the skills and wake. The blind reviewer saw those three and the baseline. |
| `final.json`, `final-review.json` | Three new drafts per scenario after the evidence and attachment guidance changed. The blind reviewer saw those three and the baseline. |

The blind reviewer preferred a revised candidate in eight of eight first-pass comparisons and nine of ten final comparisons. Each comparison included three revised candidates and one baseline, so these counts cannot establish an improvement rate. The final reviewer judged 27 of 30 revised drafts and six of ten baseline drafts to sound like colleagues who understood the exchange. It flagged a wrong decision or unanswered question in eight revised drafts and three baseline drafts.

On the final held-out scenarios, the reviewer preferred the baseline for the interview playback question and the revision for the glaze trial. All three revised interview answers identified the permitted recording and the limitation on the longer version. All three opened with an unnecessary announcement that the agent could answer. The glaze trial needed both the color difference and one-day delay. The selected draft retained those details. For the format correction, the reviewer preferred a 73-word answer to a 23-word alternative because it identified the closed Markdown request and said the preview was still pending.

**The writing replay failed the release criterion.** All three preview replies gave the verified revision link, but two said the Editor would mark the review approved after the boss indicated that it looked right. All three analytics replies gave the saved schedule and acknowledged the missing reading, then made unverified follow-up commitments. All three script reviews quoted the attached script in full.

Checking drafts against the recorded facts also exposed mistakes the automated reviewer accepted. All three courier replies asserted that the maps had not left. The evidence establishes a reservation and the absence of a handoff scan. Two optional-map replies claimed that the default was already set. One withdrawal reopened a settled decision and asked the boss which path to take. These errors survived the edit to the writing guidance.
