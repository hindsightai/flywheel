# Packaging a video

The packaging is the title, the description, the hashtags, the thumbnail and the related video. It decides whether anybody opens the video. The video decides whether they stay.

The Editor writes the packaging with the script, in `recipe/packaging.md` of the project for a short video and in `recipe/upload-text.md` for a long one. It also goes into the deliverable with the script. The Producer approves it with the script. The Publisher posts it unchanged, and sets the related video when it uploads (`uploading-a-video`). The narration rules are in `writing-and-reviewing-a-video-script`.

The title, the description and the thumbnail follow the headings of those names in the section "How this channel does it" of `uploading-a-video`. A run of the Script stage does not hold that skill: read it with `get_skill` and the slug `uploading-a-video`. Where that section and this file disagree, the section wins.

## Why these rules

- Nearly all views of a short video come from the Shorts feed. There a viewer decides from the first frames and the first line, not from the title. The title and the description count mostly in YouTube search and on the home and channel shelves, where YouTube matches them and the video's content against what people search for. So the title and the description carry the searchable name of the subject, and the opening does the work of the feed.
- The topic decides a breakout far more than the wording does. Treat each title rule below as a default, and test it (Packaging tests).
- In the Shorts player the description sits behind a menu. Links in the descriptions and comments of Shorts have not been clickable since August 2023.
- YouTube treats every vertical video of up to 3 minutes as a Short, so `#Shorts` is not needed. YouTube shows up to three hashtags near the title, and ignores all of them on a video with more than 60.

## Learning what works for this channel

The channel sets its own title length, title shapes and description length. Set them from a study, then test them.

- The Researcher reads the recent videos of comparable channels: the length of each title, whether it holds a number or a question, the length of each description, the hashtags. Compare titles within each channel, not across channels, because the channels differ in size.
- Write the result as defaults under The title and The description in "How this channel does it" of `uploading-a-video`. Write the study, with its count of channels and videos, in `channel-study`.
- Record the title shape and the thumbnail style on each video's work product, so the numbers can split by them.

## The title

- The length is the channel's default, from the study.
- It holds the subject's common name as people search for it, not only "this" or "it". Where in the title it sits is free.
- A direct question, or a concrete number, when the story honestly has one. Name the most surprising concrete thing the video shows, not an abstract payoff.
- It is true as stated, and the video pays it off. The title never claims more than the script and its sources. A report stays marked as a report ("reportedly", "can"), or stays out of the title. An approximate figure keeps "about" or "up to". A word that is only loosely right in the narration's context must be right on its own.
- No word in all caps (an acronym is fine), no exclamation mark, no emoji, no hashtag.
- The first spoken line delivers on the title within a few seconds. It does not have to repeat the title.
- Write the chosen title, the alternates you considered, and the reason for the choice in one line.

## The description

1. One or two plain sentences on what the video shows, with the subject's words once. No call to action, no keyword list, no channel boilerplate.
2. A caveat that changes a claim's meaning goes right next to that claim.
3. One line: `Sources:` and then the names of the authors or outlets. Names only: no titles, no links. It names exactly the sources in the script the Producer approved.
4. A credit only where the licence of a sound, a music track, an image or a clip requires one. The engine's own music and CC0 sounds need none. Credit every real photo and clip the video shows.
5. The hashtags, on the last line.

No citation list and no links. A long video adds its chapters, with the start times from `build/timeline.json`: the first at 0:00, at least three, each 10 seconds or longer. The YouTube API refuses `<` and `>` in a description.

## Hashtags

A few, all about the video. YouTube shows at most three near the title. A common set is one tag specific to the subject, one broad tag, and the channel's own tag when "How this channel does it" of `uploading-a-video` gives one. No `#Shorts`.

## The thumbnail

A long video has a thumbnail. Make more than one option, and choose one. YouTube can test up to three against each other.

- One clear subject, high contrast, 1280x720. Few words or none: the next line decides how many.
- It reads at the size a phone shows it: 320x180 and 168x95. Cut any text you cannot read at that size.
- Keep the bottom right corner, 180x60 at 1280 wide, free for the duration stamp.
- The thumbnail and the title say different things. Two copies of the same sentence waste both.
- Check it with `inspecting-a-video-before-it-goes-out` (the 3x rule).

## The pinned comment

None by default. A pinned comment is a choice the team tests like any other.

## Edits to published videos

Only the Publisher edits a published video or the channel page. It does so only when the plan's channel upkeep or a running test names the change. New public text is written by the Editor and approved by the Producer first, like the packaging of a new video.

Every change goes into the `channel-changes` document: the date, the video, the field, the old value, the new value and the reason. The Producer can then compare before and after.

A Short is edited in place. It is never deleted and uploaded again: YouTube may treat a deleted and reposted Short as spam.

## Packaging tests

The Producer tests a packaging rule as a test of one choice (`testing-two-values-of-a-choice`). Test one rule at a time. Never swap the title of one video back and forth: a video's views rise and fall with its age, whatever its title.

- The two values: the current rule and one changed rule, such as a question title against a statement title, or two hashtags against three.
- The values go to the new videos by turns, so each subject area gets both values about equally. The Editor sets the value in the work product's choice field. Nothing changes on a video after it is published.
- The measures, read at the same age for every video, after its numbers have settled: engaged views (compare medians, never means), the share viewed against the share swiped away, the views from YouTube search, and, as checks that nothing else got worse, the average percentage viewed and the subscribers per 1,000 engaged views.
- The sample: views of short videos vary a lot. With a spread of log views of about 1.2, each value needs about 48 videos to see a 2x difference in the median, and about 138 for a 1.5x difference. A difference of 10 to 25 percent cannot be measured at a small volume. Write the sample per value and the end day before the test starts. Stop at that sample, not when the result looks good.
- "No measurable difference" is a normal result. Then keep the simpler rule.
- Edits to older videos are tested the same way. Pick the older videos the change would apply to, change a random half, leave the other half, and compare the views from search over the next 28 days.
