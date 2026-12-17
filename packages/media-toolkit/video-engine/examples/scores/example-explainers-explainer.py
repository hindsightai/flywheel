"""Example score: an Example Explainers long-form explainer (several minutes, 16:9, fades out). Curious and inventive.

Copy SCORE into the video's script.py and change the 'at' names to the video's own chapters, scene ids and [[cues]].
This one assumes the chapters 'The problem', 'How it works', 'The test' and 'Why it matters', and the cues 'reveal'
and 'click'. Each chapter gets its own arrangement; 'chapters' in a hit means every chapter change. Long-form keeps
the parts sparse under the narration and lets the tune answer between lines ('voice': 'gaps').
"""

SCORE = {
    'channel': 'example-explainers',
    'mood': 'curious',
    'key': 'Bb major',
    'bpm': 92,
    'meter': 4,
    'seed': 7,
    'swing': 0.1,
    'room': 'room',
    'motif': "s3 s4 s5 . | s1' - s7 s5 | s6 s5 s4 s2 | s3 - - .",
    'instruments': {
        'bass': {'sound': 'acoustic bass', 'gain': -4},
        'marimba': {'sound': 'marimba', 'gain': -6, 'pan': -0.25},
        'bassoon': {'sound': 'bassoon', 'gain': -6, 'pan': 0.2, 'voice': 'gaps'},
        'harp': {'sound': 'harp', 'gain': -10, 'pan': 0.35},
        'vibes': {'sound': 'vibraphone', 'gain': -10},
        'kit': {'sound': 'brush kit', 'gain': -12},
    },
    'sections': [
        {'at': 'The problem', 'name': 'the problem', 'chords': 'I iii IV V', 'parts': {
            'bass': '1 . . . 5, . . .',
            'marimba': '~1 . ~5 . ~8 . ~5 .',
            'bassoon': 'motif',
        }},
        {'at': 'How it works', 'name': 'how it works', 'chords': 'IVmaj7 V7 iii7 vi7', 'parts': {
            'bass': '1 . 5, . 1 . 5, .',
            'marimba': '1 5 8 5 3 5 8 5',
            'harp': '. . . . . . 5 8',
            'kit': {'hat': '. x . x . x . x', 'snare': '. . o . . . o .'},
        }},
        {'at': 'The test', 'name': 'the test', 'mood': 'dramatic', 'chords': 'vi IV ii V', 'parts': {
            'bass': '1 1 . 1 5, . 5, .',
            'vibes': {'pattern': '* - - -', 'length': 4, 'vel': 0.5},
            'kit': {'pattern': {'hat': 'x x x x x x x x'}, 'fill': {'snare': 'o o x o x x X X'}},
        }},
        {'at': 'Why it matters', 'name': 'why it matters', 'mood': 'warm', 'chords': 'I V vi IV', 'bpm': 88, 'parts': {
            'bass': '1 . . . 5, . . .',
            'harp': '1 5 8 9 8 5 3 5',
            'bassoon': {'pattern': 'motif', 'transpose': -12},
        }},
    ],
    'hits': [
        {'at': 'chapters', 'type': 'stab', 'sound': 'harp', 'gain': -3},
        {'at': 'reveal', 'type': 'swell'},
        {'at': 'click', 'type': 'stab', 'sound': 'marimba', 'octave': 5},
    ],
}
