# Writing "How this channel does it"

Each stage skill has a section "How this channel does it", with the headings it must answer. Write it from the channel study, what the boss said in the discovery, and what the boss picked at the checkpoints. Change a stage skill as `changing-how-the-team-works` says. Read a stage skill with `get_skill` and its slug when your task does not hold it.

## What each section covers

- The look in `designing-and-animating-a-video` also holds what every video shares: the logo, the banner and the avatar, and who may change them; the palette and what each colour means; a signature move and its sound; and the mascot when the channel has one (what it looks like, what it does, the largest share of shots it may be in).
- The look names the type: which faces, and for what. The engine loads its faces from `$VIDEO_ENGINE/engine/fonts/`. Name what the channel uses, and allow no other face on screen.
- The look says how a shot shows its subject: drawn people, objects and places, generated images, real photos or footage, and how much care a frame gets at phone size. Set it against the field: the Editor's contact sheets of the most-viewed videos on the subject.
- When the channel has a house look, the look gives the shape a video in it follows, as beats.
- The look also says the aspect ratio and the resolution the channel publishes at.
- The captions say the size, the colours, the colour of the spoken word, where the captions sit, and whether numbers go in the captions or on the picture.
- The sound starts from the engine's mix at the format's loudness. Change it only with a reason.
- The voice says who appears to speak, how formal the narration is, and whether it says "you", "we" or neither.
- The length in `writing-and-reviewing-a-video-script` says the shortest and the longest a video may be, for each format.
- Say in each section what the channel never does there, so a reviewer can refuse it.

The Editor writes `videos/channel.json` from the section of `designing-and-animating-a-video`.

## How to write a line

- Measure before you decide. The Researcher names the comparable channels and their best videos. The Editor can download a few with `clip fetch`, and run `check_motion.py` on them for the motion pace, `qc loudness` for the mix, and count the words a second from the word times `clip fetch` writes for the narration pace. Add the numbers to the `channel-study` document.
- Do not copy another channel's decisions. Say what the winning videos do, then decide what this channel does.
- Write each line as something a reviewer can check, such as a limit on how long one idea holds the screen.
- Give each line a `Why:` that cites the channel study, a task or the numbers. Rewrite a line in place when it changes, and delete what a change replaces. The versions of the skill keep the history.
- A line may leave a choice open while the channel is new, such as the look. Then each video's brief names the value, its work product records it (`choices-of-a-video.md` in `working-on-the-youtube-channel`), and the team compares the values by their numbers.

## Changing a line later

- When what the boss said changes how a stage is done, change the section of that stage's skill, with the date and the boss's words in its `Why:` line. Feedback is input you weigh against the numbers. A rule the boss set is a rule.
- Change one line at a time, when the numbers say the old one was wrong. Put the change in the plan with the reading that caused it.
