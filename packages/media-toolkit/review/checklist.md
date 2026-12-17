# Review checklist

The judgment checks for every channel's visuals and videos. Makers go through
it before handing off; the team's reviewer goes through it again before
deciding. The commands are in `qc/README.md`; a channel's own checks (its
look, pace and voice) are in that channel's documents.

Reviewers and editors maintain this file. When the same problem slips through
on two or more videos, change it here in the same run: first ask whether a
check in `qc` or the engine can measure it, and add that instead when it can;
write here only what needs judgment. Give each check its reason, and make it
apply to every video unless the difference is one of the format's values
(`video-engine/engine/formats.json`: frame, length, captions, loudness, loop,
pauses, pace, hold limit, cold viewer, chapters) or one of the format's own
deliverables (chapters, the loop seam, thumbnails, packaging). Edit the check
that already covers the topic instead of adding a second one, delete what yours replaces, and name the
task that prompted it in the commit message. A check for one channel goes in
that channel's documents, not here.

## Every visual and video

### Vector hygiene

- Lines that meet, meet: a vein ends on the midrib, a spoke on the rim and
  hub, a corner is closed. No gap and no stub poking through.
- A stroke ends exactly on an edge or clearly past it, never a few units
  over or short.
- Repeated parts match: equal spokes, even spacing, equal angles, mirrored
  halves mirrored. Check with coordinates, not by eye.
- Two or three stroke widths per drawing, the same across a set; one cap and
  join style.
- Nothing left from construction: guides, safe-area boxes, notes, dimension
  labels, hidden or zero-opacity layers, off-canvas shapes, stacked
  duplicates, an embedded raster draft.
- Text uses an installed font (`qc lint` says when it is not) or is
  converted to outlines.

### Composition and spacing

- One focal subject. Everything inside the canvas with a margin unless it
  bleeds on purpose; nothing touches an edge by accident.
- Equal gaps between equal things; labels centred on what they name; shared
  baselines; centre by eye for uneven shapes. In video, `qc layout` checks
  text overlap, the caption band, the margins and cropping on every frame;
  read its result instead of hunting for those by eye.
- A palette of 4 to 6 named colours, kept across the set.

### Positions and layers

- Still assets (logos, avatars, banners, thumbnails, SVG style frames) are
  seen at many sizes and for a long time, so they get the 3x pass
  (inspecting-a-video-before-it-goes-out skill: The 3x rule): a part that should touch, sit on, or
  line up with another does, with no gap, overhang, or part floating off its
  joint.
- Video stills: read them at every cue and through every camera move, at
  phone size and at 100%. Block on what a viewer at phone size would
  notice: a gap at a joint, a label off its part, an overlay that does not
  line up with what it marks, wrong layer order (a foreground part covering
  what should sit in front of it), a drawing cropped by a camera move. A
  few-pixel offset you can see only at 3x is a note.
- Photo-real stills match the grain, softness and grade of the real material
  around them. Default: degrade a too-clean still (grain, softness, slight
  blur and wear, the episode's grade) until it can sit next to a 1912 print.
  Reason: a crisp, perfect "4K" still next to period scans reads as generated
  and breaks the spell. No `qc` check: sharpness
  and flat-area noise did not set such a still apart from the stills the
  boss accepted, so this is a
  judgment at phone size and at 100%, beside the nearest real scan.

### Legibility at real sizes

- The subject reads as itself at the smallest size: thumbnail at 168x95,
  avatar at 48 px.
- Thumbnail titles: at most 4 words, readable at 320x180.

### Contrast (WCAG 2.2)

- Text 4.5:1; large text (24 px, or 18.7 px bold) 3:1.
- Graphics that carry meaning (icons, chart parts, the subject's outline)
  3:1 against what touches them.

### Platform sizes and safe areas

- YouTube banner: 2560x1440 (at least 2048x1152, at most 6 MB). Text and
  logo inside the centred 1546x423.
- Profile picture: 800x800, shown as a circle down to 98 px and smaller;
  keep the mark inside the circle with a margin.
- Thumbnail: 16:9, 1280x720 or larger, at least 640 wide, under 2 MB. Keep
  the bottom-right 180x60 (at 1280) free for the duration stamp.
- Vertical frames (1080x1920, a Short or a long-form video's vertical
  version): keep text and faces out of the bottom 400 px, the right 120 px
  and the top 250 px (`qc layout` checks text in video; the margins are in
  `video-engine/engine/aspects.json`). These margins come from third-party measurements; when in doubt,
  check the platform's own safe-zone template.

### Motion and timing (video)

- An element appears on the word that names it, moves for 0.4 to 1.2 s, then
  holds. Moves ease in and out; longer distance, longer move.
- Scene joins: play every change of place or time with the sound on. Default: the new picture lands in the pause,
  about 0.25 s or more before the next line (`qc joins`, which reads crossfades and wipes too, at the point half done), the old shot has stopped moving by then, and the incoming
  line says how we got there; a verbless fragment opening a new place ("Seat eighteen E, last row.") is a defect.
  Why: the boss said so. Cuts landing on the word felt like "weird, too-quick cuts" on more than one video.
- On-screen text stays up at least 0.3 s per word and never under 1.2 s.
- At most 3 flashes in any second.
- Check frames around every cue (`qc frames`), not only scene starts.

### Captions and audio

- Captions match the narration word for word (`qc captions`), start within
  0.2 s of their first word, stay up until their last word ends, last 0.83
  to 7 s, and read at 20 characters a second or less. Burned-in captions: at
  most 2 lines of 42 characters, above the bottom 400 px in vertical.
- The transcript round trip (`qc transcribe --expect`) has a word error rate
  under 5 percent, and every difference is explained (a number written
  differently is fine; a dropped or wrong word is not).
- Loudness: `qc loudness out/<video>.mp4` against the format's targets,
  read from the build's timeline.
- Narration joins: `qc seams build/timeline.json` finds no drop-out, digital
  silence, hard edge or scrap, and a take jump it reports is heard and fixed
  (move the take start or reword the line). It checks the voice track;
  `qc joins` checks the picture cuts.
- Listen to every narration join and scene change with headphones on.
  Default: no chop, gap or double word between takes, and beds fade in under
  the cut. Reason: a viewer hears a hard join as an edit mistake, even where
  every check on pause length passes (a chop and a stutter both reached a video with `qc pace` passing).

## Looking at a video

- Contact sheets at phone size (`qc sheet`, or
  `video-engine/engine/check_motion.py --sheets`) with the words under each
  tile. Read them as a viewer scrolling: is the subject clear, large and
  doing something in every tile?
- Stills at every cue (`qc frames --cue NAME --timeline ...`, or `node
  video-engine/engine/render.js <project> --stills t1,t2,...`). Look for a
  character cut by the edge, line widths that blew up in a close-up, a face
  too small to read. Text placement is `qc layout`'s job.
- The frames around each fast move and each transition (`qc frames --at`),
  to catch a pop (a one-frame jump) or a layer that appears late.
- Positions and layers (see above): a part off its joint, an overlay that
  does not line up with what it marks, or an element drawn below one it
  should sit above, judged at phone size. Through every camera move, the
  part the narration names stays whole in the frame.
- For a loop: join the video to itself (`ffmpeg -i v.mp4 -i v.mp4
  -filter_complex "[0:v][0:a][1:v][1:a]concat=n=2:v=1:a=1" looped.mp4`)
  and look at the frames and the waveform across the join: a clipped last
  word, a gap, a fade or a jump in the picture all show there.

## The critique

Review as a demanding director who did not make the video. Look at each of
these:

1. Opening: does it match the opening in the section "How this channel does
   it" of the `writing-and-reviewing-a-video-script` skill, and is the subject
   clear from it?
2. Readability on a phone: size of the subject, faces, labels; caption
   band clear.
3. Motion quality: weight, anticipation, settle, no pops, no frozen
   stretches.
4. Character and humour: does a character carry the beat, do the gags land
   on their cues?
5. Variety: shots, scales and moves change; nothing repeats from the
   channel's recent videos except its identity.
6. Composition: one focal point, depth, the frame filled for its shape.
7. Truth to the script: every beat shows what the narration says, on its
   word, and nothing on screen contradicts the sources.
8. Sound sync: every event has its sound, on time; music changes on the
   story beats. The music is this video's own score (`SCORE` in
   `script.py`), fits the channel's mood, and `build/music.json` lists no
   warnings (a library style or a score close to a recent video is a
   note for the editor).

Then name the three worst problems, each with its timestamp and the result
wanted ("at 17.5 to 21 s the plate is small with empty space around it:
zoom it to fill the width and add a filled event on 'fifty'"). Fix those
three, re-measure, and look again. Makers do at least two rounds before
handing off. Reviewers request changes when one of the three worst
problems is a defect a viewer would notice, or a measurement misses its
target without a stated reason, and approve when none is and the cold
viewer reached the payoff; smaller problems go in the decision as notes.

## Long-form review

What a long video adds to everything above: it runs for minutes and is told
in chapters. The maker runs it before handoff and lists the results; the
reviewer runs it again.

- Every shot: contact sheets that cover the whole video (`qc sheet <video>
  --every 2`, several sheets), and a full-resolution still of each shot,
  not a sample. Each shot gets the Looking and Positions and layers checks.
- Chapters: each chapter has its own set or a clear move inside one world,
  opens with a visual signpost of its question, and ends on a recap visual.
  The chapter timestamps in the upload text match the video: the first at
  0:00, at least three, each at least 10 s long (YouTube's rule for
  chapters).
- Pacing over minutes: something new every 2 to 4 s, and holds of 1 to 2 s
  only after a payoff. Run `qc holds <video> --timeline
  <project>/build/timeline.json`; any hold over the format's limit is a
  defect unless the brief asks for it (a camera moving over one page still reads as one
  picture to the viewer, and a contact sheet hides it). Read the sheets
  minute by minute for a run of similar shots, and check that the middle
  does not sag and the energy changes at chapters.
- Real photos and footage in every chapter (default for every channel's
  long form): at least 2 real items in each chapter and no stretch over
  about 45 s without one, with `qc realmedia <video> --timeline
  <project>/build/timeline.json` clean (run it next to `qc holds`). The
  animation explains how the thing works; the real images show the real
  thing. Each real item carries its source tag and is credited in the
  upload text. Reason: the boss found a long form hard to watch when it
  is only animation for 10 minutes and asked for real photos, archive
  footage and clips through every chapter, not one near the start. The real-footage limits are under "Take joins and the look of generated images".
- Consistency between scenes: the same palette, line widths (scaled with
  zoom), type faces and sizes, label style, and character designs from the
  first chapter to the last, unless a change is planned and means
  something. The narration keeps one voice and level across scenes (`qc
  seams` reports a level jump between takes), and music changes land on
  chapter boundaries.
- Script and sources: every chapter shows what its narration says, on its
  word, and nothing on screen contradicts the approved script
  (`qc transcribe --expect` over the whole video).
- Shorts cut from it: each vertical cut-down is its own project with
  `FORMAT = 'short'`, checked like any other video.

## Telling it as one story

Read the narration as one paragraph, with no beat numbers and no line breaks. Line breaks hide the jumps. Each of these blocks the script:

- Same-shape runs: three or more sentences in a row with one shape, a list of dates or verbs, three or more fragments in a row, or "First", "Next", "Then" on every step. Quote the run with its line ids. A line of 2 to 5 words after a big fact is fine.
- A beat sheet or research notes read out as lines, with no cause that joins them.
- Three or more beats in a row whose only link to the one before is a time or "then", with no "but", "so" or "because" between them. A clock time is fine where the time itself is the point.
- A story with nobody the viewer stays with, such as a new subject in every sentence.
- A stretch of more than about 30 s with no open question.
- The turn given away, such as a "short answer" right after the hook, or a surprising detail explained in the very next line. A plain explanation at its place in the story is fine.
- A strange or surprising detail cancelled in the next line by a hedge, a joke or "nobody knows why". Tell the explanation honestly, but later, as what it is.

Reason: viewers leave a video that reads as a list. The boss sent back scripts as "listy" four times before these checks were written.

## Take joins and the look of generated images

- Every take join and scene change: run `qc seams <project>/build/timeline.json` and read each join it reports. A chop, digital silence, a clipped breath, a doubled word, a pitch restart, or a loudness or room jump is a defect. Give the time and the line ids. Start a new take (`TAKE_STARTS`) only at a long-form chapter change, never in a Short.
- The channel's style reference: the team keeps a few reference images of its look in its documents. Every generated image matches them in grade, grain and framing, and its sidecar `.json` lists the reference files it was made with. A frame that breaks the look goes back. A real photo or clip gets the grade and the grain, not a redraw.
- Real footage from other owners (news, documentaries, other channels): about 15 s at most for each clip in a Short and 30 s in long form, with narration around it. About a third of the running time at most in all. No clip's music under the score. Each clip has an on-screen source tag and a credit line in the description.
- Real media the fact sheet found: an item that the cut left out with no reason in the hand-in is a defect. Which clip goes where is the editor's choice. Block only on a silent omission or a broken limit.

Reason: these defects came back on several videos before they became checks.
