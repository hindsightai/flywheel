"""Example score: a Sample Mysteries Short (about 60 to 90 s, 9:16, loops). Eerie and tense.

Copy SCORE into the video's script.py and change the 'at' names to the video's own scene ids and [[cues]]. This one
assumes scenes 'cold', 'case', 'clue' and 'twist', and the cues 'found' (the discovery) and 'gone' (the line the
story turns on). No beat a listener could tap: a drone, a slow heartbeat, a piano that drifts a half step, and
silence on the turn.
"""

SCORE = {
    'channel': 'mysteries',          # Sample Mysteries' registry slug
    'mood': 'eerie',
    'key': 'A minor',
    'bpm': 64,
    'meter': 4,
    'seed': 13,
    'room': 'hall',
    'motif': "s1' . . . | s7 . s6 . | s5 - - . | s6b - - .",
    'instruments': {
        'drone': {'sound': 'drone pad', 'gain': -3, 'octave': 2},
        'piano': {'sound': 'piano', 'gain': -7, 'octave': 5, 'voice': 'gaps'},
        'choir': {'sound': 'oohs', 'gain': -12},
        'pulse': {'sound': 'taiko', 'gain': -12},
        'metal': {'sound': 'bowed metal', 'gain': -14},
        'strings': {'sound': 'tremolo strings', 'gain': -11},
    },
    'sections': [
        {'at': 'cold', 'name': 'the cold open', 'chords': 'i i bVI i', 'parts': {
            'drone': {'pattern': '1 - - -', 'length': 4},
            'piano': 'motif',
        }},
        {'at': 'case', 'name': 'the case', 'chords': 'i bVI iv V', 'parts': {
            'drone': {'pattern': '1 - - -', 'length': 4},
            'choir': {'pattern': '* - - -', 'length': 4, 'vel': 0.5},
            'pulse': '1 . 1 . . . . .',
        }},
        {'at': 'clue', 'name': 'the clue', 'mood': 'tense', 'chords': 'iv bII i bII', 'parts': {
            'drone': {'pattern': '1 - - -', 'length': 4},
            'strings': {'pattern': '1+5 - - -', 'length': 4, 'vel': 0.5},
            'pulse': '1 . 1 . 1 . 1 .',
            'metal': {'pattern': '. . . . | . . 5 . ', 'length': 3},
        }},
        {'at': 'twist', 'name': 'the twist', 'chords': 'i i bVI i', 'parts': {
            'drone': {'pattern': '1 - - -', 'length': 4},
            'piano': 'motif',
            'choir': {'pattern': '5 - - -', 'length': 4, 'vel': 0.4},
        }},
    ],
    'hits': [
        {'at': 'found', 'type': 'impact'},
        {'at': 'clue', 'type': 'riser', 'beats': 4},
        {'at': 'gone', 'type': 'drop', 'beats': 3},
        {'at': 'twist', 'type': 'swell'},
    ],
}
