"""Example project: how a rainbow forms. About 45 seconds.

Each line is both the caption and what the narrator reads. [[name]] marks a cue that scenes.js waits for: the cue's
time is when the next spoken word starts.
"""

NAME = 'how-a-rainbow-forms'
TITLE = 'How a rainbow forms'
# 'short' or 'long': the few values the formats differ in (engine/formats.json)
FORMAT = 'short'

# Optional: written token -> how the voice should say it. Captions keep the written form.
SPOKEN = {}

# Optional: tempo and seed for the synthesized music bed.
MUSIC = {'bpm': 68}

SCENES = [
    {'id': 'title', 'hold': 3.5},

    {'id': 'light', 'chapter': 'Sunlight', 'lead': 0.4, 'tail': 0.6, 'lines': [
        ('a1', "Sunlight is a mix of every colour. [[a_split]]A raindrop pulls it apart."),
    ]},

    {'id': 'drop', 'chapter': 'Inside a raindrop', 'lead': 0.4, 'tail': 0.6, 'lines': [
        ('b1', "The light [[b_enter]]bends entering the drop, [[b_back]]reflects off the back, and "
               "[[b_exit]]bends again leaving."),
        ('b2', "Each colour bends differently. [[b_split]]Violet bends most and red least, so the light fans out."),
    ]},

    {'id': 'sky', 'chapter': 'Across the sky', 'lead': 0.4, 'tail': 0.6, 'lines': [
        ('c1', "[[c_red]]Red leaves a drop at about 42 degrees from the direction opposite the sun. "
               "[[c_violet]]Violet leaves at 40."),
        ('c2', "Millions of drops do this at once, [[c_bands]]stacking red on the outside and violet inside."),
    ]},

    {'id': 'close', 'chapter': 'Where to look', 'lead': 0.4, 'tail': 1.0, 'lines': [
        ('d1', "To see one, [[d_sun]]stand with the sun behind you and [[d_rain]]rain in front."),
    ]},
]
