#!/usr/bin/env python3
"""Tests for project-backup. A fake GitHub stands in for the REST API (git data and releases); everything else
(the project folder, the zip, ffmpeg, the deletion) is real."""

from __future__ import annotations

import base64
import hashlib
import io
import json
import math
import re
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import unittest
import wave
import zipfile
import zlib
from contextlib import closing
from pathlib import Path
from typing import Mapping, Optional

sys.path.insert(0, str(Path(__file__).resolve().parent))

import project_backup as pb  # noqa: E402

REPO = "example-explainers-backups/projects"
ENV = {"PROJECT_BACKUP_REPO": REPO, "PROJECT_BACKUP_TOKEN": "test-token"}
API = f"https://api.github.com/repos/{REPO}"
UPLOADS = f"https://uploads.github.com/repos/{REPO}"
TAKE = "0123456789abcdef"
STALE = "fedcba9876543210"
HAS_FFMPEG = shutil.which("ffmpeg") is not None and shutil.which("ffprobe") is not None


def no_vault(entry: str) -> Optional[pb.VaultEntry]:
    return None


class FakeGitHub:
    """Enough of GitHub's git data and releases API to hold a repo in memory."""

    def __init__(self, empty: bool = False) -> None:
        self.blobs: dict[str, bytes] = {}
        self.trees: dict[str, list[dict[str, str]]] = {}
        self.commits: dict[str, tuple[str, list[str]]] = {}
        self.head: Optional[str] = None
        self.releases: dict[int, dict[str, object]] = {}
        self.assets: dict[int, dict[str, object]] = {}
        self.data: dict[int, bytes] = {}
        self.calls: list[tuple[str, str]] = []
        self.fail: dict[tuple[str, str], int] = {}  # (method, url regex) -> status, once
        self.truncate_uploads = False
        self.drop_on_commit: Optional[str] = None  # a path the next tree silently leaves out
        self.race = False  # another push lands just before our branch update
        if not empty:
            self.commit_files({"README.md": b"# backups\n"}, "init")

    # repo state
    def write_tree(self, files: Mapping[str, str]) -> str:
        children: dict[str, dict[str, str]] = {}
        for path, sha in files.items():
            name, _, rest = path.partition("/")
            children.setdefault(name, {})
            if rest:
                children[name][rest] = sha
            else:
                children[name][""] = sha
        entries = []
        for name, sub in sorted(children.items()):
            if "" in sub:
                entries.append({"path": name, "type": "blob", "sha": sub[""], "mode": "100644"})
            else:
                entries.append({"path": name, "type": "tree", "sha": self.write_tree(sub), "mode": "040000"})
        sha = hashlib.sha1(json.dumps(entries).encode()).hexdigest()
        self.trees[sha] = entries
        return sha

    def flat(self, tree: str, prefix: str = "") -> dict[str, str]:
        out: dict[str, str] = {}
        for e in self.trees[tree]:
            if e["type"] == "blob":
                out[prefix + e["path"]] = e["sha"]
            else:
                out.update(self.flat(e["sha"], prefix + e["path"] + "/"))
        return out

    def commit_files(self, files: Mapping[str, bytes], message: str) -> str:
        current = self.flat(self.commits[self.head][0]) if self.head else {}
        for path, data in files.items():
            sha = pb.git_blob_sha(data)
            self.blobs[sha] = data
            current[path] = sha
        commit = self.new_commit(self.write_tree(current), [self.head] if self.head else [], message)
        self.head = commit
        return commit

    def new_commit(self, tree: str, parents: list[str], message: str) -> str:
        sha = hashlib.sha1(f"{tree}{parents}{message}{len(self.commits)}".encode()).hexdigest()
        self.commits[sha] = (tree, parents)
        return sha

    def files(self) -> dict[str, bytes]:
        assert self.head
        return {p: self.blobs[s] for p, s in self.flat(self.commits[self.head][0]).items()}

    # transport
    def __call__(self, method: str, url: str, headers: Mapping[str, str], body: Optional[bytes]) -> pb.HttpResponse:
        self.calls.append((method, url))
        assert headers["Authorization"] == "Bearer test-token"
        for (m, pattern), status in list(self.fail.items()):
            if m == method and re.search(pattern, url):
                del self.fail[(m, pattern)]
                return pb.HttpResponse(status, b'{"message": "injected failure"}')
        payload = json.loads(body) if body and headers.get("Content-Type") == "application/json" else None
        if url.startswith(UPLOADS):
            return self.upload(url, body or b"")
        path = url[len(API):]
        return self.route(method, path, payload)

    def ok(self, status: int, data: object) -> pb.HttpResponse:
        return pb.HttpResponse(status, json.dumps(data).encode())

    def route(self, method: str, path: str, p: object) -> pb.HttpResponse:
        assert p is None or isinstance(p, dict)
        if method == "GET" and path == "/git/ref/heads/main":
            if self.head is None:
                return self.ok(409, {"message": "Git Repository is empty."})
            return self.ok(200, {"object": {"sha": self.head}})
        if method == "PUT" and path == "/contents/README.md":
            assert p and isinstance(p["content"], str)
            self.commit_files({"README.md": base64.b64decode(p["content"])}, "init")
            return self.ok(201, {})
        m = re.fullmatch(r"/git/commits/(\w+)", path)
        if method == "GET" and m:
            return self.ok(200, {"tree": {"sha": self.commits[m.group(1)][0]}})
        m = re.fullmatch(r"/git/trees/(\w+)(\?recursive=1)?", path)
        if method == "GET" and m:
            if m.group(2):
                entries = [{"path": k, "type": "blob", "sha": v, "size": len(self.blobs[v])}
                           for k, v in self.flat(m.group(1)).items()]
            else:
                entries = [dict(e, size=len(self.blobs[e["sha"]])) if e["type"] == "blob" else dict(e)
                           for e in self.trees[m.group(1)]]
            return self.ok(200, {"tree": entries, "truncated": False})
        if method == "POST" and path == "/git/blobs":
            assert p and isinstance(p["content"], str)
            data = base64.b64decode(p["content"])
            sha = pb.git_blob_sha(data)
            self.blobs[sha] = data
            return self.ok(201, {"sha": sha})
        if method == "POST" and path == "/git/trees":
            assert p and isinstance(p["base_tree"], str) and isinstance(p["tree"], list)
            current = self.flat(p["base_tree"])
            for e in p["tree"]:
                if e["sha"] is None:
                    current.pop(e["path"], None)
                elif e["path"] != self.drop_on_commit:
                    current[e["path"]] = e["sha"]
            return self.ok(201, {"sha": self.write_tree(current)})
        if method == "POST" and path == "/git/commits":
            assert p and isinstance(p["tree"], str) and isinstance(p["parents"], list)
            return self.ok(201, {"sha": self.new_commit(p["tree"], p["parents"], str(p["message"]))})
        if method == "PATCH" and path == "/git/refs/heads/main":
            assert p and isinstance(p["sha"], str)
            if self.race:
                self.race = False
                self.commit_files({"example-explainers/other-video/backup.json": b"{}\n"}, "another push")
            if self.commits[p["sha"]][1] != [self.head]:
                return self.ok(422, {"message": "Update is not a fast forward"})
            self.head = p["sha"]
            return self.ok(200, {"object": {"sha": self.head}})
        m = re.fullmatch(r"/releases/tags/(.+)", path)
        if method == "GET" and m:
            for r in self.releases.values():
                if r["tag_name"] == m.group(1):
                    return self.ok(200, self.release_json(r))
            return self.ok(404, {"message": "Not Found"})
        if method == "POST" and path == "/releases":
            assert p
            rid = len(self.releases) + 1
            self.releases[rid] = {"id": rid, "tag_name": p["tag_name"], "target": p["target_commitish"],
                                  "upload_url": f"{UPLOADS}/releases/{rid}/assets{{?name,label}}"}
            return self.ok(201, self.release_json(self.releases[rid]))
        m = re.fullmatch(r"/releases/(\d+)/assets\?per_page=100", path)
        if method == "GET" and m:
            return self.ok(200, [a for a in self.assets.values() if a["release"] == int(m.group(1))])
        m = re.fullmatch(r"/releases/assets/(\d+)", path)
        if method == "DELETE" and m:
            del self.assets[int(m.group(1))]
            return pb.HttpResponse(204, b"")
        raise AssertionError(f"unexpected {method} {path}")

    def release_json(self, r: dict[str, object]) -> dict[str, object]:
        return dict(r, assets=[a for a in self.assets.values() if a["release"] == r["id"]])

    def upload(self, url: str, body: bytes) -> pb.HttpResponse:
        m = re.fullmatch(rf"{re.escape(UPLOADS)}/releases/(\d+)/assets\?name=(.+)", url)
        assert m, url
        if self.truncate_uploads:
            body = body[: len(body) // 2]
        aid = len(self.assets) + 100
        self.assets[aid] = {"id": aid, "release": int(m.group(1)), "name": m.group(2), "size": len(body),
                            "state": "uploaded", "digest": "sha256:" + hashlib.sha256(body).hexdigest()}
        self.data[aid] = body
        return self.ok(201, self.assets[aid])

    def count(self, method: str, pattern: str) -> int:
        return sum(1 for m, u in self.calls if m == method and re.search(pattern, u))


def write_wav(path: Path, seconds: float = 0.5, freq: int = 3) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    n = int(24000 * seconds)
    frames = b"".join(int(8000 * math.sin(i * freq * 0.01)).to_bytes(2, "little", signed=True) for i in range(n))
    with wave.open(str(path), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(24000)
        w.writeframes(frames)


def make_project(root: Path, name: str = "tacoma", takes_json: bool = True) -> Path:
    """A project folder the way engineers leave it: sources, a build, renders and scratch."""
    p = root / name
    (p / "scenes").mkdir(parents=True)
    (p / "script.py").write_text("NAME = 'tacoma'\nTITLE = 'Why the Tacoma Narrows Bridge fell'\n"
                                 "MUSIC = {'style': 'mallet', 'bpm': 112}\nSCENES = []\n")
    (p / "scenes.js").write_text("scene('s1', root => { const img = loadImage('ref/deck.png'); return t => {}; });\n")
    (p / "scenes" / "10-deck.js").write_text("// deck\n")
    (p / "scenes.js.r0").write_text("// an older version\n")
    (p / "storyboard.md").write_text("# beats\n")
    (p / "recipe").mkdir()
    for doc in pb.RECIPE_DOCS:
        (p / "recipe" / doc).write_text(f"# {doc}\n")
    (p / "art").mkdir()
    (p / "art" / "sky.png").write_bytes(b"\x89PNG" + bytes(5000))
    (p / "art" / "sky.png.json").write_text('{"prompt": "a stormy sky over a bridge"}\n')
    (p / "ref").mkdir()
    (p / "ref" / "deck.png").write_bytes(b"\x89PNG" + bytes(3000))
    (p / "ref" / "unused.png").write_bytes(b"\x89PNG" + bytes(3000))
    build = p / "build"
    (build / "voice").mkdir(parents=True)
    (build / "timeline.json").write_text('{"duration": 44.0}\n')
    (build / "short-facts.txt").write_text("length_s: 44.00\nnarrated_by: kokoro af_heart\nvoice: af_heart\n"
                                           "engine_commit: 2e24a25\nbeat_pause: 0.5\n")
    for tag in (TAKE, STALE):
        write_wav(build / "voice" / f"{tag}.wav", freq=3 if tag == TAKE else 5)
        (build / "voice" / f"{tag}.json").write_text(json.dumps({"text": tag}))
    write_wav(build / "voice" / "aaaaaaaaaaaaaaaa.gemini.wav")
    if takes_json:
        (build / "takes.json").write_text(json.dumps({"takes": [TAKE]}))
    (build / "narration.wav").write_bytes(bytes(20000))
    (build / "vertical" / "frames").mkdir(parents=True)
    for i in range(5):
        (build / "vertical" / "frames" / f"{i:05d}.png").write_bytes(bytes(1000))
    (p / "out").mkdir()
    (p / "out" / "tacoma-vertical.mp4").write_bytes(bytes(50000))
    (p / "out" / "tacoma-vertical.srt").write_text("1\n00:00:00,000 --> 00:00:01,000\nHi\n")
    (p / "render.log").write_text("log\n")
    return p


ARGS = ["--channel", "example-explainers", "--youtube-id", "eKwSYBjCJ_k", "--title", "Why the Tacoma Narrows Bridge fell",
        "--date", "2026-10-12"]
FOLDER = "example-explainers/2026-10-12-why-the-tacoma-narrows-bridge-fell-eKwSYBjCJ_k"
TAG = "example-explainers-2026-10-12-why-the-tacoma-narrows-bridge-fell-eKwSYBjCJ_k"


class Base(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.gh = FakeGitHub()

    def tearDown(self) -> None:
        self.tmp.cleanup()

    def run_cli(self, *argv: str, env: Mapping[str, str] = ENV, vault: pb.VaultReader = no_vault
                ) -> tuple[int, str, str]:
        out, err = io.StringIO(), io.StringIO()
        code = pb.main(list(argv), env, out, err, transport=self.gh, vault=vault)
        return code, out.getvalue(), err.getvalue()


class PlanTest(Base):
    def test_keeps_the_recipe_zips_sources_and_leaves_out_renders(self) -> None:
        plan = pb.plan_backup(make_project(self.root))
        text = {f.rel for f in plan.text}
        binary = {f.rel for f in plan.binary}
        left = {f.rel for f in plan.left_out}
        self.assertEqual(text, {"script.py", "scenes.js", "scenes/10-deck.js", "storyboard.md",
                                "build/timeline.json", "build/short-facts.txt", "build/takes.json",
                                "art/sky.png.json", "out/tacoma-vertical.srt",
                                *(f"recipe/{d}" for d in pb.RECIPE_DOCS)})
        # the take the build used, the generated image, and the image the scene code loads
        self.assertEqual(binary, {f"build/voice/{TAKE}.wav", f"build/voice/{TAKE}.json", "art/sky.png",
                                  "ref/deck.png"})
        self.assertIn(f"build/voice/{STALE}.wav", left)
        self.assertIn("out/tacoma-vertical.mp4", left)
        self.assertIn("build/vertical/frames/00000.png", left)
        self.assertIn("ref/unused.png", left)
        self.assertEqual(plan.notes, ())

    def test_without_a_takes_list_keeps_every_finished_take_but_not_raw_downloads(self) -> None:
        plan = pb.plan_backup(make_project(self.root, takes_json=False))
        binary = {f.rel for f in plan.binary}
        self.assertIn(f"build/voice/{STALE}.wav", binary)
        self.assertIn(f"build/voice/{TAKE}.wav", binary)
        self.assertNotIn("build/voice/aaaaaaaaaaaaaaaa.gemini.wav", binary)
        self.assertTrue(any("takes.json" in n for n in plan.notes))

    def test_missing_recipe_documents_are_noted(self) -> None:
        p = make_project(self.root)
        shutil.rmtree(p / "recipe")
        plan = pb.plan_backup(p)
        self.assertTrue(any("build-brief.md" in n for n in plan.notes))

    def test_a_delete_folder_must_hold_the_project_and_no_other_video(self) -> None:
        work = self.root / "myst188"
        p = make_project(work / "ve", "kelly")
        with self.assertRaises(pb.UnsafeDelete):
            pb.plan_backup(p, self.root / "elsewhere")
        with self.assertRaises(pb.UnsafeDelete):
            pb.plan_backup(p, self.root)  # three levels up
        make_project(p / "deliver", "src")  # a copy inside the project itself is this video's
        self.assertEqual(pb.plan_backup(p).other_projects, ())
        make_project(work / "lanes", "L0")
        with self.assertRaises(pb.OtherProjectsInside):
            pb.plan_backup(p, work)
        plan = pb.plan_backup(p, work, allow_other_projects=True)
        self.assertEqual(plan.delete_dir, work.resolve())
        self.assertIn("lanes/L0/script.py", {f.rel for f in plan.left_out})


class DryRunTest(Base):
    def test_shows_what_is_kept_zipped_and_deleted_and_changes_nothing(self) -> None:
        p = make_project(self.root)
        before = sorted(x.relative_to(p) for x in p.rglob("*"))
        code, out, _ = self.run_cli(str(p), *ARGS, "--dry-run", env={})
        self.assertEqual(code, 0)
        self.assertIn("Kept in git under example-explainers/2026-10-12-why-the-tacoma-narrows-bridge-fell-eKwSYBjCJ_k/",
                      out)
        self.assertIn("recipe/build-brief.md", out)
        self.assertIn("Zipped for the release (4 files", out)
        self.assertIn("out/  1 files, 50.0 KB", out)
        self.assertEqual(sorted(x.relative_to(p) for x in p.rglob("*")), before)
        self.assertEqual(self.gh.calls, [])


class BackupTest(Base):
    def test_backs_up_verifies_and_deletes(self) -> None:
        p = make_project(self.root)
        code, out, err = self.run_cli(str(p), *ARGS)
        self.assertEqual(code, 0, err)
        self.assertFalse(p.exists())
        files = self.gh.files()
        self.assertEqual(files[f"{FOLDER}/scenes.js"][:5], b"scene")
        self.assertNotIn(f"{FOLDER}/out/tacoma-vertical.mp4", files)
        manifest = json.loads(files[f"{FOLDER}/backup.json"])
        self.assertEqual(manifest["engine_commit"], "2e24a25")
        self.assertEqual(manifest["music"], {"style": "mallet", "seed": zlib.crc32(b"tacoma") % 10_000,
                                             "seed_from": "project folder name"})
        (asset,) = self.gh.assets.values()
        self.assertEqual(asset["name"], f"{FOLDER.split('/')[1]}.zip")
        uploaded = self.gh.data[int(str(asset["id"]))]
        self.assertEqual(manifest["binaries"]["sha256"], hashlib.sha256(uploaded).hexdigest())
        self.assertEqual(self.gh.releases[1]["tag_name"], TAG)
        names = set(zipfile.ZipFile(io.BytesIO(uploaded)).namelist())
        self.assertIn("art/sky.png", names)
        self.assertIn(f"build/voice/{TAKE}.json", names)
        self.assertNotIn(f"build/voice/{STALE}.json", names)
        self.assertIn("deleted", out)

    def test_records_a_written_score_and_keeps_its_facts(self) -> None:
        p = make_project(self.root)
        (p / "script.py").write_text("NAME = 'tacoma'\nSCORE = {'channel': 'example-explainers', 'mood': 'playful', "
                                     "'key': 'G major', 'bpm': 104, 'seed': 9}\nSCENES = []\n")
        (p / "build" / "music.json").write_text('{"kind": "score"}\n')
        self.assertIn("build/music.json", {f.rel for f in pb.plan_backup(p).text})
        self.assertEqual(pb.music_settings(p), {"style": "score", "mood": "playful", "key": "G major", "bpm": 104,
                                                "seed": 9, "seed_from": "script.py SCORE"})

    def test_the_backup_folder_is_recorded_in_the_media_db(self) -> None:
        db = self.root / "media-db" / "media.db"
        db.parent.mkdir()
        sqlite3.connect(db).close()  # the database exists, so the backup records its folder
        p = make_project(self.root)
        code, out, err = self.run_cli(str(p), *ARGS, env={**ENV, "MEDIA_DB": str(db)})
        self.assertEqual(code, 0, err)
        self.assertIn("media-db: recorded", out)
        with closing(sqlite3.connect(db)) as conn:
            self.assertEqual(conn.execute("SELECT backup_path FROM videos WHERE youtube_id = 'eKwSYBjCJ_k'")
                             .fetchone()[0], FOLDER)

    def test_no_media_db_means_no_record(self) -> None:
        code, out, err = self.run_cli(str(make_project(self.root)), *ARGS,
                                      env={**ENV, "MEDIA_DB": str(self.root / "none" / "media.db")})
        self.assertEqual(code, 0, err)
        self.assertNotIn("media-db", out)

    def test_an_empty_repo_gets_a_first_commit(self) -> None:
        self.gh = FakeGitHub(empty=True)
        p = make_project(self.root)
        code, _, err = self.run_cli(str(p), *ARGS)
        self.assertEqual(code, 0, err)
        self.assertIn("README.md", self.gh.files())
        self.assertIn(f"{FOLDER}/script.py", self.gh.files())

    def test_another_push_landing_first_is_kept_and_ours_retried(self) -> None:
        self.gh.race = True
        p = make_project(self.root)
        code, _, err = self.run_cli(str(p), *ARGS)
        self.assertEqual(code, 0, err)
        files = self.gh.files()
        self.assertIn("example-explainers/other-video/backup.json", files)
        self.assertIn(f"{FOLDER}/script.py", files)

    def test_without_configuration_reports_and_keeps_the_folder(self) -> None:
        p = make_project(self.root)
        for env in ({}, {"PROJECT_BACKUP_REPO": REPO}, {"PROJECT_BACKUP_TOKEN": "test-token"}):
            code, _, err = self.run_cli(str(p), *ARGS, env=env)
            self.assertEqual(code, 3)
            self.assertIn("backup not configured", err)
        self.assertTrue((p / "out" / "tacoma-vertical.mp4").exists())
        self.assertEqual(self.gh.calls, [])

    def test_reads_the_repo_and_token_from_the_vault(self) -> None:
        p = make_project(self.root)
        seen: list[str] = []

        def vault(entry: str) -> Optional[pb.VaultEntry]:
            seen.append(entry)
            return pb.VaultEntry(f"https://github.com/{REPO}", "test-token")

        code, _, err = self.run_cli(str(p), *ARGS, env={}, vault=vault)
        self.assertEqual(code, 0, err)
        self.assertEqual(seen, ["GitHub project backup"])
        self.assertFalse(p.exists())

    def test_a_push_failure_keeps_the_folder_and_creates_no_release(self) -> None:
        self.gh.fail[("PATCH", r"/git/refs/heads/main")] = 500
        p = make_project(self.root)
        code, _, err = self.run_cli(str(p), *ARGS)
        self.assertEqual(code, 1)
        self.assertIn("push", err)
        self.assertIn("Nothing was deleted", err)
        self.assertTrue((p / "out" / "tacoma-vertical.mp4").exists())
        self.assertEqual(self.gh.releases, {})

    def test_a_rejected_token_is_a_push_failure(self) -> None:
        self.gh.fail[("POST", r"/git/blobs")] = 403
        p = make_project(self.root)
        code, _, err = self.run_cli(str(p), *ARGS)
        self.assertEqual(code, 1)
        self.assertIn("Contents read and write", err)
        self.assertTrue(p.exists())

    def test_an_upload_failure_keeps_the_folder_and_a_rerun_finishes_without_pushing_again(self) -> None:
        self.gh.fail[("POST", r"uploads\.github\.com")] = 502
        p = make_project(self.root)
        code, _, err = self.run_cli(str(p), *ARGS)
        self.assertEqual(code, 1)
        self.assertIn("release", err)
        self.assertTrue(p.exists())
        commits = self.gh.count("POST", r"/git/commits$")
        # the next day, same video
        code, out, err = self.run_cli(str(p), *ARGS[:-1], "2026-10-13")
        self.assertEqual(code, 0, err)
        self.assertIn("already in the repo", out)
        self.assertEqual(self.gh.count("POST", r"/git/commits$"), commits)
        self.assertEqual(len(self.gh.releases), 1)
        self.assertEqual(len(self.gh.assets), 1)
        self.assertFalse(p.exists())

    def test_an_asset_that_does_not_match_after_upload_keeps_the_folder(self) -> None:
        self.gh.truncate_uploads = True
        p = make_project(self.root)
        code, _, err = self.run_cli(str(p), *ARGS)
        self.assertEqual(code, 1)
        self.assertIn("expected uploaded", err)
        self.assertTrue(p.exists())

    def test_a_file_missing_from_the_pushed_folder_keeps_the_folder(self) -> None:
        self.gh.drop_on_commit = f"{FOLDER}/scenes.js"
        p = make_project(self.root)
        code, _, err = self.run_cli(str(p), *ARGS)
        self.assertEqual(code, 1)
        self.assertIn("scenes.js missing", err)
        self.assertTrue(p.exists())

    def test_a_video_already_backed_up_with_its_folder_gone_is_done(self) -> None:
        p = make_project(self.root)
        self.assertEqual(self.run_cli(str(p), *ARGS)[0], 0)
        code, out, _ = self.run_cli(str(p), *ARGS)
        self.assertEqual(code, 0)
        self.assertIn("already backed up", out)
        code, _, err = self.run_cli(str(self.root / "never-built"), *ARGS[:3], "dQw4w9WgXcQ", *ARGS[4:])
        self.assertEqual(code, 2)
        self.assertIn("has no backup", err)

    def test_a_rerun_with_an_intact_backup_sends_nothing_again(self) -> None:
        p = make_project(self.root)
        first = self.root / "copy" / "tacoma"
        shutil.copytree(p, first)
        self.assertEqual(self.run_cli(str(p), *ARGS)[0], 0)
        blobs, uploads = self.gh.count("POST", r"/git/blobs"), self.gh.count("POST", r"uploads\.github\.com")
        code, out, err = self.run_cli(str(first), *ARGS)
        self.assertEqual(code, 0, err)
        self.assertEqual((self.gh.count("POST", r"/git/blobs"), self.gh.count("POST", r"uploads\.github\.com")),
                         (blobs, uploads))
        self.assertIn("already uploaded", out)


@unittest.skipUnless(HAS_FFMPEG, "needs ffmpeg and ffprobe")
class AudioTest(Base):
    def test_narration_is_stored_as_flac_and_restores_to_the_same_samples(self) -> None:
        p = make_project(self.root)
        plan = pb.plan_backup(p)
        archive = pb.build_archive(plan, "a.zip")
        assert archive
        entry = next(e for e in archive.entries if e.source == f"build/voice/{TAKE}.wav")
        self.assertEqual(entry.stored, "flac")
        self.assertEqual(pb.build_archive(plan, "a.zip"), archive)  # same files, same bytes
        zpath = self.root / "a.zip"
        zpath.write_bytes(archive.data)
        dest = self.root / "restored" / "tacoma"
        pb.restore(zpath, dest, io.StringIO())

        def pcm(path: Path) -> bytes:
            return subprocess.run(["ffmpeg", "-v", "error", "-i", str(path), "-f", "s16le", "-"],
                                  capture_output=True, check=True).stdout
        self.assertEqual(pcm(dest / "build" / "voice" / f"{TAKE}.wav"), pcm(p / "build" / "voice" / f"{TAKE}.wav"))
        self.assertEqual((dest / "art" / "sky.png").read_bytes(), (p / "art" / "sky.png").read_bytes())


class ScanTest(Base):
    def test_lists_projects_but_not_engine_examples(self) -> None:
        make_project(self.root / "work", "tacoma")
        engine = self.root / "work" / "ve"
        (engine / "engine").mkdir(parents=True)
        (engine / "engine" / "voice.py").write_text("")
        make_project(engine / "examples", "hello")
        rows = pb.scan([self.root], measure=False)
        self.assertEqual([Path(r.project).name for r in rows], ["tacoma"])
        self.assertEqual(rows[0].title, "Why the Tacoma Narrows Bridge fell")
        self.assertGreater(rows[0].total_bytes, rows[0].text_bytes + rows[0].binary_bytes)


if __name__ == "__main__":
    unittest.main()
