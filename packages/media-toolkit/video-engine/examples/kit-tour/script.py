# A tour of the canvas kit (engine/kit): one short scene per look, no narration. Build with:
#   ./build.sh examples/kit-tour --no-voice --aspect 16:9,9:16
NAME = 'kit-tour'
TITLE = 'Canvas kit tour'
# 'short' or 'long': the few values the formats differ in (engine/formats.json)
FORMAT = 'short'
MUSIC = {'style': 'mallet', 'bpm': 104, 'seed': 3,
         'sections': [['flat', 'reef'], ['blueprint', 'blueprint'], ['type', 'tension']]}
SCENES = [
    {'id': 'flat', 'hold': 3.0},
    {'id': 'ink', 'hold': 3.0},
    {'id': 'riso', 'hold': 3.0},
    {'id': 'blueprint', 'hold': 3.0},
    {'id': 'type', 'hold': 3.0},
    {'id': 'hose', 'hold': 3.0},
    {'id': 'comic', 'hold': 3.0},
    {'id': 'cartoon', 'hold': 3.0},
    {'id': 'whiteboard', 'hold': 3.0},
    {'id': 'pixel', 'hold': 3.0},
    {'id': 'storybook', 'hold': 3.0},
    {'id': 'crayon', 'hold': 3.0},
    {'id': 'ballpoint', 'hold': 3.0},
    {'id': 'sumie', 'hold': 3.0},
    {'id': 'newsprint', 'hold': 3.0},
    {'id': 'linocut', 'hold': 3.0},
    {'id': 'midcentury', 'hold': 3.0},
    {'id': 'scrapbook', 'hold': 3.0},
    {'id': 'isometric', 'hold': 3.0},
    {'id': 'lowpoly', 'hold': 3.0},
    {'id': 'soft3d', 'hold': 3.0},
    {'id': 'glow', 'hold': 3.0},
    {'id': 'swiss', 'hold': 3.0},
    {'id': 'cutpaper', 'hold': 3.0},
    {'id': 'chalkboard', 'hold': 3.0},
    {'id': 'product', 'hold': 3.0},
]
