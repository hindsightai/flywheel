# The channel file

The engine reads the channel from `channel.json` in the folder that holds the project. For this team that is `videos/channel.json` in the folder of this function, which your prompt gives. Without it, a video has no channel name, and `channelName()` stops the render. The Editor writes the file once, before the first build, from the section "How this channel does it" of `designing-and-animating-a-video`. Only the Editor changes it after that, when the Producer changes that section.

It holds:

- `name` and `handle`: the channel's name and @handle, spelled the way the registry spells them.
- `narration`: the voice. `local` holds the voice of this machine and its speed. `flywheel-say --list-voices` lists the voices. `gemini` holds a Gemini voice and a style, used only when `GEMINI_API_KEY` is set. `engine` names one engine for every video. Leave it out, and the engine uses Gemini when the key is set, else the local voice.
- `music`: `moods`, the moods that fit the channel, and `feel`, how its music sounds. The moods the engine knows are in `MOODS` in `$VIDEO_ENGINE/engine/sounds.py`.

`$VIDEO_ENGINE/README.md` (Channel) has every field. The two channels in `$VIDEO_ENGINE/examples/channels.json` are examples for the engine's examples and tests. Never copy their names, voices or moods.
