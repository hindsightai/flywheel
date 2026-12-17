"""The ways an export can fail. Each message says what to change; the command prints it and exits 2."""


class ExportError(Exception):
    """Base of every export failure."""


class ProjectError(ExportError):
    """The project folder lacks a file the export needs, or a file has the wrong shape."""


class ProbeError(ExportError):
    """ffprobe or ffmpeg could not read or process the video."""


class TextError(ExportError):
    """The upload text or packaging file has no title and no description."""


class GateError(ExportError):
    """The video does not meet the requirements of the platforms asked for."""

    def __init__(self, failures: dict[str, list[str]]) -> None:
        self.failures = failures
        lines = [f'{platform}: {reason}' for platform, reasons in failures.items() for reason in reasons]
        super().__init__('the video does not fit:\n  ' + '\n  '.join(lines))
