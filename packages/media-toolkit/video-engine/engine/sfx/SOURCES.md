# Sound-effect library sources

The library the video engine reads (`$SFX_LIBRARY`; on the media runner `/opt/sfx-library`, mounted read-only from
`/DATA/AppData/sfx-library`). Every file here, where it came from, and its license. Set up 2026-10-11.

| Folder | Source | License |
|---|---|---|
| `synth/` | Made by `tools/video-engine/engine/sfx/synth.py` (numpy and scipy, seeded, so a rerun gives the same files) | Own work |
| `downloads/kenney/impact-sounds/` | Kenney Impact Sounds 1.0, https://kenney.nl/assets/impact-sounds | CC0 1.0 |
| `downloads/kenney/interface-sounds/` | Kenney Interface Sounds, https://kenney.nl/assets/interface-sounds | CC0 1.0 |
| `downloads/kenney/rpg-audio/` | Kenney RPG Audio, https://kenney.nl/assets/rpg-audio | CC0 1.0 |
| `index.json` | Made by `tools/video-engine/engine/sfx/index.py` from the files above | Own work |

Kenney downloads, 2026-10-11 (only the `.ogg` files and each pack's `License.txt` were extracted):

| Pack | Zip URL | Zip size | SHA-256 | Files kept |
|---|---|---|---|---|
| Impact Sounds 1.0 | https://kenney.nl/media/pages/assets/impact-sounds/87b4ddecda-1677589768/kenney_impact-sounds.zip | 800,850 B | 029d734af1582474edf3a694d1b0cebc97c1c152f2f39fa34d4c2bafc5de77f8 | 130 ogg |
| Interface Sounds | https://kenney.nl/media/pages/assets/interface-sounds/fa43c1dd4d-1677589452/kenney_interface-sounds.zip | 834,536 B | f2193d072726d6758a5f7871b2dcc54dcce0d5c35c6f0a62f92549b327c81232 | 100 ogg |
| RPG Audio | https://kenney.nl/media/pages/assets/rpg-audio/8e99002d76-1677590336/kenney_rpg-audio.zip | 964,837 B | 6dbeaf8544da958d8f2adcb4a4a4b76c1ade34a05f8ab9edccd327da7375f38b | 51 ogg |

Kenney's license text (each pack's `License.txt`): CC0, "free to use in personal, educational and commercial
projects"; crediting Kenney is optional.

Nothing else may be added without a row here. Do not add Freesound, Pixabay, Zapsplat or BBC sounds (their terms
exclude this use or forbid automated download). A curated Sonniss GDC subset may go in `sonniss/` by hand: commercial
use without credit is allowed, but it must stay on this server, out of git and out of any model training.
