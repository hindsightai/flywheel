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
- the identity and the look;
- the narrator and the narration style;
- the sound palette, and the moods of the music (a few of the moods in `$VIDEO_ENGINE/engine/sounds.py`);
- the style of the titles and the descriptions (`packaging.md`);
- the first topics, ranked, from the Researcher's evidence: enough for the first weeks at the pace the plan gives.

Research first. The Researcher names the comparable channels and what wins on them. Add what you find to the `channel-study` document, with the links and the numbers: what to take and what to do differently.

Then write the section "How this channel does it" of each stage skill (below), and the registry entry (`channel-registry.md`) with the status "being set up". The Editor writes `videos/channel.json` from the section of `designing-and-animating-a-video`.

### How this channel does it

Each stage skill has the section, with the headings it must answer. Write it from the channel concept, the channel study and what the boss said. Change a stage skill as `changing-how-the-team-works` says.

- The look in `designing-and-animating-a-video` also holds what every video shares: the logo, the banner and the avatar, and who may change them; the palette and what each colour means; a signature move and its sound; and the mascot when the channel has one (what it looks like, what it does, the largest share of shots it may be in).
- The look names the type: which faces, and for what. The engine loads its faces from `$VIDEO_ENGINE/engine/fonts/`. Name what the channel uses, and allow no other face on screen.
- The look says how a shot shows its subject: drawn people, objects and places, generated images, real photos or footage, and how much care a frame gets at phone size. Set it against the field: the Editor's contact sheets of the most-viewed videos on the subject.
- When the channel has a house look, the look gives the shape a video in it follows, as beats.
- The captions say the size, the colours, the colour of the spoken word, where the captions sit, and whether numbers go in the captions or on the picture.
- The sound starts from the engine's mix at the format's loudness. Change it only with a reason.
- The voice says who appears to speak, how formal the narration is, and whether it says "you", "we" or neither.
- The look also says the aspect ratio and the resolution the channel publishes at.
- The length in `writing-and-reviewing-a-video-script` says the shortest and the longest a video may be, for each format.
- Say in each section what the channel never does there, so a reviewer can refuse it.
- Measure before you decide. The Researcher names the comparable channels and their best videos. The Editor can download a few with `clip fetch`, and run `check_motion.py` on them for the motion pace, `qc loudness` for the mix, and count the words a second from the word times `clip fetch` writes for the narration pace. Add the numbers to the `channel-study` document.
- Do not copy another channel's decisions. Say what the winning videos do, then decide what this channel does.
- Write each line as something a reviewer can check, such as a limit on how long one idea holds the screen.
- Give each line a `Why:` that cites the channel study, a task or the numbers. Rewrite a line in place when it changes, and delete what a change replaces. The versions of the skill keep the history.
- A line may leave a choice open while the channel is new, such as the look. Then each video's brief names the value, its work product records it (`choices-of-a-video.md`), and the team compares the values by their numbers.
- Change one line at a time, when the numbers say the old one was wrong. Put the change in the plan with the reading that caused it.

## 3. The first video

One video first, before the channel exists and before the pace starts. The boss sees what the team makes before anything is public.

- The team makes it through the stages like any video (`stages-of-a-video.md`).
- Nothing is published. The channel may not exist yet.
- The rule on every video holds it for the boss. The boss watches it and approves it or asks for a change. A change is the next version of the same video.
- When what the boss said changes how a stage is done, change the section "How this channel does it" of that stage's skill, with the date and the boss's words in its `Why:` line. Feedback is input you weigh against the numbers. A rule the boss set is a rule.

## 4. Create the channel

When the first video is approved:

1. The Publisher creates the channel as a Brand Account under the business Google sign-in, with the chosen name and handle. It checks the handle Studio shows against the registry, sets up the channel page from the approved text, and verifies the channel. None of this is a step for the boss.
2. For each payout step not yet done (the AdSense payment link), ask the boss once with `request_approval`, and keep working meanwhile. Update each step's status in the registry.
3. Set the registry entry to "running", with the handle, the cadence, the budget, and a `Why:` line that cites the boss's approval.
4. Start the cadence. The first video goes out at the first slot.

## Pausing or stopping the channel

Set the registry status to "paused", with a `Why:` line. The Producer starts no new videos, and the Publisher uploads nothing. Deleting the YouTube channel is the boss's decision. Ask with `request_approval`.
