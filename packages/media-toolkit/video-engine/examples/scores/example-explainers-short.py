"""Example score: an Example Explainers Short (about 45 s, 9:16, loops). Playful and inventive.

Copy SCORE into the video's script.py and change the 'at' names to the video's own scene ids and [[cues]]. This one
assumes scenes 'hook', 'inside', 'test' and 'payoff', and the cue 'snap' (the moment the thing works). Then change
the key, tempo, instruments and motif, so the video does not sound like the last one (the diversity check says
when it does).
"""

SCORE = {
    'channel': 'example-explainers',
    'mood': 'playful',
    'key': 'D mixolydian',
    'bpm': 116,
    'meter': 4,
    'seed': 41,
    'swing': 0.18,
    'room': 'dry',
    'motif': "s5 s6 s5 s3 | s4 . s2 . | s5 s6 s7b s1' | s5 - - .",
    'instruments': {
        'bass': {'sound': 'tuba', 'gain': -4},
        'pluck': {'sound': 'muted guitar', 'gain': -6, 'pan': -0.3},
        'xylo': {'sound': 'xylophone', 'gain': -8, 'pan': 0.3, 'voice': 'gaps'},
        'kit': {'sound': 'drums', 'gain': -10},
    },
    'sections': [
        {'at': 'hook', 'name': 'the question', 'chords': 'I bVII IV I', 'parts': {
            'bass': '1 . . 5, 1 . 5, .',
            'pluck': '. * . * . * . *',
            'kit': {'shaker': 'x o x o x o x o', 'clap': '. . x . . . x .'},
        }},
        {'at': 'inside', 'name': 'how it works', 'chords': 'IV I bVII I', 'parts': {
            'bass': '1 . 5, . 1 . 5, .',
            'pluck': '1 3 5 3 8 5 3 5',
            'xylo': 'motif',
            'kit': {'shaker': 'x o x o x o x o', 'woodblock': 'x . . x . . x .'},
        }},
        {'at': 'test', 'name': 'the test', 'chords': 'ii V ii V', 'gain': 1, 'parts': {
            'bass': '1 1 . 1 5, 5, . 5,',
            'pluck': '1 1 1 1 1 1 1 1',
            'kit': {'pattern': {'shaker': 'x x x x x x x x'}, 'fill': {'snare': 'x x x x X X X X'}},
        }},
        {'at': 'payoff', 'name': 'it works', 'mood': 'triumphant', 'chords': 'I IV bVII I', 'parts': {
            'bass': '1 . . 5, 1 . 5, .',
            'pluck': '. * . * . * . *',
            'xylo': {'pattern': 'motif', 'transpose': 12},
            'kit': {'shaker': 'x o x o x o x o', 'clap': '. . x . . . x .'},
        }},
    ],
    'hits': [
        {'at': 'snap', 'type': 'drop', 'beats': 1},
        {'at': 'snap', 'type': 'stab', 'sound': 'xylophone', 'octave': 6},
        {'at': 'payoff', 'type': 'riser', 'beats': 2},
    ],
}
