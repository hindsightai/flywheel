#!/usr/bin/env python3
"""Back up a published video's project to GitHub, verify it, then delete the project folder.

    project-backup <project-dir> --channel example-explainers --youtube-id eKwSYBjCJ_k \\
        --title "Why the Tacoma Narrows Bridge fell" [--date 2026-10-12] [--delete-dir DIR] [--dry-run]
    project-backup scan <dir> [<dir> ...] [--json]      every video project under the folders, with sizes
    project-backup restore <zip> <project-dir>           unpack a backup's images and narration into a project

What goes where:
  git      the re-render recipe, as text: script.py, scenes code, timeline, short facts, takes list, captions,
           imagegen prompt records, the recipe/ documents (script, build brief, short facts, upload text) and a
           backup.json manifest, under <channel>/<YYYY-MM-DD>-<slug>-<youtube-id>/ in the backup repo.
  release  the generated images and the narration takes in one zip (WAV as lossless FLAC), attached to a
           GitHub Release tagged <channel>-<YYYY-MM-DD>-<slug>-<youtube-id>.
  deleted  everything else in the folder: MP4s, frames, stills, logs, scratch. YouTube holds the video.

The folder is deleted only after the commit and the release asset have been read back through the GitHub API
and match (every file's blob hash, the asset's size and SHA-256). Any failure keeps the folder. Re-running is
safe: files already in the repo and an asset already uploaded are not sent again.

Configuration (see .env.example): PROJECT_BACKUP_REPO (owner/name) and PROJECT_BACKUP_TOKEN, or the business
vault entry "GitHub project backup" (password: the token, URL: https://github.com/<owner>/<name>).

Exit codes: 0 backed up and deleted (or already done, or a dry run), 1 a step failed and the folder was kept,
2 usage error, 3 backup not configured (the folder was kept). Standard library only, plus ffmpeg for FLAC.
"""

from __future__ import annotations

import argparse
import ast
import base64
import datetime as dt
import hashlib
import io
import json
import os
import re
import shutil
import sqlite3
import subprocess
import sys
import urllib.error
import urllib.parse
import urllib.request
import zipfile
import zlib
from dataclasses import dataclass, field, replace
from pathlib import Path
from typing import Callable, Iterable, Iterator, Literal, Mapping, Optional, Protocol, Sequence, TextIO

VAULT_ENTRY = "GitHub project backup"
DEFAULT_API = "https://api.github.com"
DEFAULT_BRANCH = "main"
PUSH_ATTEMPTS = 3

TEXT_SUFFIXES = {".py", ".js", ".mjs", ".css", ".json", ".md", ".txt", ".srt", ".vtt", ".svg", ".html", ".yaml",
                 ".yml", ".csv"}
IMAGE_SUFFIXES = {".png", ".jpg", ".jpeg", ".webp", ".gif", ".avif"}
AUDIO_SUFFIXES = {".wav", ".mp3", ".flac", ".m4a", ".ogg", ".opus"}
MEDIA_SUFFIXES = IMAGE_SUFFIXES | AUDIO_SUFFIXES
# Folders inside a project whose images, audio and text records (imagegen prompts, SVG) are sources.
MEDIA_DIRS = ("art", "assets", "images", "img", "narration", "audio")
ROOT_TEXT = ("script.py", "scenes.js", "storyboard.md")
BUILD_TEXT = ("build/timeline.json", "build/beats.json", "build/music.json", "build/short-facts.txt",
              "build/takes.json")
RECIPE_DIR = "recipe"
RECIPE_DOCS = ("script.md", "build-brief.md", "short-facts.md", "upload-text.md")
TEXT_MAX_BYTES = 2_000_000  # a larger "text" file goes in the zip, so the repo stays small
SKIP_DIRS = {"node_modules", ".git", ".paperclip-runtime", "__pycache__"}
MAX_DELETE_LEVELS = 2  # --delete-dir may be the project folder or at most this many levels above it
MANIFEST = "backup.json"
ZIP_DATE = (1980, 1, 1, 0, 0, 0)
MEDIA_REF = re.compile(r"""["'`]([^"'`\s]+\.(?:png|jpe?g|webp|gif|avif|wav|mp3|flac|m4a|ogg|opus))["'`]""", re.I)
YOUTUBE_ID = re.compile(r"^[A-Za-z0-9_-]{11}$")
CHANNEL = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")
REPO = re.compile(r"^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$")


# ---------------------------------------------------------------- errors

class BackupError(Exception):
    """A step failed; the project folder is kept."""
    exit_code = 1


class UsageError(BackupError):
    exit_code = 2


class NotConfigured(BackupError):
    exit_code = 3


class UnsafeDelete(UsageError):
    pass


class OtherProjectsInside(UsageError):
    pass


class GitHubError(BackupError):
    def __init__(self, method: str, url: str, status: int, detail: str) -> None:
        super().__init__(f"GitHub {method} {url}: {'HTTP ' + str(status) if status else 'no answer'} {detail}".strip())
        self.status = status


class PushFailed(BackupError):
    pass


class ReleaseUploadFailed(BackupError):
    pass


class VerificationFailed(BackupError):
    pass


class ArchiveError(BackupError):
    pass


# ---------------------------------------------------------------- model

@dataclass(frozen=True)
class Video:
    channel: str
    youtube_id: str
    title: str
    date: str  # YYYY-MM-DD, the publish date

    @classmethod
    def parse(cls, channel: str, youtube_id: str, title: str, date: Optional[str]) -> Video:
        if not CHANNEL.match(channel):
            raise UsageError(f"--channel must be a lowercase slug such as example-explainers, not {channel!r}")
        if not YOUTUBE_ID.match(youtube_id):
            raise UsageError(f"--youtube-id must be the 11-character video id, not {youtube_id!r}")
        if not title.strip():
            raise UsageError("--title is empty")
        day = date or today_central()
        try:
            dt.date.fromisoformat(day)
        except ValueError:
            raise UsageError(f"--date must be YYYY-MM-DD, not {day!r}") from None
        return cls(channel, youtube_id, title.strip(), day)

    @property
    def slug(self) -> str:
        text = self.title.lower().encode("ascii", "ignore").decode()
        return re.sub(r"[^a-z0-9]+", "-", text).strip("-")[:60].strip("-") or "video"

    @property
    def folder(self) -> str:
        return f"{self.date}-{self.slug}-{self.youtube_id}"

    @property
    def url(self) -> str:
        return f"https://www.youtube.com/watch?v={self.youtube_id}"


@dataclass(frozen=True)
class LocalFile:
    rel: str  # path relative to the project folder (or, for left-out files, to the delete folder)
    path: Path
    size: int


@dataclass(frozen=True)
class Plan:
    project: Path
    delete_dir: Path
    text: tuple[LocalFile, ...]
    binary: tuple[LocalFile, ...]
    left_out: tuple[LocalFile, ...]
    notes: tuple[str, ...]
    other_projects: tuple[Path, ...]

    @property
    def text_bytes(self) -> int:
        return sum(f.size for f in self.text)

    @property
    def binary_bytes(self) -> int:
        return sum(f.size for f in self.binary)

    @property
    def left_out_bytes(self) -> int:
        return sum(f.size for f in self.left_out)


@dataclass(frozen=True)
class ArchiveEntry:
    name: str  # name in the zip
    source: str  # project-relative path it restores to
    size: int  # bytes of the source file
    stored: Literal["flac", "deflate", "store"]


@dataclass(frozen=True)
class Archive:
    name: str
    data: bytes
    entries: tuple[ArchiveEntry, ...]

    @property
    def sha256(self) -> str:
        return hashlib.sha256(self.data).hexdigest()


@dataclass(frozen=True)
class Config:
    repo: str
    token: str
    branch: str = DEFAULT_BRANCH
    api: str = DEFAULT_API


@dataclass(frozen=True)
class VaultEntry:
    url: str
    password: str


@dataclass(frozen=True)
class TreeEntry:
    path: str
    type: str
    sha: str
    size: int


@dataclass(frozen=True)
class Asset:
    id: int
    name: str
    size: int
    state: str
    digest: Optional[str]


@dataclass(frozen=True)
class Release:
    id: int
    tag: str
    upload_url: str
    assets: tuple[Asset, ...]


@dataclass(frozen=True)
class Outcome:
    folder: str  # <channel>/<folder> in the repo
    commit: str
    pushed: bool  # False when the repo already held these files
    release_tag: Optional[str]
    uploaded: bool  # False when the asset was already there, or there was nothing to zip
    deleted_bytes: int


def today_central() -> str:
    try:
        from zoneinfo import ZoneInfo
        return dt.datetime.now(ZoneInfo("America/Chicago")).date().isoformat()
    except Exception:  # no tz database on this host
        return dt.datetime.now(dt.timezone.utc).date().isoformat()


def human(n: int) -> str:
    value = float(n)
    for unit in ("B", "KB", "MB", "GB"):
        if value < 1000 or unit == "GB":
            return f"{value:.0f} {unit}" if unit == "B" else f"{value:.1f} {unit}"
        value /= 1000
    return f"{value:.1f} GB"


# ---------------------------------------------------------------- what to keep

def walk_files(root: Path) -> Iterator[Path]:
    """Regular files under root, not following symlinks, skipping dependency and VCS folders."""
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = sorted(d for d in dirnames if d not in SKIP_DIRS)
        for name in sorted(filenames):
            p = Path(dirpath) / name
            if p.is_file() and not p.is_symlink():
                yield p


def is_engine_copy(folder: Path) -> bool:
    return (folder / "engine" / "voice.py").is_file()


def find_projects(root: Path) -> list[Path]:
    """Video projects (a script.py beside scenes.js or scenes/) under root, leaving out engine copies' examples."""
    found: list[Path] = []
    for dirpath, dirnames, filenames in os.walk(root):
        here = Path(dirpath)
        dirnames[:] = sorted(d for d in dirnames if d not in SKIP_DIRS
                             and not (d == "examples" and is_engine_copy(here)))
        if "script.py" in filenames and ("scenes.js" in filenames or "scenes" in dirnames):
            found.append(here)
    return found


def voice_takes(project: Path) -> tuple[list[Path], Optional[str]]:
    """The narration cache files a re-render needs, and a note on how they were chosen."""
    cache = project / "build" / "voice"
    if not cache.is_dir():
        return [], None
    listed = project / "build" / "takes.json"
    if listed.is_file():
        data = json.loads(listed.read_text())
        tags = data.get("takes") if isinstance(data, dict) else None
        if not isinstance(tags, list) or not all(isinstance(t, str) for t in tags):
            raise BackupError(f"{listed} is not {{\"takes\": [tag, ...]}}")
        files = [p for t in tags for p in sorted(cache.glob(f"{t}.*")) if p.is_file() and is_take_file(p)]
        missing = [t for t in tags if not (cache / f"{t}.json").is_file()]
        if missing:
            raise BackupError(f"build/takes.json names takes missing from build/voice: {', '.join(missing)}")
        return files, None
    # Built before the engine wrote takes.json: keep every finished take and drop the raw Gemini downloads, which a
    # cached take never reads again.
    files = sorted(p for p in cache.iterdir() if p.is_file() and is_take_file(p))
    return files, "no build/takes.json, so every narration take in build/voice is kept, stale ones included"


def is_take_file(p: Path) -> bool:
    stem, _, rest = p.name.partition(".")
    return bool(re.fullmatch(r"[0-9a-f]{16}", stem)) and rest in ("json", "wav", "mp3", "txt")


def classify(p: Path) -> Literal["text", "binary", "other"]:
    suffix = p.suffix.lower()
    if suffix in TEXT_SUFFIXES:
        if p.stat().st_size > TEXT_MAX_BYTES:
            return "binary"
        try:
            p.read_bytes().decode("utf-8")
        except UnicodeDecodeError:
            return "binary"
        return "text"
    if suffix in MEDIA_SUFFIXES:
        return "binary"
    return "other"


def referenced_media(project: Path, code: Iterable[Path]) -> list[Path]:
    """Images and audio the scene code or script names by a path that exists in the project."""
    found: list[Path] = []
    root = project.resolve()
    for src in code:
        for m in MEDIA_REF.finditer(src.read_text(errors="replace")):
            for base in (src.parent, project):
                p = (base / m.group(1)).resolve()
                if p.is_file() and root in p.parents:
                    found.append(p)
                    break
    return found


def plan_backup(project: Path, delete_dir: Optional[Path] = None, allow_other_projects: bool = False) -> Plan:
    project = project.resolve()
    if not (project / "script.py").is_file():
        raise UsageError(f"{project} has no script.py; give the video's engine project folder")
    target = (delete_dir or project).resolve()
    check_delete_dir(project, target)

    text: dict[Path, None] = {}
    binary: dict[Path, None] = {}
    notes: list[str] = []

    def add(p: Path) -> None:
        kind = classify(p)
        if kind == "text":
            text[p] = None
        elif kind == "binary":
            binary[p] = None

    for rel in ROOT_TEXT + BUILD_TEXT:
        if (project / rel).is_file():
            text[project / rel] = None
    for p in sorted(project.glob("*.md")):
        add(p)
    for p in sorted((project / "out").glob("*.srt")):
        text[p] = None
    for sub in ("scenes", RECIPE_DIR) + MEDIA_DIRS:
        if (project / sub).is_dir():
            for p in walk_files(project / sub):
                add(p)
    takes, note = voice_takes(project)
    if note:
        notes.append(note)
    for p in takes:
        binary[p] = None
    code = [p for p in text if p.suffix in (".js", ".py")]
    for p in referenced_media(project, code):
        if p not in text:
            binary[p] = None
    for p in list(text):  # a text file that was also picked as binary stays binary
        if p in binary:
            del text[p]

    missing = [d for d in RECIPE_DOCS if not (project / RECIPE_DIR / d).is_file()]
    if missing:
        notes.append(f"recipe/ lacks {', '.join(missing)} (they stay on the Paperclip issues)")

    kept = set(text) | set(binary)
    left_out = [LocalFile(p.relative_to(target).as_posix(), p, p.stat().st_size)
                for p in walk_files(target) if p.resolve() not in kept]
    # A project inside the video's own project folder (a deliver/ or lane copy) is a copy of this video.
    others = tuple(p for p in find_projects(target) if p.resolve() != project and project not in p.resolve().parents)
    if others and not allow_other_projects:
        raise OtherProjectsInside(
            f"{target} also holds other video projects: {', '.join(str(p) for p in others)}. Give the video's own "
            "folder, or pass --allow-other-projects when they are copies of this video (render lanes, drafts).")

    def files(paths: Iterable[Path]) -> tuple[LocalFile, ...]:
        return tuple(sorted((LocalFile(p.relative_to(project).as_posix(), p, p.stat().st_size) for p in paths),
                            key=lambda f: f.rel))

    return Plan(project, target, files(text), files(binary), tuple(left_out), tuple(notes), others)


def check_delete_dir(project: Path, target: Path) -> None:
    if target != project and target not in project.parents:
        raise UnsafeDelete(f"--delete-dir {target} does not contain the project {project}")
    if len(project.relative_to(target).parts) > MAX_DELETE_LEVELS:
        raise UnsafeDelete(f"--delete-dir {target} is more than {MAX_DELETE_LEVELS} levels above the project")
    protected = {Path("/"), Path.home().resolve(), Path("/workspace")}
    if target in protected or (target / ".paperclip-runtime").exists() or target.parent.name == "runs":
        raise UnsafeDelete(f"refusing to delete {target}: it is a workspace root, not a video's folder")


# ---------------------------------------------------------------- the zip

def has_ffmpeg() -> bool:
    return shutil.which("ffmpeg") is not None


def ffmpeg(args: Sequence[str], data: Optional[bytes] = None) -> bytes:
    res = subprocess.run(["ffmpeg", "-v", "error", *args], input=data, capture_output=True)
    if res.returncode != 0:
        raise ArchiveError(f"ffmpeg {' '.join(args[:4])}: {res.stderr.decode(errors='replace')[-300:]}")
    return res.stdout


def wav_codec(path: Path) -> str:
    res = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "a:0", "-show_entries", "stream=codec_name",
                          "-of", "default=nw=1:nk=1", str(path)], capture_output=True, text=True)
    return res.stdout.strip() if res.returncode == 0 and res.stdout.strip() else "pcm_s16le"


def flac_of(path: Path) -> Optional[bytes]:
    """The WAV as FLAC, checked to decode to the same samples; None when ffmpeg cannot do that."""
    if not has_ffmpeg():
        return None
    try:
        flac = ffmpeg(["-i", str(path), "-map_metadata", "-1", "-c:a", "flac", "-compression_level", "8",
                       "-fflags", "+bitexact", "-flags:a", "+bitexact", "-f", "flac", "-"])
        original = ffmpeg(["-i", str(path), "-c:a", "pcm_s32le", "-f", "s32le", "-"])
        decoded = ffmpeg(["-f", "flac", "-i", "-", "-c:a", "pcm_s32le", "-f", "s32le", "-"], flac)
    except ArchiveError:
        return None
    return flac if hashlib.sha256(original).digest() == hashlib.sha256(decoded).digest() else None


def build_archive(plan: Plan, name: str) -> Optional[Archive]:
    """One deterministic zip of the binary files: the same files give the same bytes, so a re-run matches."""
    if not plan.binary:
        return None
    buf = io.BytesIO()
    entries: list[ArchiveEntry] = []
    with zipfile.ZipFile(buf, "w") as zf:
        for f in plan.binary:
            suffix = f.path.suffix.lower()
            flac = flac_of(f.path) if suffix == ".wav" else None
            if flac is not None and len(flac) < f.size:
                entry = ArchiveEntry(f.rel + ".flac", f.rel, f.size, "flac")
                write_entry(zf, entry, flac, zipfile.ZIP_STORED, wav_codec(f.path))
            elif suffix in IMAGE_SUFFIXES or suffix in (".mp3", ".flac", ".m4a", ".ogg", ".opus"):
                entry = ArchiveEntry(f.rel, f.rel, f.size, "store")
                write_entry(zf, entry, f.path.read_bytes(), zipfile.ZIP_STORED)
            else:
                entry = ArchiveEntry(f.rel, f.rel, f.size, "deflate")
                write_entry(zf, entry, f.path.read_bytes(), zipfile.ZIP_DEFLATED)
            entries.append(entry)
    return Archive(name, buf.getvalue(), tuple(entries))


def write_entry(zf: zipfile.ZipFile, entry: ArchiveEntry, data: bytes, method: int, codec: str = "") -> None:
    info = zipfile.ZipInfo(entry.name, ZIP_DATE)
    info.compress_type = method
    info.external_attr = 0o644 << 16
    info.comment = codec.encode()  # restore writes the WAV back in its original sample format
    zf.writestr(info, data, compress_type=method, compresslevel=9 if method == zipfile.ZIP_DEFLATED else None)


def restore(zip_path: Path, project: Path, out: TextIO) -> int:
    project.mkdir(parents=True, exist_ok=True)
    root = project.resolve()
    with zipfile.ZipFile(zip_path) as zf:
        for info in zf.infolist():
            name = info.filename[:-5] if info.filename.endswith(".wav.flac") else info.filename
            dest = (root / name).resolve()
            if root not in dest.parents:
                raise UsageError(f"{zip_path}: entry {info.filename!r} points outside the project")
            dest.parent.mkdir(parents=True, exist_ok=True)
            data = zf.read(info)
            if name != info.filename:
                codec = info.comment.decode() or "pcm_s16le"
                # to a file, not a pipe, so ffmpeg can write the WAV header's sizes
                ffmpeg(["-y", "-f", "flac", "-i", "-", "-c:a", codec, "-fflags", "+bitexact", "-flags:a",
                        "+bitexact", str(dest)], data)
            else:
                dest.write_bytes(data)
    manifest = project / MANIFEST
    if manifest.is_file():
        folder = json.loads(manifest.read_text()).get("project_folder")
        if isinstance(folder, str) and folder != project.name:
            print(f"note: the backup was built in a folder named {folder!r}; without MUSIC['seed'] in script.py the "
                  "music is seeded by the folder name, so rename the folder or set the seed from backup.json",
                  file=out)
    print(f"restored {zip_path.name} into {project}", file=out)
    return 0


# ---------------------------------------------------------------- the manifest

def short_facts(project: Path) -> dict[str, str]:
    p = project / "build" / "short-facts.txt"
    if not p.is_file():
        return {}
    facts: dict[str, str] = {}
    for line in p.read_text().splitlines():
        key, sep, value = line.partition(": ")
        if sep:
            facts[key.strip()] = value.strip()
    return facts


def music_settings(project: Path) -> dict[str, object]:
    """The music the video was built with: its written SCORE (mood, key, tempo, seed), else the library style of
    MUSIC and its seed (the engine seeds a style with the project folder's name unless MUSIC sets one)."""
    default_seed = zlib.crc32(project.name.encode()) % 10_000
    music: object = None
    written: object = None
    try:
        for node in ast.parse((project / "script.py").read_text()).body:
            if not isinstance(node, ast.Assign):
                continue
            names = {t.id for t in node.targets if isinstance(t, ast.Name)}
            if "SCORE" in names:
                try:
                    written = ast.literal_eval(node.value)
                except ValueError:
                    written = "not a literal"
            if "MUSIC" in names:
                music = ast.literal_eval(node.value)
    except (SyntaxError, ValueError):
        return {"style": "unknown (MUSIC is not a literal)", "seed": default_seed, "seed_from": "project folder name"}
    if isinstance(written, dict):
        seed = written.get("seed", 1)
        return {"style": "score", "mood": str(written.get("mood")), "key": str(written.get("key")),
                "bpm": written.get("bpm"), "seed": seed if isinstance(seed, int) else 1, "seed_from": "script.py SCORE"}
    if written is not None:
        return {"style": "score (SCORE is not a literal; see build/music.json)", "seed_from": "script.py SCORE"}
    d = music if isinstance(music, dict) else {}
    seed = d.get("seed")
    return {"style": str(d.get("style", "calm")),
            "seed": seed if isinstance(seed, int) else default_seed,
            "seed_from": "script.py MUSIC" if isinstance(seed, int) else "project folder name"}


def manifest(plan: Plan, video: Video, folder: str, tag: Optional[str], archive: Optional[Archive]) -> bytes:
    facts = short_facts(plan.project)
    data: dict[str, object] = {
        "channel": video.channel,
        "youtube_id": video.youtube_id,
        "youtube_url": video.url,
        "title": video.title,
        "published": video.date,
        "folder": f"{video.channel}/{folder}",
        "project_folder": plan.project.name,
        "engine_commit": facts.get("engine_commit"),
        "narrated_by": facts.get("narrated_by"),
        "music": music_settings(plan.project),
        "binaries": None if archive is None else {
            "release_tag": tag,
            "asset": archive.name,
            "size": len(archive.data),
            "sha256": archive.sha256,
            "files": [{"path": e.source, "size": e.size, "stored": e.stored} for e in archive.entries],
        },
        "restore": ("Copy this folder to a project folder named project_folder, download the release asset, and run "
                    "`project-backup restore <asset> <project folder>`; then build with the video engine at "
                    "engine_commit."),
    }
    return (json.dumps(data, indent=1, ensure_ascii=False) + "\n").encode()


# ---------------------------------------------------------------- GitHub

@dataclass(frozen=True)
class HttpResponse:
    status: int
    body: bytes


class Transport(Protocol):
    def __call__(self, method: str, url: str, headers: Mapping[str, str], body: Optional[bytes]) -> HttpResponse: ...


def urllib_transport(method: str, url: str, headers: Mapping[str, str], body: Optional[bytes]) -> HttpResponse:
    req = urllib.request.Request(url, data=body, method=method, headers=dict(headers))
    try:
        with urllib.request.urlopen(req, timeout=600) as resp:
            return HttpResponse(resp.status, resp.read())
    except urllib.error.HTTPError as e:
        return HttpResponse(e.code, e.read())
    except (urllib.error.URLError, TimeoutError, OSError) as e:
        raise GitHubError(method, url, 0, str(getattr(e, "reason", e))) from e


JsonObj = dict[str, object]


def obj(value: object, what: str) -> JsonObj:
    if not isinstance(value, dict):
        raise BackupError(f"GitHub answered {what} with {type(value).__name__}, not an object")
    return {str(k): v for k, v in value.items()}


def string(d: JsonObj, key: str, what: str) -> str:
    v = d.get(key)
    if not isinstance(v, str):
        raise BackupError(f"GitHub {what} has no string {key!r}")
    return v


def integer(d: JsonObj, key: str, what: str) -> int:
    v = d.get(key)
    if not isinstance(v, int) or isinstance(v, bool):
        raise BackupError(f"GitHub {what} has no integer {key!r}")
    return v


def items(value: object, what: str) -> list[JsonObj]:
    if not isinstance(value, list):
        raise BackupError(f"GitHub {what} is not a list")
    return [obj(v, what) for v in value]


def read_asset(d: JsonObj) -> Asset:
    digest = d.get("digest")
    return Asset(integer(d, "id", "asset"), string(d, "name", "asset"), integer(d, "size", "asset"),
                 string(d, "state", "asset"), digest if isinstance(digest, str) else None)


def read_release(d: JsonObj) -> Release:
    return Release(integer(d, "id", "release"), string(d, "tag_name", "release"), string(d, "upload_url", "release"),
                   tuple(read_asset(a) for a in items(d.get("assets", []), "release assets")))


def git_blob_sha(data: bytes) -> str:
    return hashlib.sha1(b"blob %d\0" % len(data) + data).hexdigest()


class GitHub:
    """The repo's REST API: git data for the text, releases for the zip."""

    def __init__(self, config: Config, transport: Transport) -> None:
        self.config = config
        self.transport = transport
        self.base = f"{config.api.rstrip('/')}/repos/{config.repo}"

    def call(self, method: str, url: str, payload: object = None, ok: Sequence[int] = (200,),
             raw: Optional[bytes] = None, content_type: str = "application/json") -> tuple[int, object]:
        url = url if url.startswith("http") else self.base + url
        headers = {"Authorization": f"Bearer {self.config.token}", "Accept": "application/vnd.github+json",
                   "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "agent-business-project-backup"}
        body = raw
        if payload is not None:
            body = json.dumps(payload).encode()
        if body is not None:
            headers["Content-Type"] = content_type
        resp = self.transport(method, url, headers, body)
        if resp.status not in ok:
            detail = resp.body.decode(errors="replace")[:300]
            hint = " (the token is missing, expired, or lacks Contents read and write on this repo)" \
                if resp.status in (401, 403) else ""
            raise GitHubError(method, url, resp.status, detail + hint)
        if not resp.body:
            return resp.status, None
        try:
            return resp.status, json.loads(resp.body)
        except json.JSONDecodeError:
            return resp.status, None

    # git data
    def head(self) -> Optional[str]:
        status, data = self.call("GET", f"/git/ref/heads/{self.config.branch}", ok=(200, 404, 409))
        if status != 200:
            return None  # 404: no such branch; 409: the repo is empty
        return string(obj(obj(data, "ref").get("object"), "ref object"), "sha", "ref object")

    def init_repo(self) -> None:
        readme = b"# Project backups\n\nRe-render recipes of published videos, written by project-backup.\n"
        self.call("PUT", "/contents/README.md", {"message": "Start the project backup repo",
                                                 "content": base64.b64encode(readme).decode(),
                                                 "branch": self.config.branch}, ok=(201,))

    def commit_tree(self, commit: str) -> str:
        _, data = self.call("GET", f"/git/commits/{commit}")
        return string(obj(obj(data, "commit").get("tree"), "commit tree"), "sha", "commit tree")

    def tree(self, sha: str, recursive: bool = False) -> list[TreeEntry]:
        _, data = self.call("GET", f"/git/trees/{sha}" + ("?recursive=1" if recursive else ""))
        d = obj(data, "tree")
        if d.get("truncated") is True:
            raise BackupError(f"GitHub truncated tree {sha}; the folder is too large to verify")
        out = []
        for e in items(d.get("tree"), "tree entries"):
            size = e.get("size")
            out.append(TreeEntry(string(e, "path", "tree entry"), string(e, "type", "tree entry"),
                                 string(e, "sha", "tree entry"), size if isinstance(size, int) else 0))
        return out

    def subtree(self, root: str, path: str) -> Optional[str]:
        sha = root
        for part in path.split("/"):
            match = [e for e in self.tree(sha) if e.path == part and e.type == "tree"]
            if not match:
                return None
            sha = match[0].sha
        return sha

    def folder_files(self, root: str, path: str) -> dict[str, TreeEntry]:
        sha = self.subtree(root, path)
        if sha is None:
            return {}
        return {e.path: e for e in self.tree(sha, recursive=True) if e.type == "blob"}

    def find_folder(self, root: str, channel: str, youtube_id: str) -> Optional[str]:
        sha = self.subtree(root, channel)
        if sha is None:
            return None
        names = sorted(e.path for e in self.tree(sha) if e.type == "tree" and e.path.endswith("-" + youtube_id))
        return names[0] if names else None

    def create_blob(self, data: bytes) -> str:
        _, res = self.call("POST", "/git/blobs", {"content": base64.b64encode(data).decode(), "encoding": "base64"},
                           ok=(201,))
        return string(obj(res, "blob"), "sha", "blob")

    def create_tree(self, base: str, entries: list[JsonObj]) -> str:
        _, res = self.call("POST", "/git/trees", {"base_tree": base, "tree": entries}, ok=(201,))
        return string(obj(res, "tree"), "sha", "tree")

    def create_commit(self, message: str, tree: str, parent: str) -> str:
        _, res = self.call("POST", "/git/commits", {"message": message, "tree": tree, "parents": [parent]}, ok=(201,))
        return string(obj(res, "commit"), "sha", "commit")

    def move_branch(self, commit: str) -> bool:
        """Fast-forward the branch; False when another push moved it first."""
        status, _ = self.call("PATCH", f"/git/refs/heads/{self.config.branch}", {"sha": commit, "force": False},
                              ok=(200, 409, 422))
        return status == 200

    # releases
    def release(self, tag: str) -> Optional[Release]:
        status, data = self.call("GET", f"/releases/tags/{urllib.parse.quote(tag, safe='')}", ok=(200, 404))
        return read_release(obj(data, "release")) if status == 200 else None

    def create_release(self, tag: str, commit: str, name: str, body: str) -> Release:
        _, data = self.call("POST", "/releases", {"tag_name": tag, "target_commitish": commit, "name": name,
                                                  "body": body}, ok=(201,))
        return read_release(obj(data, "release"))

    def assets(self, release_id: int) -> list[Asset]:
        _, data = self.call("GET", f"/releases/{release_id}/assets?per_page=100")
        return [read_asset(a) for a in items(data, "release assets")]

    def delete_asset(self, asset_id: int) -> None:
        self.call("DELETE", f"/releases/assets/{asset_id}", ok=(204,))

    def upload_asset(self, release: Release, name: str, data: bytes) -> Asset:
        url = release.upload_url.split("{", 1)[0] + "?name=" + urllib.parse.quote(name)
        _, res = self.call("POST", url, raw=data, ok=(201,), content_type="application/zip")
        return read_asset(obj(res, "asset"))


# ---------------------------------------------------------------- the backup

def push_folder(gh: GitHub, prefix: str, files: Mapping[str, bytes], message: str) -> tuple[str, bool]:
    """Make the repo's folder hold exactly these files. Returns the commit and whether a new one was pushed."""
    want = {rel: git_blob_sha(data) for rel, data in files.items()}
    try:
        for _ in range(PUSH_ATTEMPTS):
            head = gh.head()
            if head is None:
                gh.init_repo()
                head = gh.head()
                if head is None:
                    raise PushFailed(f"the branch {gh.config.branch} is missing after creating the first commit")
            root = gh.commit_tree(head)
            have = {rel: e.sha for rel, e in gh.folder_files(root, prefix).items()}
            if have == want:
                return head, False
            entries: list[JsonObj] = []
            for rel in sorted(want):
                if have.get(rel) != want[rel]:
                    entries.append({"path": f"{prefix}/{rel}", "mode": "100644", "type": "blob",
                                    "sha": gh.create_blob(files[rel])})
            for rel in sorted(set(have) - set(want)):
                entries.append({"path": f"{prefix}/{rel}", "mode": "100644", "type": "blob", "sha": None})
            commit = gh.create_commit(message, gh.create_tree(root, entries), head)
            if gh.move_branch(commit):
                return commit, True
    except GitHubError as e:
        raise PushFailed(f"push to {gh.config.repo} failed: {e}") from e
    raise PushFailed(f"the branch {gh.config.branch} kept moving during {PUSH_ATTEMPTS} attempts")


def verify_folder(gh: GitHub, prefix: str, files: Mapping[str, bytes]) -> None:
    try:
        head = gh.head()
        have = gh.folder_files(gh.commit_tree(head), prefix) if head else {}
    except GitHubError as e:
        raise VerificationFailed(f"could not read {prefix} back: {e}") from e
    problems = []
    for rel, data in sorted(files.items()):
        entry = have.get(rel)
        if entry is None:
            problems.append(f"{rel} missing")
        elif entry.sha != git_blob_sha(data) or entry.size != len(data):
            problems.append(f"{rel} differs ({entry.size} bytes in the repo, {len(data)} here)")
    if problems:
        raise VerificationFailed(f"{gh.config.repo}/{prefix} does not match: " + "; ".join(problems[:10]))


def asset_matches(asset: Asset, archive: Archive) -> bool:
    return (asset.state == "uploaded" and asset.size == len(archive.data)
            and (asset.digest is None or asset.digest == f"sha256:{archive.sha256}"))


def upload_release(gh: GitHub, tag: str, commit: str, video: Video, prefix: str, archive: Archive) -> bool:
    """Make the release hold this archive. Returns whether it was uploaded now."""
    try:
        release = gh.release(tag)
        if release is None:
            body = (f"{video.title}\n\n{video.url}\n\nRecipe: `{prefix}/` at {commit[:12]}. "
                    f"Restore: `project-backup restore {archive.name} <project folder>`.")
            release = gh.create_release(tag, commit, f"{video.channel}: {video.title}", body)
        same = [a for a in gh.assets(release.id) if a.name == archive.name]
        if same and asset_matches(same[0], archive):
            return False
        for a in same:  # a failed or older upload under the same name
            gh.delete_asset(a.id)
        gh.upload_asset(release, archive.name, archive.data)
        return True
    except GitHubError as e:
        raise ReleaseUploadFailed(f"release {tag}: {e}") from e


def verify_release(gh: GitHub, tag: str, archive: Archive) -> None:
    try:
        release = gh.release(tag)
        assets = gh.assets(release.id) if release else []
    except GitHubError as e:
        raise VerificationFailed(f"could not read release {tag} back: {e}") from e
    match = [a for a in assets if a.name == archive.name]
    if not match:
        raise VerificationFailed(f"release {tag} has no asset {archive.name}")
    a = match[0]
    if not asset_matches(a, archive):
        raise VerificationFailed(f"release asset {archive.name} is {a.state}, {a.size} bytes, {a.digest}; "
                                 f"expected uploaded, {len(archive.data)} bytes, sha256:{archive.sha256}")


def back_up(plan: Plan, video: Video, gh: GitHub, out: TextIO) -> Outcome:
    head = gh.head()
    existing = gh.find_folder(gh.commit_tree(head), video.channel, video.youtube_id) if head else None
    if existing:  # a re-run on a later day keeps the first run's folder and date
        video = replace(video, date=existing[:10])
    folder = video.folder
    prefix = f"{video.channel}/{folder}"
    tag = f"{video.channel}-{folder}"
    archive = build_archive(plan, f"{folder}.zip")
    files = {f.rel: f.path.read_bytes() for f in plan.text}
    files[MANIFEST] = manifest(plan, video, folder, tag if archive else None, archive)

    commit, pushed = push_folder(gh, prefix, files, f"Back up {video.channel}: {video.title} ({video.youtube_id})")
    print(f"{'pushed' if pushed else 'already in the repo'}: {len(files)} files to {gh.config.repo}/{prefix} "
          f"at {commit[:12]}", file=out)
    uploaded = False
    if archive:
        uploaded = upload_release(gh, tag, commit, video, prefix, archive)
        print(f"{'uploaded' if uploaded else 'already uploaded'}: {archive.name} "
              f"({human(len(archive.data))}, {len(archive.entries)} files) to release {tag}", file=out)
    verify_folder(gh, prefix, files)
    if archive:
        verify_release(gh, tag, archive)
    print("verified: every file read back from GitHub matches", file=out)

    freed = sum(f.stat().st_size for f in walk_all(plan.delete_dir))
    shutil.rmtree(plan.delete_dir)
    print(f"deleted {plan.delete_dir} ({human(freed)})", file=out)
    return Outcome(prefix, commit, pushed, tag if archive else None, uploaded, freed)


def walk_all(root: Path) -> Iterator[Path]:
    for dirpath, _, filenames in os.walk(root):
        for name in filenames:
            p = Path(dirpath) / name
            if p.is_file() and not p.is_symlink():
                yield p


def already_done(gh: GitHub, video: Video) -> Optional[str]:
    """The repo folder of a video whose backup is complete, for a re-run after its project folder is gone."""
    head = gh.head()
    if head is None:
        return None
    root = gh.commit_tree(head)
    folder = gh.find_folder(root, video.channel, video.youtube_id)
    if folder is None or MANIFEST not in gh.folder_files(root, f"{video.channel}/{folder}"):
        return None
    return f"{video.channel}/{folder}"


# ---------------------------------------------------------------- configuration

VaultReader = Callable[[str], Optional[VaultEntry]]


def read_vault(entry: str) -> Optional[VaultEntry]:
    vault = shutil.which("vault")
    if not vault or not os.environ.get("KEEPASS_DB"):
        return None
    shown = subprocess.run([vault, "show", entry], capture_output=True, text=True)
    secret = subprocess.run([vault, "get-password", entry], capture_output=True, text=True)
    if shown.returncode != 0 or secret.returncode != 0:
        return None
    url = next((line[5:].strip() for line in shown.stdout.splitlines() if line.startswith("url: ")), "")
    return VaultEntry(url, secret.stdout.strip())


def repo_from_url(url: str) -> str:
    m = re.match(r"^(?:https://github\.com/)?([A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+?)(?:\.git)?/?$", url.strip())
    return m.group(1) if m else ""


def load_config(env: Mapping[str, str], vault: VaultReader) -> Config:
    repo = env.get("PROJECT_BACKUP_REPO", "").strip()
    token = env.get("PROJECT_BACKUP_TOKEN", "").strip()
    entry_name = env.get("PROJECT_BACKUP_VAULT_ENTRY", VAULT_ENTRY)
    if not (repo and token):
        entry = vault(entry_name)
        if entry:
            repo = repo or repo_from_url(entry.url)
            token = token or entry.password
    if not repo or not token:
        raise NotConfigured(
            "backup not configured: no GitHub repo or token (PROJECT_BACKUP_REPO and PROJECT_BACKUP_TOKEN, or the "
            f"vault entry \"{entry_name}\" with the token as its password and the repo URL). Nothing was deleted.")
    if not REPO.match(repo):
        raise NotConfigured(f"backup not configured: PROJECT_BACKUP_REPO must be owner/name, not {repo!r}")
    return Config(repo, token, env.get("PROJECT_BACKUP_BRANCH", "") or DEFAULT_BRANCH,
                  env.get("PROJECT_BACKUP_API", "") or DEFAULT_API)


# ---------------------------------------------------------------- output

def group_sizes(files: Iterable[LocalFile], depth: int = 2) -> list[tuple[str, int, int]]:
    """Sizes by folder (at most depth levels deep); files at the top level stand alone."""
    groups: dict[str, list[int]] = {}
    for f in files:
        folders = f.rel.split("/")[:-1]
        key = "/".join(folders[:depth]) + "/" if folders else f.rel
        groups.setdefault(key, []).append(f.size)
    return sorted(((k, len(v), sum(v)) for k, v in groups.items()), key=lambda g: -g[2])


def print_plan(plan: Plan, video: Video, archive: Optional[Archive], out: TextIO) -> None:
    print(f"Dry run for {plan.project} ({video.channel}, {video.youtube_id}, \"{video.title}\")", file=out)
    print(f"\nKept in git under {video.channel}/{video.folder}/ ({len(plan.text)} files, "
          f"{human(plan.text_bytes)}, plus {MANIFEST}):", file=out)
    for f in plan.text:
        print(f"  {f.rel}  {human(f.size)}", file=out)
    print(f"\nZipped for the release ({len(plan.binary)} files, {human(plan.binary_bytes)}"
          + (f", zip {human(len(archive.data))}" if archive else "") + "):", file=out)
    for f in plan.binary:
        print(f"  {f.rel}  {human(f.size)}", file=out)
    print(f"\nDeleted with {plan.delete_dir} and not kept ({len(plan.left_out)} files, "
          f"{human(plan.left_out_bytes)}):", file=out)
    for key, n, size in group_sizes(plan.left_out)[:25]:
        print(f"  {key}  {n} files, {human(size)}", file=out)
    total = plan.text_bytes + plan.binary_bytes + plan.left_out_bytes
    print(f"\nFolder total {human(total)}; all of it is deleted after the backup is verified.", file=out)
    if plan.other_projects:
        print("Other projects inside, deleted too: " + ", ".join(str(p) for p in plan.other_projects), file=out)
    for note in plan.notes:
        print(f"note: {note}", file=out)


@dataclass(frozen=True)
class ScanRow:
    project: str
    title: str
    total_bytes: int
    text_bytes: int
    binary_bytes: int
    zip_bytes: Optional[int]
    notes: list[str] = field(default_factory=list)


def script_title(project: Path) -> str:
    try:
        for node in ast.parse((project / "script.py").read_text()).body:
            if isinstance(node, ast.Assign) and any(isinstance(t, ast.Name) and t.id == "TITLE" for t in node.targets):
                value = ast.literal_eval(node.value)
                return value if isinstance(value, str) else ""
    except (SyntaxError, ValueError):
        return ""
    return ""


def scan(roots: Sequence[Path], measure: bool) -> list[ScanRow]:
    rows = []
    for root in roots:
        for project in find_projects(root):
            try:
                plan = plan_backup(project, allow_other_projects=True)
            except BackupError as e:
                rows.append(ScanRow(str(project), script_title(project), 0, 0, 0, None, [str(e)]))
                continue
            archive = build_archive(plan, "measure.zip") if measure else None
            rows.append(ScanRow(str(project), script_title(project),
                                plan.text_bytes + plan.binary_bytes + plan.left_out_bytes, plan.text_bytes,
                                plan.binary_bytes, len(archive.data) if archive else None, list(plan.notes)))
    return rows


# ---------------------------------------------------------------- command line

MEDIA_DB_RUNNER = Path("/media-db/media.db")


def note_in_media_db(youtube_id: str, folder: str, env: Mapping[str, str], out: TextIO) -> None:
    """Record the backup's folder in the video experiment database (media-db), where there is one: MEDIA_DB,
    or the media runner's mount. A failure is reported and never fails the backup."""
    path = Path(env["MEDIA_DB"]) if env.get("MEDIA_DB") else MEDIA_DB_RUNNER
    if not path.exists():
        return
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "media-db"))
    import media_db  # noqa: PLC0415  (only where the database exists)
    try:
        media_db.record_backup_path(path, youtube_id, folder, dt.datetime.now(dt.timezone.utc))
        print(f"media-db: recorded the backup folder of {youtube_id}", file=out)
    except (media_db.MediaDbError, sqlite3.Error) as e:
        print(f"media-db: backup folder not recorded ({e}); the backup itself is done", file=out)


def main(argv: Sequence[str], env: Mapping[str, str], out: TextIO, err: TextIO,
         transport: Transport = urllib_transport, vault: VaultReader = read_vault) -> int:
    try:
        if argv[:1] == ["scan"]:
            p = argparse.ArgumentParser(prog="project-backup scan")
            p.add_argument("roots", nargs="+", type=Path)
            p.add_argument("--json", action="store_true")
            p.add_argument("--measure", action="store_true", help="build each zip to report its real size")
            a = p.parse_args(argv[1:])
            rows = scan(a.roots, a.measure)
            if a.json:
                print(json.dumps([r.__dict__ for r in rows], indent=1), file=out)
            else:
                for r in rows:
                    print(f"{human(r.total_bytes):>9}  git {human(r.text_bytes):>9}  zip-in {human(r.binary_bytes):>9}"
                          f"  {r.project}  {r.title}", file=out)
            return 0
        if argv[:1] == ["restore"]:
            p = argparse.ArgumentParser(prog="project-backup restore")
            p.add_argument("zip", type=Path)
            p.add_argument("project", type=Path)
            a = p.parse_args(argv[1:])
            return restore(a.zip, a.project, out)

        p = argparse.ArgumentParser(prog="project-backup", description=__doc__.split("\n\n")[0] if __doc__ else None)
        p.add_argument("project", type=Path, help="the video's engine project folder (holds script.py)")
        p.add_argument("--channel", required=True, help="channel slug, for example example-explainers")
        p.add_argument("--youtube-id", required=True)
        p.add_argument("--title", required=True)
        p.add_argument("--date", help="publish date YYYY-MM-DD (default: today, US Central)")
        p.add_argument("--delete-dir", type=Path, help="delete this folder instead: the project's own work folder "
                       f"that contains it, at most {MAX_DELETE_LEVELS} levels up")
        p.add_argument("--allow-other-projects", action="store_true",
                       help="the delete folder may hold other projects (render lanes, drafts of this video)")
        p.add_argument("--dry-run", action="store_true", help="show what would be kept, zipped and deleted")
        a = p.parse_args(argv)
        video = Video.parse(a.channel, a.youtube_id, a.title, a.date)

        if not a.project.exists():
            if a.dry_run:
                raise UsageError(f"{a.project} does not exist")
            gh = GitHub(load_config(env, vault), transport)
            done = already_done(gh, video)
            if done:
                print(f"already backed up to {gh.config.repo}/{done}; the project folder is already gone", file=out)
                note_in_media_db(video.youtube_id, done, env, out)
                return 0
            raise UsageError(f"{a.project} does not exist and {video.youtube_id} has no backup in {gh.config.repo}")

        plan = plan_backup(a.project, a.delete_dir, a.allow_other_projects)
        if a.dry_run:
            print_plan(plan, video, build_archive(plan, f"{video.folder}.zip"), out)
            return 0
        gh = GitHub(load_config(env, vault), transport)
        outcome = back_up(plan, video, gh, out)
        note_in_media_db(video.youtube_id, outcome.folder, env, out)
        return 0
    except BackupError as e:
        tail = "" if isinstance(e, NotConfigured) else " Nothing was deleted."
        print(f"project-backup: {e}{tail}", file=err)
        return e.exit_code


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:], os.environ, sys.stdout, sys.stderr))
