"""The shape of DIR/export.json."""

from __future__ import annotations

from typing import NotRequired, TypedDict

import engine_path  # noqa: F401
from schema import AdBreak


class SourceFile(TypedDict):
    file: str  # path as given to export
    sha256: str
    bytes: int


class VideoFacts(TypedDict):
    container: str
    duration_s: float
    bit_rate: int | None
    aspect: str
    video_codec: str
    video_profile: str | None
    width: int
    height: int
    fps: float
    audio_codec: str | None
    audio_profile: str | None
    audio_channels: int | None
    audio_sample_rate: int | None
    audio_bit_rate: int | None
    video_streams: int
    audio_streams: int


class ChapterEntry(TypedDict):
    t: float
    name: str


class PlatformEntry(TypedDict):
    folder: str
    video: str  # relative to the export folder
    sha256: str  # of the copy; equals the source's
    files: list[str]  # every file in the folder, relative to the export folder
    warnings: list[str]


class Manifest(TypedDict):
    name: str
    format: str
    source: SourceFile
    facts: VideoFacts
    title: str
    description: str
    hashtags: list[str]
    tags: list[str]
    chapters: list[ChapterEntry]
    chapters_from: str  # "upload text", "timeline" or "none"
    thumbnail: str | None  # relative to the export folder
    thumbnail_from: str | None  # "recipe/thumbnail.jpg" or "frame at <seconds> s"
    ad_breaks: list[AdBreak]
    ad_breaks_from: str  # "timeline" or "worked out from the timeline"
    text_file: str
    platforms: dict[str, PlatformEntry]
    skipped: dict[str, list[str]]
    warnings: NotRequired[list[str]]
