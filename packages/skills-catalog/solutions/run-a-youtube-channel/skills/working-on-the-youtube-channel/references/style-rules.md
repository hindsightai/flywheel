# A channel's style rules

Every channel decides these for itself. A video is judged against the decisions, so the decisions come first. The Producer writes them in a document of the team, `style-rules`, and keeps them current. The Editor writes `videos/channel.json` from them.

The rules hold only what the channel shares on purpose. Every video still draws its own world, sets, props and characters (`designing-and-animating-a-video`, Every video draws its own art).

## What the rules have to decide

The shared identity, used in every video:

- The name and the handle, spelled the same way everywhere they show.
- The logo, the banner and the avatar, and who may change them.
- The type: which faces, and for what. The engine's stage loads a rounded display face and a hand-lettered face (`$VIDEO_ENGINE/engine/fonts/`). Name what the channel uses, and allow no other face on screen.
- The captions: the format's caption layout, the size, the colours, the colour of the spoken word, and where the captions sit. Whether numbers go in the captions or on the picture.
- The mix: the engine's mix at the format's loudness, unless the rules give a reason to change it.
- The music: the moods and the feel (they go in `channel.json`), the instruments that suit them, and what the music does on the beats.
- The narrator: who appears to speak, how formal they are, whether the narration says "you", "we" or neither, and the voice and its style (they go in `channel.json`).
- The humour: how much, of what kind, and who lands it (the narrator, a mascot, the picture).
- How a video opens: what the first seconds must do before the viewer may leave.
- The pace: how long one idea may hold the screen, and the motion pace as numbers `check_motion.py` can measure.
- The aspect ratio and the resolution the channel publishes at.
- The length bands: the shortest and the longest a video may be, for each format.
- The picture: how a shot shows its subject (drawn people, objects and places, generated images, real photos or footage), and how much care a frame gets at phone size. Set it against the field: the Editor's contact sheets of the most-viewed videos on the subject.
- What the channel never does. Name the things, so a reviewer can refuse one.

A house look, when the channel has one:

- The look, from `designing-and-animating-a-video` (`styles.md` and the look files), with its palette, line, texture, type and motion, and what each colour means.
- A signature move or transition, and its signature sound, always the same.
- A mascot, when the channel has one: what it looks like, its props, what it does (it stands in for the viewer, opens the inside view, reacts, takes the hit), whether it speaks, and the largest share of shots it may be in. Its rig lives in each project's `scenes/` folder. It is never redrawn for one video.
- The shape a video in the house look follows, as beats.

A house look is one option, not a rule, while the channel is new. Videos also try other looks and other ways of telling the story. Each video records its look in the `look` field, so the Producer can compare the looks by their numbers. Settle on a look only when the numbers favour it, and keep testing new ones as trends move.

## Deciding them

Do not copy another channel's rules. Watch what is winning in this subject, say what those videos do, and then decide what this channel does.

Measure before you decide. The Researcher can name the comparable channels and their best videos. The Editor can download a few with `clip fetch` and run `check_motion.py` on them for the motion pace, `qc loudness` for the mix, and the words a second in the transcript `clip fetch` writes (its word times) for the narration pace. Write the measured numbers next to the rule they set.

Write each decision as something a reviewer can check. "Fast paced" cannot be checked. A limit on how long one idea holds the screen can be.

Give each rule a `Why:` line that cites a finding, a task or the numbers. Rewrite a rule in place when it changes. Delete what a change replaces. The document's versions keep the history.

## Changing them

A rule changes when the numbers say the old one was wrong. The change goes in the plan with the reading that caused it.

One change at a time. Change the opening and the pace in the same week, and nobody can say which one moved the number.

The boss's feedback on a video is input the Producer weighs against the numbers. A rule the boss set is a rule. Record each one with the boss's date and words.
