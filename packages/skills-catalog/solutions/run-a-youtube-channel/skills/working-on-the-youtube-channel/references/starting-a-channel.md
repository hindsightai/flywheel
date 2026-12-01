# Starting a channel

The Producer starts the channel after the boss accepts the plan. The plan holds what the Producer decided from what the boss told the team and from its own research: the subject, the format, the pace. This file is the method, in order.

Creating the channel, its handle and its verification are not steps for the boss. An agent with the business Google sign-in does them. Only the payout details are the boss's.

## 1. Check the concept

Check that the accepted plan answers each of these. Answer what the plan leaves open, and write the answer in the plan (`changing-the-plan`).

- **The audience.** Who watches, and what they already watch. When the boss named no subject, the Researcher proposes a few subjects with a growing audience and the evidence for each, and the Producer picks one.
- **The rules of the platform.** Check the subject against YouTube's Community Guidelines and its advertiser-friendly guidelines. A subject the guidelines limit earns less, or nothing.
- **How it earns.** YouTube ads through the Partner Program, or another program. Another program means another platform account. An agent creates the account. Only its payout details go to the boss.
- **Whether the team can make it.** What the video engine, `imagegen`, `pixel-art` and `clip` can build today. A channel of clips cut from long videos uses `clip`. Real footage needs sources whose licence allows it (`researching-a-video-topic`).
- **The risk to the account.** YouTube may remove the other channels of a Google account when it ends one for severe or repeated breaches of its rules. Say whether the subject carries that risk.

## 2. The channel concept

Write a `channel-concept` document on your task before the first video. It holds:

- a few options for the channel's name, and the one you pick, with the reason;
- the identity and the look (`style-rules.md`);
- the narrator and the narration style;
- the sound palette, and the moods of the music (a few of the moods in `$VIDEO_ENGINE/engine/sounds.py`);
- the style of the titles and the descriptions (`packaging.md`);
- the first topics, ranked, from the Researcher's evidence: enough for the first weeks at the pace the plan gives.

Research first. The Researcher names the comparable channels and what wins on them. Note what to take and what to do differently. Do not copy another channel's rules.

Then write the style rules and the registry entry (`channel-registry.md`) with the status "being set up". The Editor writes `videos/channel.json` from the style rules.

## 3. The first video

One video first, before the channel exists and before the pace starts. The boss sees what the team makes before anything is public.

- The team makes it through the stages like any video (`stages-of-a-video.md`).
- Nothing is published. The channel may not exist yet.
- The rule on every video holds it for the boss. The boss watches it and approves it or asks for a change. A change is the next version of the same video.
- Record what the boss said in the style rules, as feedback with the date and the boss's words. Feedback is input you weigh against the numbers. A rule the boss set is a rule.

## 4. Create the channel

When the first video is approved:

1. The Publisher creates the channel as a Brand Account under the business Google sign-in, with the chosen name and handle. It checks the handle Studio shows against the registry, sets up the channel page from the approved text, and verifies the channel. None of this is a step for the boss.
2. For each payout step not yet done (the AdSense payment link), ask the boss once with `request_approval`, and keep working meanwhile. Update each step's status in the registry.
3. Set the registry entry to "running", with the handle, where the style rules live, the cadence, the budget, and a `Why:` line that cites the boss's approval.
4. Start the cadence. The first video goes out at the first slot.

## Pausing or stopping the channel

Set the registry status to "paused", with a `Why:` line. The Producer starts no new videos, and the Publisher uploads nothing. Deleting the YouTube channel is the boss's decision. Ask with `request_approval`.
