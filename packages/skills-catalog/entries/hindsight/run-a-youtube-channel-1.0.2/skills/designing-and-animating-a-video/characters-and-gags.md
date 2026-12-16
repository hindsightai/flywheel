# Characters and gags

Characters carry the humour and the attention. A narrator can state a fact
flatly while a character's face does the joke, and viewers remember the
face.

## Building a character

- Draw the character as a function of a state object: position, scale,
  rotation, flip, squash, pose values (arm angles, a club cocked or
  extended), expression, look direction, blink. A per-character state
  function (`shrimpState(t)`) computes that state from `t` and the cues;
  the draw function only reads it.
- Recognisable first, cute second: the right silhouette, colours and
  telling details, then bigger eyes, a rounder body and a mouth. A subject
  that does not look like itself is a different animal to the viewer.
- Faces read at phone size only when they are large. Eyes of at least about
  4 percent of the frame width; give the face a tighter shot when the
  expression is the beat.
- Expressions are presets blended over a few frames (`Cast.EXPR`: neutral,
  happy, smug, sly, curious, proud, sad, nervous, shocked, unimpressed,
  dizzy, determined). Brows and lids do most of the work; the pupils say
  where the attention goes.
- Blink on a seeded schedule; look at what is about to happen a beat before
  it happens.
- Mouth movement can follow the narration loudness (`Cast.talk`) for a
  speaking character. A mascot that never speaks keeps its mouth for
  expressions.
- Limbs lag the body by about two frames, squash about 0.92 to 0.95 on key
  poses, and stride tables keep feet from skating on a walk.
- Props stick to hands through a hand anchor, so a scanner or a sign moves
  with the arm. A prop that points (a torch, a scanner, a pointer, a wand)
  points along the forearm, away from the body, toward what the character
  is looking at. Aim the arm at the target rather than guessing an angle:
  a rig that takes an aim point (a target in stage coordinates) keeps the
  prop right under any flip, lean or squash. Turn the character to face
  the target first; reaching behind itself reads as a mistake. Check a
  still of every aimed pose: the beam or tip must land on the subject.
- Generic people: `Cast.figure` draws a flat person or a stick figure with
  posable arms and legs, dot or big eyes and `Cast.EXPR` faces, and returns
  its hand positions for props; `Cast.walk` gives a walk cycle. Give each
  video's people their own colours, hair and props.
- Rubber-hose characters: `Hose.limb` (noodle arms and legs that keep their
  length), `Hose.glove`, `Hose.shoe`, `Hose.eye`, and `Hose.bounce` for the
  idle bounce on twos. Bring an object to life (a clock, a kettle) rather
  than drawing an animal that resembles a studio's character.

## Personification

Faces on things turn a mechanism into a story: a straining muscle that
sweats, a nervous spring, bubbles with two dot eyes that look surprised,
atoms with a "chill / excited" toggle. Use it on the part that does the
work in the beat, at the moment it works, and keep the rest of the drawing
plain.

## A mascot's job

A channel mascot stands in for the viewer. It triggers the breakdown (it
holds the tool that opens the inside view), reacts with the viewer's
feeling (curious, shocked, smug), holds signs and counters, and takes the
hit when things go wrong (splashed, bonked, its hat blown off). Keep it on
screen in under half the shots so the subject stays the star. The mascot's
rules live in "How this channel does it" in `SKILL.md`, under the look.
Never redraw a mascot per video.
The engine loads no mascot: a channel's own rig goes in each project's
`scenes/` folder. `$VIDEO_ENGINE/examples/mascots/` shows how a rig is built.
It belongs to an example channel, so never use it as this channel's mascot.

## Gags

Jokes in these videos come from staging and timing more than from words.

- Props labelled as the concept: a window labelled "context window", a
  battery labelled "tokens". The abstract becomes a physical joke.
- Comic impact: a burst with a word (CRACK!, BONK!), a rubber stamp
  (LIMIT REACHED, 23 m/s), dizzy stars or spiral eyes, a sweat drop, a
  steam puff, Zzz.
- The mascot as victim: flexes and deflates, gets blown back, holds up two
  fingers, flips a card from 1 to 2.
- Reversal: the music stops dead, a beat of silence, then the
  consequence (a sad two-note slide, a glass crack).
- Escalation in the last third: from a snail shell to aquarium glass, from
  a football field to around the Earth.
- Callback: a gag from the first third returns at the end.

Timing: set up, a beat (0.2 to 0.5 s), the payoff, then hold. A gag that
does not land on its cue word is noise. One gag per beat at most; let the
facts beats breathe between them.

Limits: no copyrighted characters or logos, no real people's likeness, no
brand used as the subject of a joke (starting-and-ending-a-task). A passing
reference in a speech bubble needs the same care.
