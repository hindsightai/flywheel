"""What each platform takes, checked against what ffprobe says about the finished video.

Facts that do not change per upload live here as constants. A failure means the platform would refuse the file or
misfile it (a wrong codec, the wrong frame shape, no ad break for Spotify); a warning means it posts but not as
intended (a Reel over 90 s). The video is never re-encoded, so a failure is fixed in the build, not here.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Literal

import engine_path  # noqa: F401
from ad_breaks import FIRST_BREAK_AFTER_S, LAST_BREAK_BEFORE_END_S
from media import MediaFacts

type Platform = Literal['spotify', 'facebook-reel', 'facebook-video', 'youtube', 'instagram', 'tiktok']
PLATFORMS: tuple[Platform, ...] = ('spotify', 'facebook-reel', 'facebook-video', 'youtube', 'instagram', 'tiktok')

SPOTIFY_MAX_BIT_RATE = 25_000_000
# ffmpeg's AAC at -b:a 192k is reported between about 190 and 192 kbit/s, depending on the sound, so this sits a little
# under 192000; a 160 or 128 kbit/s track is still refused
SPOTIFY_MIN_AUDIO_BIT_RATE = 188_000
REEL_SAFE_S = 90.0  # Facebook Reels: the length that is always accepted
INSTAGRAM_MAX_S = 15 * 60.0
INSTAGRAM_REEL_MAX_S = 180.0
TIKTOK_MAX_S = 10 * 60.0
SHORTS_MAX_S = 180.0


def read_platform(name: str) -> Platform:
    for known in PLATFORMS:
        if name == known:
            return known
    raise ValueError(f"unknown platform {name!r}; use {', '.join(PLATFORMS)}")


@dataclass(frozen=True)
class Verdict:
    failures: list[str] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)

    @property
    def ok(self) -> bool:
        return not self.failures


def clock(seconds: float) -> str:
    m, s = divmod(int(seconds), 60)
    return f'{m}:{s:02d}'


def _h264_aac(facts: MediaFacts, out: list[str], single_streams: bool = True) -> None:
    if not facts.videos:
        out.append('no video stream')
        return
    if single_streams and (len(facts.videos) != 1 or len(facts.audios) != 1):
        out.append(f'needs one video and one audio stream, has {len(facts.videos)} video and {len(facts.audios)} audio')
    if facts.videos[0].codec != 'h264':
        out.append(f'video codec is {facts.videos[0].codec}, needs h264')
    if facts.audios and facts.audios[0].codec != 'aac':
        out.append(f'audio codec is {facts.audios[0].codec}, needs aac')


def check_spotify(facts: MediaFacts, long_form: bool, ad_break_count: int) -> Verdict:
    f: list[str] = []
    if not any(name in facts.container.split(',') for name in ('mp4', 'mov')):
        f.append(f'container is {facts.container}, needs MP4 or MOV')
    _h264_aac(facts, f)
    if facts.videos and facts.videos[0].codec == 'h264' and facts.videos[0].profile != 'High':
        f.append(f'H.264 profile is {facts.videos[0].profile}, needs High')
    if facts.audios:
        a = facts.audios[0]
        if a.codec == 'aac' and a.profile != 'LC':
            f.append(f'AAC profile is {a.profile}, needs LC')
        if a.channels != 2:
            f.append(f'audio has {a.channels} channel(s), needs stereo')
        if a.bit_rate is None:
            f.append('audio bit rate unknown, needs 192 kbit/s or more')
        elif a.bit_rate < SPOTIFY_MIN_AUDIO_BIT_RATE:
            f.append(f'audio is {a.bit_rate // 1000} kbit/s, needs 192 or more')
    if facts.bit_rate is not None and facts.bit_rate > SPOTIFY_MAX_BIT_RATE:
        f.append(f'bit rate is {facts.bit_rate / 1e6:.1f} Mbit/s, the most Spotify takes is 25')
    if facts.aspect != '16:9':
        f.append(f'frame is {facts.aspect}, Spotify video needs 16:9')
    if not long_form:
        f.append('Spotify takes long-form videos only, and this is a Short')
    elif ad_break_count < 1:
        shortest = FIRST_BREAK_AFTER_S + LAST_BREAK_BEFORE_END_S
        if facts.duration_s < shortest:
            f.append(f'too short for the Spotify ad break rule: runs {clock(facts.duration_s)}, needs {clock(shortest)} or more '
                     'to hold a break after 2:00 and before the last minute')
        else:
            f.append(f'no ad break fits: Spotify needs one, and no pause between sentences falls between 2:00 and the last '
                     f'minute of this {clock(facts.duration_s)} video')
    return Verdict(f)


def check_facebook_reel(facts: MediaFacts) -> Verdict:
    f: list[str] = []
    w: list[str] = []
    _h264_aac(facts, f)
    if facts.aspect != '9:16':
        f.append(f'frame is {facts.aspect}, Reels need 9:16')
    if facts.duration_s > REEL_SAFE_S:
        w.append(f'runs {clock(facts.duration_s)}; {REEL_SAFE_S:.0f} s is the length Facebook Reels always take, '
                 'so check the Reel length limit before posting')
    if facts.videos and facts.videos[0].width < 720:
        w.append(f'frame is {facts.videos[0].width} px wide, Reels look best at 1080')
    return Verdict(f, w)


def check_facebook_video(facts: MediaFacts) -> Verdict:
    f: list[str] = []
    _h264_aac(facts, f)
    return Verdict(f)


def check_youtube(facts: MediaFacts) -> Verdict:
    f: list[str] = []
    w: list[str] = []
    if not facts.videos:
        f.append('no video stream')
    if not facts.audios:
        w.append('no audio stream')
    if facts.aspect in ('9:16', '1:1') and facts.duration_s > SHORTS_MAX_S:
        w.append(f'{facts.aspect} and over {SHORTS_MAX_S:.0f} s: YouTube posts it as a regular video, not a Short')
    return Verdict(f, w)


def check_instagram(facts: MediaFacts) -> Verdict:
    f: list[str] = []
    w: list[str] = []
    _h264_aac(facts, f)
    if facts.duration_s > INSTAGRAM_MAX_S:
        f.append(f'runs {clock(facts.duration_s)}, Instagram takes {INSTAGRAM_MAX_S / 60:.0f} minutes at most')
    if facts.aspect != '9:16':
        w.append(f'frame is {facts.aspect}: Instagram posts it as a feed video, not a Reel')
    elif facts.duration_s > INSTAGRAM_REEL_MAX_S:
        w.append(f'runs {clock(facts.duration_s)}, longer than a Reel ({INSTAGRAM_REEL_MAX_S / 60:.0f} minutes)')
    return Verdict(f, w)


def check_tiktok(facts: MediaFacts) -> Verdict:
    f: list[str] = []
    w: list[str] = []
    _h264_aac(facts, f)
    if facts.duration_s > TIKTOK_MAX_S:
        f.append(f'runs {clock(facts.duration_s)}, TikTok takes {TIKTOK_MAX_S / 60:.0f} minutes at most')
    if facts.aspect != '9:16':
        w.append(f'frame is {facts.aspect}: TikTok shows 9:16 best')
    return Verdict(f, w)


def check(platform: Platform, facts: MediaFacts, long_form: bool, ad_break_count: int) -> Verdict:
    if platform == 'spotify':
        return check_spotify(facts, long_form, ad_break_count)
    if platform == 'facebook-reel':
        return check_facebook_reel(facts)
    if platform == 'facebook-video':
        return check_facebook_video(facts)
    if platform == 'youtube':
        return check_youtube(facts)
    if platform == 'instagram':
        return check_instagram(facts)
    return check_tiktok(facts)
