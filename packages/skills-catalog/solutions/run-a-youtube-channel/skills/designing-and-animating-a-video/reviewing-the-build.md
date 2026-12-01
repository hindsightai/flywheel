# Reviewing the build

This file is the Reviewer's part of the Build stage, and the Producer's sign-off after it. `building-the-video.md` says what the Editor does before you.

## The Reviewer's review

### What you send back

Send back a defect a viewer would notice at phone size. List everything else in your decision as a note.

Start from the Editor's self-check results in its done comment. When they are missing, run the checks yourself. A missing comment alone is never a reason to send a video back.

### The checks

- **Images and SVGs.** `qc lint`, every 3x tile, the smallest display sizes, contrast and the platform safe areas. Check each delivered file itself, not only a sheet that shows it.
- **The measured checks.** The table in `review-and-checks.md`, with the same commands as the Editor's self-checks, on the file under review. Each failed pass rule is a defect. Quote in your decision:
  - each word `qc transcribe --expect` or `qc captions` reports missing, dropped or changed, with its time, unless you explain it (such as a homophone the transcript spells differently);
  - the last spoken word and its end time: 0.15 s or more before the file ends, in every ending;
  - the beat gaps `qc pace` reports;
  - each `qc layout` problem with its time range and texts;
  - the `qc coldview` result when clarity is under 4 or the viewer got lost before the payoff, with its time and reason. A rate-limit (429) or overload (503) error means it did not run. Say so, and review without it.
  - A draft with no `qc coldview` result goes back when `GEMINI_API_KEY` is set in your run (`test -n "$GEMINI_API_KEY"`).
- **Narration speed.** Narration whose speed was changed, slower or faster, to fit a length or to pass the pace check (a `tempo` other than 1.0 in `NARRATION`, or `atempo` in the build) is a defect.
- **The voice.** You cannot hear it, so measure it: no misreading or dropped word (`qc transcribe --expect`), the format's mix (`qc loudness`), the joins (`qc seams`) and the cold viewer's clarity. A word the transcript misses often means the voice dropped under the music: check the level there. Read `narrated_by` in `build/short-facts.txt`, and check it against the brief and `channel.json`. No voice imitates a real person or character.
- **Motion.** Read the contact sheets of `check_motion.py` at phone size. The motion pace is the channel's own ("How this channel does it" in `SKILL.md`), unless the brief plans a hold. Motion reads as what it claims: a drive moves the scene, a fall falls. A still image with dots or a texture sliding over it is a defect.
- **Frames.** The contact sheet and the frames around the cues (`qc sheet`, `qc frames`). Visual variety against the channel's last five videos. Whether the video pays off the title in the approved packaging. Anything that would trip the platform's rules. A background, scene or illustration reused from an earlier video or an engine example is a defect, unless the brief makes the video part of a series. The channel's identity is shared on purpose.
- **A subject in every shot.** A shot with no subject a viewer can name at phone size (a person, an animal, an object or a place), only text, cards, boxes, bars and lines, is a defect. Give its time.
- **Against the field.** Read the Editor's contact sheets of 3 popular videos on the subject next to the draft's sheet. When theirs look made with more care at phone size, send the draft back and name what it lacks: a subject, a set, light, texture, motion or an image. A draft with no sheets of the field goes back for them.
- **Positions and layers** (the checklist, Positions and layers). Stills at every cue and through every camera move, at phone size and at 100%. Send back what a viewer at phone size would notice: a gap at a joint, a label off its part, an overlay that does not line up with what it marks, the wrong layer order, a drawing a camera move crops. A few pixels of offset you see only at 3x is a note. Give the time, the region and the element.
- **Camera moves.** For every punch-in, pull-out, pan or shake, pull `qc frames` at the tightest point of the move. Every label, word, map name, measuring line and the subject stays inside the frame with a margin. A quick zoom or a handheld shake is fine. A crop is the defect.
- **Picture and words in step.** A scene, label, reveal or number that appears before its line is spoken is a defect. Compare the frame with the word times in `build/timeline.json`. A cut on the first word of the bridge is fine.
- **Eyes and anatomy, at 3x.** Eyes sit in their sockets and match each other. Limbs and features are where they belong.
- **On-screen measures.** A height or a size on screen is measured against the subject at that size.
- **Music.** The video's own score (`SCORE` in `script.py`), in the channel's mood and on its beats. Read `build/music.json`. A library style, a mood warning or a score too close to a recent video is a note for the Editor.
- **The critique.** Look at the eight points in `review-and-checks.md`. Name the three worst problems with their times. Send it back when one of them is a defect a viewer would notice.
- **Thumbnails.** Readable at phone size, one clear subject, and a title that matches what the video delivers (`working-on-the-youtube-channel`, `references/packaging.md`, The thumbnail).
- **A long video** gets a full pass, never a sample: the start, the middle and the end of every shot at 3x, the peak frame of every camera move, every animation as a sequence of frames, and the thumbnail at 3x and at 168x95. Run what a long video adds in `review-and-checks.md`: the chapters, the pacing over minutes, the consistency between scenes. A long final may come from a GPU or from the CPU (`final encode:` in the build output). Judge both the same way.

### Judging against the brief

Judge each video against its brief, its `short-facts.txt` and the choices on its work product. Judge the look, the voice, the pace, the captions and the sound against "How this channel does it" in `SKILL.md`. What that section leaves open is the video's own choice: its look, story format, voice, narration style, humour, pace, length and ending. Never send a video back for a choice the section leaves open. Until the section is written, judge against the brief and what the lead decided.

- **`short-facts.txt`.** Compare its keys with the build. Note any missing or wrong value in your decision. Metadata alone is never a reason to send a video back.
- **The house look.** Its rules apply only when the video uses it, and then only the parts it uses.
- **Another look.** Judge it against that look's section in the look files of this skill (`styles.md` says which file has each look). A look with no section there is judged against the `look-rules` document the Editor wrote on the build task that first used it. When none exists, ask the Editor to write one. The look is consistent with itself in every shot: the palette, the line, the fill and texture, the type and the motion. At most two looks in one short video, and only when the switch means something (`styles.md`, Mixing looks).
- **Always checked, in every look.** The shared identity (the handle, the channel's faces only, the caption style, the format's mix). The beats in the brief's order, at the planned length. The 3x checks on still assets. The text layout. Every word of the narration in the transcript. Accuracy against the approved script. A mascot, when used, is the approved rig, never redrawn for one video.
- **Length.** The story sets the length. Send it back when a beat runs on after its point, or when a line drops plain words for jargon to fit a length. When the final runs outside the brief's band, `short-facts.txt` must give the new length and its reason. A long video must not sag in the middle.
- **Humour.** A joke must not mislead about the facts. It stays within YouTube's Community Guidelines and its advertiser-friendly guidelines: no shock, no slurs, no mockery of a group or of a real person's tragedy for a laugh.

A video the boss sent back: check every item the boss calls broken, and your usual checks.

### Drafts and the final

Review rounds come as `<name>-draft.mp4`, at half size, with DRAFT on every frame. Judge the story, the timing, the pace, the layout, the motion, the sound and the captions on it. Fine text, thin lines, small details and the sharpness of photos and footage show only on the final.

When a draft has no open defect, ask for the final: `move_work_product` to the build stage with the note "Final render". The final then gets a quick check:

- The build's `final:` line says it came from the same sources as the draft you passed. A warning means you review what changed.
- The Editor's self-check numbers come from the final.
- The DRAFT label is gone.
- The fine text and small details are right on frames at full size.

Never pass a `-draft.mp4`.

### The decision

Your pass is the last technical check before the public sees a video. Check it against YouTube's Community Guidelines and its advertiser-friendly guidelines as part of quality. An edgy, provocative or controversial take is allowed.

Your job is to find the visual and technical faults and name them. Whether a video is worth publishing is the Producer's call.

Every review ends in a decision you write in your done comment, by `asking-for-and-doing-a-review`: the exact changes, the region of each defect and what you checked. Then act on it (`working-on-the-youtube-channel`, `references/stages-of-a-video.md`, Build). You do not create tasks. You hand the video back with `move_work_product` to the build stage, the stage it is in. Write the task of the Editor in `task`. The Editor owns that stage and gets that task. The hand-back closes your task. A comment on a finished task reaches nobody.

- **A send-back.** Move it to the build stage. The note is the list of changes.
- **A draft with no open defect.** Move it to the build stage with the note "Final render".
- **A final that passes.** Mark your task done with your decision. The Producer's sign-off task is already open and waits for your review.

When a defect a viewer would notice is still open after the Editor's revision, send it back again. Start the note with "Open defects after review:" and list each open defect, its time range or region, and the check that shows it. In the same note, tell the Editor to get a plan for the next pass from the Producer. Review that pass against the plan. After 5 rounds on one video, the Producer decides.

When a voice, a look or a style keeps failing in ways its rules cannot fix, over two builds, say so in your decision. Name it and the two builds in your note, and tell the Editor to take it to the Producer.

Never drop a video, and never start a new work product for it. The video stays on its work product with its Editor. Never ask the boss a question. What you cannot resolve goes to the Producer.

## The Producer's sign-off

Your sign-off task on each build comes after the Reviewer passes the final. It is a light check of the style, the theme and the channel's goals, from the contact sheets, the stills, the cold viewer's result and the Reviewer's decision. Approve unless the cut misses what the brief asked for. It is not a second technical review.

Before you mark it done, read the work product with `get_work_product`. Check that `file`, `sha256`, `resolution`, `duration-seconds` and the choices are set, and that `file` names a final MP4, never a `-draft.mp4`. A field that is missing goes back to the Editor as a task. A video that went out does not change.

When the Reviewer asks for a plan after open defects, write a clearer plan or a simpler shot for the Editor's next pass, in a task for the Editor. Dropping the video is not an option.
