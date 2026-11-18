# Example Explainers Short: the mantis shrimp punch. A reference for technique (README.md); never reuse its art.
# Every beat shares one visual ('film'): scenes.js draws the whole Short on one canvas from the cues below.
NAME = 'mantis-shrimp-punch'
TITLE = 'Why the Mantis Shrimp Hits Twice'
# 'short' or 'long': the few values the formats differ in (engine/formats.json)
FORMAT = 'short'

# Narration: Gemini TTS, voice Achird, with the explainer style (the style goes in speech_metadata, so it is not read
# aloud). Word times come from a local recognizer.
NARRATION = {
    'engine': 'gemini',
    'model': 'gemini-3.8-flash-tts',
    'voice': 'Achird',
    'style': 'Upbeat, friendly science explainer for a short video: lively, clear and conversational, '
             'at a steady, even volume throughout.',
}

# Short captions: 1 to 3 words at a time with the spoken word highlighted (see voice.py CAPTIONS).
CAPTIONS = {'style': 'short', 'max_words': 3}

# Story-following mallet and pluck score (engine/score.py). Section changes and stops are cue names.
MUSIC = {
    'style': 'mallet', 'bpm': 112, 'seed': 7,
    'sections': [['b1', 'reef'], ['scan', 'blueprint'], ['release', 'tension'], ['hit2', 'blueprint'],
                 ['twice', 'reef'], ['b10', 'tension'], ['b11', 'reef']],
    'stops': [['release', 0.55], ['glass', 0.9]],
    'stings': ['release', 'glass'],
}

# Final loudness for Shorts: -14 LUFS integrated, true peak at or below -1.5 dBTP; music and effects about 15 LU
# under the voice.
MIX = {'target_lufs': -14.0, 'true_peak': -1.5, 'bed_under_voice': 15.0}

V = 'film'
# Ending: open loop. The last line, "So if you're a snail, stay away from", runs into the first, "This mantis shrimp.",
# so the seam reads as one sentence; the first line also works as a cold open.
SCENES = [
    {'id': 'b1', 'visual': V, 'lead': 0.0, 'tail': 0.04, 'lines': [
        ('l1', 'This mantis shrimp. It just [[hit1]]punched a snail\'s shell until it [[crack]]cracked.'),
    ]},
    {'id': 'b2', 'visual': V, 'lead': 0.04, 'tail': 0.04, 'lines': [
        ('l2a', "You'd think that takes huge [[muscles]]muscles.", {'pause': 0.06}),
        ('l2b', "But muscle alone [[slow]]can't swing its club this fast."),
    ]},
    {'id': 'b3', 'visual': V, 'lead': 0.04, 'tail': 0.04, 'lines': [
        ('l3a', 'So it [[cheats]]cheats.', {'pause': 0.06}),
        ('l3b', "[[scan]]Inside its [[arm]]arm, there's a [[spring]]spring."),
    ]},
    {'id': 'b4', 'visual': V, 'lead': 0.04, 'tail': 0.04, 'lines': [
        ('l4a', 'First, a [[latch]]latch locks the arm in place.', {'pause': 0.06}),
        ('l4b', 'Then the [[muscle]]muscle slowly [[squeeze]]squeezes the [[saddle]]spring.'),
    ]},
    {'id': 'b5', 'visual': V, 'lead': 0.04, 'tail': 0.04, 'lines': [
        ('l5', 'When the latch [[release]]lets go, the club [[whip]]snaps out at about [[speed]]fifty miles an hour.'),
    ]},
    {'id': 'b6', 'visual': V, 'lead': 0.04, 'tail': 0.04, 'lines': [
        ('l6', 'The club moves so fast that the [[water]]water around it [[bubbles]]boils into bubbles.'),
    ]},
    {'id': 'b7', 'visual': V, 'lead': 0.04, 'tail': 0.04, 'lines': [
        ('l7', 'Then the bubbles [[collapse]]collapse and [[hit2]]smack the shell a [[second]]second time.'),
    ]},
    {'id': 'b8', 'visual': V, 'lead': 0.04, 'tail': 0.15, 'lines': [
        ('l8', 'So every [[punch]]punch lands [[twice]]twice.'),
    ]},
    {'id': 'b9', 'visual': V, 'lead': 0.04, 'tail': 0.04, 'lines': [
        ('l9a', "Why doesn't that break its own [[club]]club?", {'pause': 0.08}),
        ('l9b', "It's [[layers]]layered like a [[absorber]]shock absorber, so it survives [[tens]]tens of thousands of hits."),
    ]},
    {'id': 'b10', 'visual': V, 'lead': 0.1, 'tail': 0.35, 'lines': [
        ('l10', 'Aquarium keepers say big ones have even [[glass]]cracked the glass.'),
    ]},
    {'id': 'b11', 'visual': V, 'lead': 0.04, 'tail': 0.0, 'lines': [
        ('l11', "So if you're a [[snail]]snail, [[stay]]stay away from"),
    ]},
]
