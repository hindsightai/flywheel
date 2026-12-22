# Review and checks

The maker runs these before the handoff. The Reviewer runs them again and adds its own critique. The maker never approves its own work.

`engine/` below is `$VIDEO_ENGINE/engine/`. `qc` is on your PATH (`inspecting-a-video-before-it-goes-out`). `final.mp4` is the video the build wrote to `<project>/out/`: the draft (`-draft.mp4`) in a review round, the final at the end.

You cannot watch or listen. Each check below is a command, a still or a contact sheet. Read its output, and quote it.

The measurements, the looking and the critique hold for every video, short or long. Where a target differs, the check reads it from the video's format: the engine's `formats.json`, recorded in `build/timeline.json`. So the command is the same for both. The column "The format adds" lists the only checks one format adds: chapters, the loop seam, thumbnails and packaging. A lesson learned on one format goes into these shared checks.

## Measurements

| Check | Command | Target | The format adds |
|---|---|---|---|
| Visual change per half second, still stretches, blank frames, contact sheets at phone size | `python3 engine/check_motion.py final.mp4 --sheets <dir> --timeline <project>/build/timeline.json` (the build runs it) | No blank frame and no frozen render (a still stretch nobody planned). The pace of change is the channel's, in "How this channel does it" in `SKILL.md` | |
| Holds | `qc holds final.mp4 --timeline <project>/build/timeline.json` | No picture on screen longer than the format's hold limit, unless the brief plans it | Long: the longest hold of each chapter |
| Text layout | `qc layout <project>/build/layout.json` (the build runs it) | No two text items that overlap or nearly touch, no text in the caption band or in the frame's safe margins, no text cropped by the frame, through every camera move. This check is the rule for label placement. The qc README gives the numbers | |
| Narration pace and pauses | `qc pace <project>/build/timeline.json` | `writing-and-reviewing-a-video-script`, Pace and pauses, with the beat-break limits of the video's format. A run of the Build stage does not hold that skill: read it with `get_skill` and the slug `writing-and-reviewing-a-video-script` | |
| Narration joins | `qc seams <project>/build/timeline.json` | No drop-out, digital silence, hard edge or scrap between lines. Fix a take jump it reports: move the take start in `TAKE_STARTS`, or reword the line | |
| Picture cuts | `qc joins final.mp4 --timeline <project>/build/timeline.json` | Each cut between sentences lands in the pause, 0.25 s or more before the next line's first word | |
| Speech check | the build runs `engine/stt_check.py`, and prints its result after `stage: speech check` | Each difference it lists is explained. It uses the local recognizer, or ElevenLabs when that key is set | |
| Transcript against the script | `qc transcribe final.mp4 --expect <project>/build/timeline.json` | No missing, added or changed word that matters. The last word is the script's and ends 0.15 s or more before the file ends. A word the voice added after the last line (common with an open-loop ending) was cut by the engine: confirm it in the build log | |
| Captions | `qc captions final.mp4 --srt <project>/out/<name>.srt` | Each caption on its words, readable at its speed, its text equal to the narration, no phrase split | |
| Loudness | `qc loudness final.mp4` | The format's loudness target and true-peak limit, read from the build's timeline (`sound-and-music.md`, The mix) | |
| Flicker | `python3 engine/check_flicker.py final.mp4` (the build runs it) | Only planned impact flashes, each fading over three frames, at most three a second | |
| Contrast | `qc contrast --image <frame.png> <x,y> <x,y>` for each label and caption, against what is behind it | WCAG 2.2: text 4.5:1, large text 3:1, graphics that carry meaning 3:1 | |
| Real photos and footage | `qc realmedia final.mp4 --timeline <project>/build/timeline.json` | The format's limits on real items per chapter, the longest stretch with none, and claim-risk time | Long: at least 2 real items a chapter |
| Cold viewer | `qc coldview final.mp4`, on every draft and the final | Clarity 4 or more, and the viewer reaches the payoff and does not get lost. It needs `GEMINI_API_KEY`: check for it in this run (`test -n "$GEMINI_API_KEY"`), never from an earlier handoff. Without the key, or on an HTTP 429 or 503, it did not run: say so | |
| Subject in every shot | `qc sheet final.mp4` at phone size | Every shot shows a subject a viewer can name: a person, an animal, an object or a place. A shot of only text, cards, boxes, bars and lines fails | |
| Against the field | `qc sheet` of the draft next to sheets of 3 of the most-viewed recent videos of the same format on the subject (`yt-dlp`) | One line for each: what its frames show that the draft does not. Nothing a viewer would notice at phone size is missing | |
| Files | `ffprobe` on every output | The right resolution, frame rate and duration. Audio and picture the same length | Short: the last frame runs into the first (the loop seam: picture, captions and music) |
| Chapters | the upload text against `build/timeline.json` | | Long: the chapter times in the upload text match the video. The first is at 0:00. At least three, each 10 s or longer (YouTube's rule) |
| Thumbnail | `qc render`, `qc zoom` (`inspecting-a-video-before-it-goes-out`) | | Long: readable at 168x95 and at 3x, one clear subject, a title that matches the video |
| Packaging | `references/packaging.md` of `working-on-the-youtube-channel` | | Short: the title, the description, the hashtags and the related video, as that file says |

## Looking and the critique

The judgment part of the review is in the review checklist, `$VIDEO_ENGINE/../review/checklist.md`. It covers how to look at a video (contact sheets, stills at every cue, the frames around moves, positions and layers, loops), the critique and its rounds, and the long-form review. Read its general sections. Its last sections hold the checks of the two example channels. They show how a channel's own checks read. They are not this channel's checks.

Makers do at least two rounds of the critique before the handoff.

## The handoff note

The maker's done comment and `<project>/handoff.md` list:

- the files, with the full path of each;
- the measurements: the share of half-seconds with change, the share with a big change, the longest still stretch, blank frames, loudness, true peak, transcript differences, the speech check, pace and beat gaps, text layout, joins, holds;
- the three worst problems of each round, and what fixed them;
- what the boss must still judge (`sound-and-music.md`, What the boss must hear).
