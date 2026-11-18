"""The errors clip raises for input it cannot use. clip.py prints the message and exits with status 2."""


class ClipError(Exception):
    """Something the caller can fix: a bad moment, a missing file, a source without speech."""


class MomentError(ClipError):
    """A moment in moments.json is not usable."""


class SourceError(ClipError):
    """The source video or its transcript is missing or unusable."""


class FetchError(ClipError):
    """The download or the transcription failed."""
