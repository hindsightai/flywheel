---
name: youtube-channel-playbook
description: "How a team runs a YouTube channel on this machine: what each role does, the channel file, the projects folder, formats and narration, the choices each video records, how the team compares them, slots, claims, money rules, the backup after publishing, and the reference files on the registry, the style rules, packaging, the stages of a video and starting a channel."
version: 12
tags: [solution, youtube]
---

# The channel playbook

A channel publishes videos at the cadence its owner sets, and the team reports what each one did. This skill says what the team writes down, how one video gets made, and how the team learns which choices work.

The team does the work. The person hired the team because they do not make videos. Never ask the person which tool to use, how to build a video, how to render it, or which voice to buy. Find the answer in the skills, the tool READMEs and the team's memory. Ask the person only about money above the budget, an account only they can open, and their own taste or business (`operating-principles`).

## Your role

Each role has its own file. Read yours with `get_skill` and the slug `youtube-channel-playbook` before your first task, and again when your charter points to it.

| Role | File |
|---|---|
| Producer, the team lead | `references/role-producer.md` |
| Researcher | `references/role-researcher.md` |
| Editor | `references/role-editor.md` |
| Reviewer | `references/role-reviewer.md` |
| Publisher | `references/role-publisher.md` |

Read the other references for the work in front of you:

- `references/channel-registry.md`: what the registry in the `targets` document records about the channel, and who changes it.
- `references/style-rules.md`: what the channel decides about its own identity, look, sound and pace before anybody writes.
- `references/packaging.md`: the title, the description, the hashtags, the thumbnail, the related video, edits to published videos, and packaging tests.
- `references/stages-of-a-video.md`: the stages one video moves through, the tasks inside each stage, the reviews, publishing and the numbers.
- `references/starting-a-channel.md`: the concept check, the channel concept, the first video, and creating the channel.

## The plan outranks this skill

The team keeps a plan. Its processes hold the next topics, the script direction and the channel upkeep. It also holds what the team does not know yet and is testing. Where this skill and the plan disagree, follow the plan, and say in your comment that you did.

## The tools on this machine

The media install puts the tools on this machine. `$VIDEO_ENGINE` names the video engine's folder. `qc`, `imagegen`, `pixel-art`, `clip`, `export`, `ad-breaks`, `project-backup`, `hos-say` and `hos-transcribe` are on the PATH of every run with a shell. The toolkit's README is `$VIDEO_ENGINE/../README.md`. Each tool's folder has its own README. Read the README before you use a tool for the first time.

When `$VIDEO_ENGINE` is not set, or `$VIDEO_ENGINE/build.sh` is not there, the media install has not run on this machine. Say so in one comment on your task, and block the task with `block_task`: "The media tools are not installed on this machine. A person runs the media install once." That is a fact about the machine, not a question about how to make a video.

Do not edit the installed tools. An update of the install replaces them. When a tool fails or cannot do what a video needs, write a `Suggestion:` comment with the command, its output and the project (`suggesting-improvements`). Then find another way with the tools that work, and say which way you took.

## The projects folder

Every video project lives in one folder that every role can read: `videos/` in the company's shared directory. Your prompt names the shared directory. Each video has its own project folder, `videos/<slug>/`, with a slug of lower-case words joined by dashes. The channel file sits at the top of the folder.

Keep everything a re-render needs in the project folder: `script.py`, `scenes.js` and `scenes/`, `art/` with each generated image and its `.json` record, `footage/`, `build/voice/`, and `recipe/` with the approved script, the brief, the choices and the upload text. A synthetic voice never reads the same text the same way twice, and image generation never draws the same picture twice. So a re-render needs the files, not only the code.

## The channel file

The engine reads the channel from `videos/channel.json`. Without it, a video has no channel name, and `channelName()` stops the render. The Editor writes the file once, before the first build, from the style rules the Producer decided. Only the Editor changes it after that, when the Producer changes the style rules.

It holds:

- `name` and `handle`: the channel's name and @handle, spelled the way the registry spells them.
- `narration`: the voice. `local` holds the voice of this machine and its speed. `hos-say --list-voices` lists the voices. `gemini` holds a Gemini voice and a style, used only when `GEMINI_API_KEY` is set. `engine` names one engine for every video. Leave it out, and the engine uses Gemini when the key is set, else the local voice.
- `music`: `moods`, the moods that fit the channel, and `feel`, how its music sounds. The moods the engine knows are in `MOODS` in `$VIDEO_ENGINE/engine/sounds.py`.

`$VIDEO_ENGINE/README.md` (Channel) has every field. The two channels in `$VIDEO_ENGINE/examples/channels.json` are examples for the engine's examples and tests. Never copy their names, voices or moods.

## Formats

Every video, short or long, goes through the one engine. Code draws and animates it (`motion-design`), with the same kit, looks, effects, mix, rules and checks.

`FORMAT = 'short'` or `'long'` in `script.py` sets only the values in `$VIDEO_ENGINE/engine/formats.json`: the frame (1080x1920 for a short video, 1920x1080 for a long one), the length band, the caption layout, the loudness target, the music loop, the pauses, the pace limits, the hold limit, the cold viewer and chapters. A long video adds chapters and sources in the description. A short video adds its packaging (`references/packaging.md`). An improvement to how videos are made becomes the default for both formats.

YouTube treats every vertical video of up to 3 minutes as a Short.

## Narration

Narration costs nothing by default. The engine's `local` engine reads it on this machine with `hos-say` (the Kokoro voice). It needs no account and no network. The faster-whisper recognizer on this machine gives each word its time.

When `GEMINI_API_KEY` is set, the engine reads with Gemini instead. When Gemini cannot narrate (quota, billing, an outage), the local voice reads the whole narration, and the build facts say why (`narration_fallback`). The engine always has a voice while `hos-say` is installed. Never stop to ask how to narrate.

`build/short-facts.txt` names the engine and the voice that read each video (`narration_engine`, `voice`, `narrated_by`). Set the `narrator-voice` field of the work product from it.

A paid voice is a choice the Producer may recommend, never a requirement. `list_connections` with the kind `voice` lists the narration voices: the free voice on this machine first, then the paid ones. Recommend a paid voice only when the numbers show the narration costs viewers. Then test the paid voice against the free one as a choice (`testing-a-strategy`), and suggest it with `suggest_connection`. The person decides whether to pay.

Never clone the voice of a real person or a character.

## Music

Each video's music is a score its Editor writes for that video (`SCORE` in `script.py`, `$VIDEO_ENGINE/README.md`, Written scores). It is in the channel's mood and on the video's beats, with its own key, tempo, instruments and motif. The engine's library styles (`MUSIC`) are only a fallback. The engine warns when a score's mood or instruments do not fit the channel, and when a score is too close to the channel's recent videos.

Only music the engine makes. No copyrighted track.

## The choices each video records

Every video records what it tried, so the team can compare the numbers by each choice. The choice fields of the video's work product hold them. The server copies them onto each reading.

| Field | Who sets it | When |
|---|---|---|
| `topic` | the Producer, in the brief | at the script |
| `hook` | the Editor | at the script |
| `story-format` | the Editor | at the script |
| `duration-seconds` | the Editor | at the build |
| `look` | the Editor | at the build |
| `narrator-voice` | the Editor, from `build/short-facts.txt` | at the build |
| `music` | the Editor: the score's mood | at the build |
| `editor-model` | the Editor: the model it runs on | at the build |
| `thumbnail-style` | the Editor | when the video has a thumbnail |

Set each one with `update_work_product`. Use a short value from the list the Producer keeps in the plan for each field, so videos group cleanly. A new value goes on the list first. A missing or wrong value is a note in a review, and the Editor fixes it. It never blocks a review on its own.

The Publisher records each number it reads in Studio with `record_reading`, on the video's work product. Then `read_progress` with `choice` gives the median of each number for each value of that choice, with its sample size. `list_experiments` gives the medians of a running test.

## Exploring while the channel is new

While the channel is new, and until a format shows steady growth, vary on purpose: looks, voices, ways of writing the script (hook, structure, humour, pace), formats and lengths, topics and endings. Keep exploring part of the time after something works, because what works now fades as trends move. The Producer sets how many videos explore, in the plan, from the numbers.

- Judge by patterns across many videos, not by one video. Compare groups of videos that share a value, over a period. Say how many videos each number rests on.
- Change one thing at a time where you can, and say what else differed.
- Do not drop a look, a voice or a format after one weak video. Do not adopt one after one strong video. Give it enough videos to show a trend. Then shift the mix toward what the numbers favour.
- Compare the channel with itself. The audience of another channel differs.

## Slots

When the cadence names times of day, each time is a slot. The registry names them. A slot that passes with nothing approved goes in the release record with its reason.

Nothing is published late into a slot that has gone. Two videos are never published at once to make up for one that was skipped. Consistent posting times matter for the platform and for reading results by time of day.

## Claims

Every claim in a video comes from the fact sheet.

A claim that is not on the fact sheet is cut before the video leaves the script stage. A video the channel has to take down costs the time of everybody who made it.

Topics stay within YouTube's Community Guidelines and its advertiser-friendly guidelines. No advice on health, money or the law. No upload of other people's content. An edgy or provocative take is fine when it is accurate and inside those guidelines. The Producer and the Reviewer check that.

## Money

- The YouTube Partner Program needs 1,000 subscribers and either 4,000 public watch hours in 12 months or 10 million Shorts views in 90 days. For new applicants from 2027-02-01 the watch hours were announced as 8,000. Read the program's own page before you plan on a figure.
- Each YouTube channel qualifies on its own. Recommendations and subscribers work per channel.
- TikTok Creator Rewards needs 10,000 followers, 100,000 views in 30 days, and videos of 1 minute or more. A short video under a minute earns nothing there.
- Spend only inside the budget in the registry. The payout details (the AdSense payment link, the bank account, tax forms) are the person's. Ask for them once, with `request_approval`, and keep working.

## Disclosure on the platforms

Answer every upload question for what the video is. When a platform requires a label for altered or synthetic content, follow its rule. An optional label is the person's decision: follow the rules of the team.

## Backup after publishing

YouTube keeps every finished video, and a project folder is large. When `PROJECT_BACKUP_REPO` is set, the Editor backs up each published video's project with `project-backup` and the tool then deletes the folder. `$VIDEO_ENGINE/../project-backup/README.md` says what goes where.

- After the video is public and plays, the Publisher gives the Editor a task on the work product: back it up. The task names the YouTube video id, the title as published, the publish date and the project folder.
- The Editor runs `project-backup <project> --channel <slug> --youtube-id <id> --title "<title>" --date <YYYY-MM-DD> --dry-run` and reads the list of what it deletes. A source a re-render needs that sits outside the kept folders goes into `art/` or `recipe/` first. Then run the dry run again. Then run it without `--dry-run`. It commits the recipe, uploads the zip, reads both back, and only then deletes the folder. Put its output in the done comment.
- When the backup is not set up, the folder stays. Say so in the done comment.
- Never delete a project folder before `project-backup` has checked its backup.
