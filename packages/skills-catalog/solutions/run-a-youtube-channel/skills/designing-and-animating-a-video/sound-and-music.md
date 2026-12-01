# Sound and music

Sound is half of what makes a drawn video feel produced. You cannot listen,
so you design by rule and measurement and list what the boss still has to
hear.

Engine: `sfx(name, time, opts)` in a scene's build function records a cue;
names come from the channel's sound palette (`$VIDEO_ENGINE/engine/sfx/palette.json`, or
`SFX = {'palette': {...}}` in `script.py`); the library lives in
`$SFX_LIBRARY` (`python3 $VIDEO_ENGINE/engine/sfx/index.py search <words>` finds a group).
`SCORE` in `script.py` is the video's own music (engine README, Written
scores); the format sets the final loudness. See the engine README.

## Sound effects

- One sound per visible event, declared next to the motion that causes it,
  on the same cue. No sound without a visible cause, and no sound on every
  caption change.
- Put the sound where the event is felt: an impact on the hit frame, a
  whoosh with its peak on the arrival or the switch (the palette anchors
  handle this), an eased move with the body of the sound mid-motion, a pop
  on the frame the thing appears.
- Layer for weight: a whoosh into an impact, a snap over a thud.
- A continuous bed for the place (underwater room tone, wind, a workshop
  hum) under each set, running to the edges of the video when it loops.
- Density follows the channel's sound, in "How this channel does it" in
  `SKILL.md`. A busy Short often runs about one cue a second, at most about
  four in any 2 s window, and no more than three of the same sound in 5 s
  unless it is a rhythm (a counter ticking). Long-form usually runs fewer.
  Leave some moves silent.
- One signature sound for the channel's signature move, always the same.
  Variants rotate for everything else (round robin, small pitch and level
  jitter), so repeats do not sound copied.
- Levels by class: bed, soft, normal, accent. Keep bright clicks short and
  quiet under speech (2 to 5 kHz is where the consonants are); save accent
  level for gaps in the narration.
- Sources: synthesized effects and CC0 packs in the library. Never a
  sound with an unclear license, never Freesound or Pixabay downloads by an
  agent.

## Music

- Where the music comes from is the channel's choice, in "How this channel
  does it" in `SKILL.md`. One option is a score written for each video: a
  `SCORE` in `script.py` that the engine renders with sampled and
  synthesized instruments. Videos that shared a library track kept the same
  songs, and one track's mood did not fit another channel's video. The
  engine treats its library styles (`MUSIC = {'style': ...}`) as a
  fallback, and a build that uses one warns. Start from `$VIDEO_ENGINE/examples/scores/` and make it
  this video's. Those scores belong to the example channels: take the
  technique, never the channel or the tune.
- Match the channel's mood. The moods are in `music.moods` of the
  channel's `channel.json`, and "How this channel does it" in `SKILL.md`
  says how the music feels.
  Name the mood in the score: the build warns when the mood, a section,
  a hit or an instrument does not fit, and when the score is too close to
  the channel's recent videos.
- Match the video's beats. A section per chapter or story beat, starting on
  its scene or cue; the engine fits each section's tempo so it starts on a
  downbeat. A stab or impact on the frame something lands, a riser into a
  reveal, a drop (the music stops) on the big release or gag, then back
  in. A tune that answers the narrator between lines (`'voice': 'gaps'`).
- Give every video its own key, tempo, instruments and motif. Pick them for
  the subject: a march for soldiers, a ticking machine for a mechanism,
  wind and water sounds for a ship, a broken music box for a haunted house.
- Tempo fits the video: about 100 to 120 BPM suits a playful video, and a
  calm video goes slower. A looping Short is fitted to whole bars, so its end
  flows into its start.
- Keep percussion light under narration: a kick drum competes with the
  voice. Plucked and mallet instruments, pizzicato, woodwinds, snaps and
  shakers sit under it well; pads that lead and a bright top end that
  whines do not. Long-form stays sparse under the voice.
- The score dips under the voice on its own (`duck`), and the mix ducks it
  again; let it come up in gaps.
- Check it before the render: `python3 $VIDEO_ENGINE/engine/compose.py
  <project> --check` prints each section's time and tempo and any warning.
  Run it after the first `--no-voice` build, and again once the narrated
  timeline exists. Set the `music` field of the work product to the mood,
  and write the key, the BPM and the main instruments in the handoff note
  (`build/music.json` has them).
- Only music we make or own: written scores, played by the engine from its
  SoundFont (free for commercial music) and its own synthesizers. No
  copyrighted tracks. No library music that needs a credit, unless the
  boss approved it.

## The mix

- Voice is the anchor. Music plus effects sit about 15 LU under it (the
  channels studied measure 15 to 17).
- Every video has the same three-bus mix (voice, ducked music, effects).
  The whole mix lands on the format's loudness target with the true peak at
  or below its limit, measured on the encoded file (the engine's
  `formats.json`; `MIX` in `script.py` overrides it only for a reason the
  brief gives).
- The audio and the picture are exactly the same length; nothing fades in
  at the start or out at the end of a looping video (the format's `loop`).
- Run `qc loudness` on the final file (it reads the format's targets from
  the build) and report integrated loudness, range and true peak.
- The narration's background runs on between lines (the engine fills the
  gaps with each take's room tone); `qc seams` reports a join that drops
  out, cuts hard or jumps in level between takes.

## What the boss must hear

List these in your handoff every time: the narration read (pronunciation,
pacing, any added or dropped word), the music against the voice, the
effects' levels and character, and the loop seam if the video loops. Your
measurements are not a listening test.
