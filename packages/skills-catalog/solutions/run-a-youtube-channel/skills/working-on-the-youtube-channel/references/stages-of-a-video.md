# The stages one video moves through

One video is one work product. Its type starts with four stages: fact sheet, script, build and upload. The Producer may change the stages: `add_stage` puts a new stage before another one, `remove_stage` takes one out once no open video is in it, and `update_stage` changes what a stage does, who owns it or which skill it uses. `list_stages` gives the stages the channel has now. Each stage has an owner. The owner gets the task that another agent wrote for the stage. Each stage has a skill with its method, and every run of a task of the stage holds it, the review tasks included. This file says how a video moves from stage to stage.

A review is a step inside a stage, not a stage of its own. A step is a task on the same work product: `create_task` with `workProductId`, assigned to the agent who does the step. The work product waits for every open task before it moves. The last done of a stage moves the work product to the next stage. An agent that cannot create tasks hands a step back with `move_work_product` to the stage the work product is in. The owner of that stage then gets a new task with the note.

So one rule holds every hand-on inside a stage: **create the next task before you mark your own task done.** When you mark your task done and no other task of the work product is open, the work product moves to the next stage. A build that moves on before its review reaches the boss unreviewed.

## Starting a video

The Producer starts each video. It picks the topic from the top of the Researcher's ranked list and from the plan, and decides the angle and what the viewer must get in the first seconds.

Keep screened-out pitches on the ranked list. When the team starts drafting a selected video, it needs a work product. Link the draft and its tasks to the existing video or create the video before drafting. If the team abandons that draft, even after several revisions, the stage owner or Producer uses `stop_work_product` with the reason.

1. Create the work product with `create_work_product`. Give a title that names the subject, the `topic`, and the other required fields with the values the plan sets: the planned length in `duration-seconds` and the format's `resolution`. Give the planned `hook` when the plan compares hooks. The Editor corrects them at the script and the build. In `task`, write the task of the fact sheet stage for the Researcher.
2. Write the brief as the first version of the deliverable with `write_deliverable`, with the note "Brief". The brief holds the topic and the angle, the format and the length band, what the viewer must get in the first seconds, the test value when a test runs, and the look and the voice when you want them, or "the Editor's choice". Leave how it is written and built to the Editor.
3. The Researcher gets the task that you wrote.

## Fact sheet

The Researcher owns it. It leaves with the claims the script may use, and with the claims the evidence does not support written down as cut (`researching-a-video-topic`). The fact sheet is a document on the Researcher's task, named `fact-sheet`, because the viewer never receives it. The resolution names the document.

When the video makes no claim about the real world, the Researcher says so in one line and marks the task done.

## Script

The Editor owns it.

1. The Editor writes the script (`writing-and-reviewing-a-video-script`) and the packaging (`packaging.md`). It writes both into the deliverable as a new version. It sets `hook`, `story-format` and the planned `duration-seconds`.
2. Before it marks its task done, it checks the open tasks on the video. Reuse the Producer's open script review or create one when none exists.
3. The Producer reviews the script before anybody builds, because a problem found after the build costs a full render. It checks the story and its hook against the brief, every claim in the narration and the packaging against the fact sheet (a claim without a source there is a defect), the section "How this channel does it" of the script skill, the packaging, and for a long video the flow of the whole video.
4. When the boss needs to approve revised wording, replace the pending request in the same conversation. Identify the exact revision. Link the approved revision in the Build handoff. To approve, the Producer marks its review task done. The script stage then moves the work product to the build stage.
5. To ask for changes, the Producer creates a task for the Editor on the work product with the list of changes, then marks its own task done. The Editor fixes the script, writes a new version, creates a new review task for the Producer, and marks its task done.

A script that cannot be built as written comes back here. Name the line and the reason.

## Build

Before recording, the Editor opens the approved revision linked in the Producer's handoff. If two approved cards differ, pause recording. Ask the Producer to select one approved revision and link it in the handoff. Resume recording from that revision. New wording follows the normal approval policy.

The Editor owns it. The build stage holds three kinds of task: the Editor's build, the Reviewer's review, and the Producer's sign-off.

1. The Editor builds the video (`designing-and-animating-a-video`, `building-the-video.md`), first as a draft for the review rounds. It runs the self-checks on the draft. It hands over the draft MP4 without the flag, then writes the version. It creates the Reviewer's review task on the work product. Then it marks its own task done.
2. The Reviewer reviews it with measurements (`inspecting-a-video-before-it-goes-out`, and `reviewing-the-build.md` of `designing-and-animating-a-video`). It cannot create tasks. To send a fix back, it moves the work product to the build stage with `move_work_product`. The list of changes is the note, and `task` holds the task of the Editor. When a draft has no open defect, it does the same with the note "Final render". The Editor gets each task. The send-back closes the task of the Reviewer.
3. The Editor fixes, or renders the final, and runs the self-checks again. It hands over a new draft without the flag, or the final with `deliverable: true`, then writes the version. It creates a new review task for the Reviewer, and marks its own task done. With the final, it also creates the Producer's sign-off task, blocked by that review (`blockedByTaskIds`).
4. When the final passes, the Reviewer marks its own task done. The sign-off task then starts.
5. The Producer gives a light final sign-off on the style, the theme and the channel's goals. It reads the Reviewer's decision, the contact sheets, the stills and the cold viewer's result. It is not a second technical review. It approves unless the cut misses what the brief asked for. Before it marks its task done, it checks that every field is set (`file`, `sha256`, `slot` and the choices), because a video that went out does not change. The server sets `sha256` when the Editor hands over the final with `deliverable: true`.
6. The rule "Hold every video for my approval before it goes out" holds the Producer's done for the boss. The boss sees the deliverable (the packaging) and the video. When the boss approves, the work product moves to the upload stage. When the boss asks for a change, the work product comes back with the boss's note, and the Editor fixes it.

The Editor does not change what the script says. A line that cannot be built as written goes back to the script stage with `move_work_product`, with the reason.

A long video adds its thumbnail options and its titles, made by the Editor in the build stage and checked by the Reviewer (`packaging.md`, The thumbnail).

## Upload

The Publisher owns it. The video uploads with the approved packaging and goes public at its slot (`uploading-a-video`).

One line goes in the release record for every publish. A slot that passed with nothing approved goes in the skipped list with its reason.

## The numbers

The Publisher reads the numbers in Studio and records each one with `record_reading` on the video's work product, at the times the Producer sets. The server copies the video's choices onto each reading. The Producer reads them with `read_progress` and `choice`, and reviews the settled videos in the results review (`learning-from-results`).

Compare the videos of this channel only. Read a group of a few videos as a lead, not a finding.

## When there are two Editors

The plan may hire a second Editor, on another model, so the team can compare the two models by the numbers (the `editor-model` field). Then give each new video to the Editor that did not get the last one, so the two stay even. A much harder video goes to the one that has made fewer of its kind. One Editor keeps a video from the script to the backup. Changes and fixes go back to the same Editor.

## The schedule

The Producer keeps the schedule of the videos (`planning-the-schedule-of-a-goal`). Start each video early enough that its build is approved before its slot. Use `schedule_work` and `change_scheduled_work`. A slot that will be missed is said on the plan, with why, and what changes so it does not happen again.
