"""Tests for pixel-art on fixture drawings made here: a known cell grid drawn the way an image model draws it, with
cells a pixel or so off in size, anti-aliased edges and colour noise. imagegen (Codex) is replaced by a fake command.

    tools-test pixel-art          (or: python3 -m unittest discover -p 'test_*.py' in pixel-art/, with numpy and Pillow)
"""

from __future__ import annotations

import base64
import contextlib
import io
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from typing import Optional
from unittest import mock

import numpy as np
from PIL import Image

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import pipeline as P  # noqa: E402
import pixel_art  # noqa: E402

PALETTE = [(24, 18, 34), (226, 160, 64), (150, 80, 36), (90, 160, 220), (250, 236, 200), (70, 120, 50)]
MAGENTA = (255, 0, 255)


def draw_like_codex(cells: np.ndarray, colors: list[tuple[int, int, int]], cell_px: float, seed: int = 1,
                    noise: float = 5.0, jitter: float = 0.7) -> np.ndarray:
    """An RGB drawing of `cells` (palette indices, -1 for MAGENTA): cell edges move by up to `jitter` px (the real
    Codex drawings measured a spread of about 0.5 to 1 px), each edge pixel is blended half and half with its
    neighbour, and every pixel gets a little noise."""
    return draw_with_truth(cells, colors, cell_px, seed, noise, jitter)[0]


def draw_with_truth(cells: np.ndarray, colors: list[tuple[int, int, int]], cell_px: float, seed: int = 1,
                    noise: float = 5.0, jitter: float = 0.7) -> tuple[np.ndarray, np.ndarray]:
    """draw_like_codex and the true cell index under every pixel."""
    rng = np.random.default_rng(seed)
    rows, cols = cells.shape
    def cuts(n: int) -> np.ndarray:
        c = np.arange(n + 1) * cell_px + np.concatenate([[0], rng.uniform(-jitter, jitter, n - 1), [0]])
        return np.round(c).astype(int)
    xs, ys = cuts(cols), cuts(rows)
    col_of = np.searchsorted(xs, np.arange(xs[-1]), side="right") - 1
    row_of = np.searchsorted(ys, np.arange(ys[-1]), side="right") - 1
    pal = np.array(colors + [MAGENTA], dtype=np.float64)
    idx = cells[row_of][:, col_of]
    img = pal[np.where(idx < 0, len(colors), idx)]
    for x in xs[1:-1]:
        img[:, x] = (img[:, x] + img[:, x - 1]) / 2
    for y in ys[1:-1]:
        img[y, :] = (img[y, :] + img[y - 1, :]) / 2
    img += rng.normal(0, noise, img.shape)
    out: np.ndarray = np.clip(np.round(img), 0, 255).astype(np.uint8)
    return out, idx


def blocky_scene(cols: int, rows: int, seed: int = 3) -> np.ndarray:
    """Cell indices in patches of 2 to 6 cells, so most cells sit inside a patch as in real pixel art."""
    rng = np.random.default_rng(seed)
    out = np.zeros((rows, cols), dtype=np.int64)
    y = 0
    while y < rows:
        h = int(rng.integers(2, 7))
        x = 0
        while x < cols:
            w = int(rng.integers(2, 7))
            out[y:y + h, x:x + w] = rng.integers(0, len(PALETTE))
            x += w
        y += h
    return out


def write(path: Path, rgb: np.ndarray) -> Path:
    Image.fromarray(rgb, "RGB").save(path)
    return path


def run_cli(*argv: str) -> tuple[int, str, str]:
    out, err = io.StringIO(), io.StringIO()
    with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
        code = pixel_art.main(list(argv))
    return code, out.getvalue(), err.getvalue()


def cells_of(png: Path, cell: int) -> np.ndarray:
    """Checks a PNG is made of solid cell x cell blocks and returns one colour per block."""
    a = np.asarray(Image.open(png).convert("RGBA"))
    h, w = a.shape[0] // cell * cell, a.shape[1] // cell * cell
    blocks = a[:h, :w].reshape(h // cell, cell, w // cell, cell, 4)
    first = blocks[:, :1, :, :1]
    if not (blocks == first).all():
        raise AssertionError(f"{png.name} is not made of solid {cell} px blocks")
    out: np.ndarray = first[:, 0, :, 0]
    return out


class TraceStepsTest(unittest.TestCase):
    def test_grid_is_found_on_a_jittered_anti_aliased_drawing(self) -> None:
        for seed, cell_px in ((1, 5.6), (2, 4.35), (3, 9.0)):
            truth = blocky_scene(40, 70, seed=seed)
            img, under = draw_with_truth(truth, PALETTE, cell_px, seed=seed)
            grid = P.detect_grid(img)
            self.assertAlmostEqual(grid.cell, cell_px, delta=cell_px * 0.08)
            self.assertAlmostEqual(grid.cols, 40, delta=1)
            self.assertAlmostEqual(grid.rows, 70, delta=2)
            cells = P.sample_cells(img, grid)
            self.assertLess(cells.mixed_share, P.MIXED_WARN)
            # every pixel of the trace, drawn back at the found cut positions, shows the colour drawn there
            idx = P.snap(cells, P.Palette(tuple(PALETTE)))
            xs = np.searchsorted(np.array(grid.xs), np.arange(img.shape[1]) + 0.5) - 1
            ys = np.searchsorted(np.array(grid.ys), np.arange(img.shape[0]) + 0.5) - 1
            traced = idx[np.clip(ys, 0, grid.rows - 1)][:, np.clip(xs, 0, grid.cols - 1)]
            self.assertGreater((traced == under).mean(), 0.96, f"seed {seed}")

    def test_a_wrong_cell_size_shows_as_mixed_cells(self) -> None:
        cells_apart = np.random.default_rng(2).integers(0, len(PALETTE), (70, 40))  # every cell its own colour
        img = draw_like_codex(cells_apart, PALETTE, 5.6)
        self.assertLess(P.sample_cells(img, P.detect_grid(img)).mixed_share, P.MIXED_WARN)
        cells = P.sample_cells(img, P.detect_grid(img, cell=8.4))
        self.assertGreater(cells.mixed_share, P.MIXED_WARN)
        self.assertIn("grid may be off", cells.report[0])

    def test_sprite_background_specks_and_pinholes(self) -> None:
        sprite = np.full((24, 24), -1, dtype=np.int64)
        sprite[4:20, 6:18] = 0  # ink ring
        sprite[5:19, 7:17] = 1  # body
        sprite[10, 10] = -1  # a pinhole inside the body
        sprite[2, 21] = 3  # a one-cell speck apart from the figure
        img = draw_like_codex(sprite, PALETTE, 9.0, noise=3)
        keyed, bg = P.background_mask(img)
        self.assertEqual(bg, (248, 8, 248))
        cells = P.sample_cells(img, P.detect_grid(img), keyed=keyed)
        report = P.clean_sprite(cells)
        self.assertIn("1 island cells dropped, 1 pinholes filled", report[0])
        self.assertFalse(cells.solid[2, 21])
        self.assertTrue(cells.solid[10, 10])
        self.assertFalse(cells.solid[0, 0])

    def test_palette_holds_real_drawn_colours_and_snap_uses_only_the_palette(self) -> None:
        img = draw_like_codex(blocky_scene(30, 30), PALETTE, 6.0)
        cells = P.sample_cells(img, P.detect_grid(img))
        pal = P.build_palette(cells, 6)
        self.assertEqual(len(pal.colors), 6)
        drawn = {tuple(c) for c in cells.rgb[cells.solid].tolist()}
        self.assertTrue(set(pal.colors) <= drawn)
        for want in PALETTE:  # each true colour is represented by a palette colour close to it
            self.assertLess(min(np.abs(np.array(c) - want).sum() for c in pal.colors), 24)
        idx = P.snap(cells, pal)
        self.assertEqual(set(np.unique(idx).tolist()) - {P.TRANSPARENT}, set(range(len(pal.colors))))

    def test_shrinking_keeps_a_one_cell_outline_whole_and_one_cell_wide(self) -> None:
        pal = P.Palette((PALETTE[4], PALETTE[0]))
        for size in (40, 37, 30):  # shrink 100 cells by 2.5, 2.7 and 3.3
            diagonal = np.zeros((100, 100), dtype=np.int32)
            for y in range(100):
                diagonal[y, 10 + y * 3 // 4] = 1
            ink = P.regrid(diagonal, size, size, pal) == 1
            _, parts = P._components(ink)
            self.assertEqual(len(parts), 1, f"the diagonal broke into {len(parts)} pieces at {size}")
            vertical = np.zeros((100, 100), dtype=np.int32)
            vertical[:, 61] = 1
            ink = P.regrid(vertical, size, size, pal) == 1
            self.assertEqual(ink.sum(axis=1).tolist(), [1] * size, f"the vertical line at {size}")

    def test_dark_texture_specks_do_not_pepper_a_shrunk_field(self) -> None:
        pal = P.Palette((PALETTE[1], PALETTE[0]))
        rng = np.random.default_rng(5)
        field = (rng.random((100, 100)) < 0.06).astype(np.int32)  # lone dark specks, as in grass texture
        lone = field.copy()
        lone[:, 1:] &= 1 - field[:, :-1]
        lone[1:, :] &= 1 - field[:-1, :]
        self.assertLess((P.regrid(lone, 40, 40, pal) == 1).mean(), 0.1)

    def test_halving_a_tie_goes_to_the_darker_colour_and_to_opaque(self) -> None:
        pal = P.Palette((PALETTE[4], PALETTE[2]))
        idx = np.array([[0, 1], [1, 0]], dtype=np.int32)
        self.assertEqual(P.regrid(idx, 1, 1, pal).tolist(), [[1]])
        idx = np.array([[0, P.TRANSPARENT], [P.TRANSPARENT, 0]], dtype=np.int32)
        self.assertEqual(P.regrid(idx, 1, 1, pal).tolist(), [[0]])

    def test_despeckle_joins_a_slight_shade_and_keeps_a_glint(self) -> None:
        pal = P.Palette(((200, 120, 60), (206, 126, 66), (255, 255, 255)))
        idx = np.zeros((7, 7), dtype=np.int32)
        idx[2, 2] = 1  # a near-identical shade: noise
        idx[4, 4] = 2  # a white glint: detail
        self.assertEqual(P.despeckle(idx, pal), 1)
        self.assertEqual((idx[2, 2], idx[4, 4]), (0, 2))

    def test_outline_sets_dark_edge_cells_to_the_darkest_colour(self) -> None:
        pal = P.Palette(((10, 8, 20), (40, 30, 45), (220, 160, 80)))
        idx = np.full((5, 5), P.TRANSPARENT, dtype=np.int32)
        idx[1:4, 1:4] = 2
        idx[1, 1:4] = 1  # a dark grey top edge
        idx[2, 2] = 1  # a dark cell inside stays
        self.assertEqual(P.outline(idx, pal), 3)
        self.assertEqual(idx[1, 1:4].tolist(), [0, 0, 0])
        self.assertEqual(idx[2, 2], 1)


class CommandTest(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.tmp, True)
        # a drawing about the size Codex makes for 9:16, a little finer than hd as Codex draws when asked for it
        self.truth = blocky_scene(230, 409)
        self.scene = write(self.tmp / "scene-codex.png", draw_like_codex(self.truth, PALETTE, 4.09))

    def test_detail_levels_set_the_cell_size_and_hd_is_the_default(self) -> None:
        for level, cell, grid in (("hd", 5, (216, 384)), ("medium", 8, (135, 240)), ("low", 12, (90, 160))):
            out = self.tmp / f"{level}.png"
            argv = ["trace", str(self.scene), "--out", str(out)] + ([] if level == "hd" else ["--detail", level])
            code, stdout, err = run_cli(*argv)
            self.assertEqual(code, 0, err)
            self.assertEqual(Image.open(out).size, (1080, 1920))
            self.assertEqual(cells_of(out, cell).shape[:2], (grid[1], grid[0]))
            self.assertEqual(Image.open(self.tmp / f"{level}-1x.png").size, grid)
            record = json.loads((self.tmp / f"{level}.json").read_text())
            self.assertEqual((record["detail"], record["cell"]), (level, cell))
            self.assertAlmostEqual(record["native_grid"][0], 230, delta=3)
            self.assertAlmostEqual(record["native_grid"][1], 409, delta=4)
            self.assertEqual(record["warnings"], [])
            self.assertIn(f"{grid[0]}x{grid[1]} cells of {cell} px", stdout)

    def test_a_drawing_on_the_hd_grid_comes_out_cell_for_cell(self) -> None:
        truth = blocky_scene(216, 384, seed=7)
        src = write(self.tmp / "hd-codex.png", draw_like_codex(truth, PALETTE, 940 / 216, seed=7))
        code, _, err = run_cli("trace", str(src), "--out", str(self.tmp / "hd.png"), "--palette",
                               str(self._palette_file()))
        self.assertEqual(code, 0, err)
        one = np.asarray(Image.open(self.tmp / "hd-1x.png").convert("RGB")).astype(int)
        self.assertEqual(one.shape[:2], (384, 216))
        self.assertGreater((np.abs(one - np.array(PALETTE)[truth]).sum(axis=2) == 0).mean(), 0.97)

    def _palette_file(self) -> Path:
        f = self.tmp / "palette.json"
        f.write_text(json.dumps(["#%02x%02x%02x" % c for c in PALETTE]))
        return f

    def test_a_shared_palette_is_the_only_colours_used(self) -> None:
        first = self.tmp / "a.png"
        self.assertEqual(run_cli("trace", str(self.scene), "--out", str(first), "--colors", "5")[0], 0)
        pal = set(json.loads((self.tmp / "a.json").read_text())["palette"])
        self.assertEqual(len(pal), 5)
        other = write(self.tmp / "other.png", draw_like_codex(blocky_scene(200, 356, seed=9), PALETTE, 4.7, seed=4))
        self.assertEqual(run_cli("trace", str(other), "--out", str(self.tmp / "b.png"), "--palette",
                                 str(self.tmp / "a.json"))[0], 0)
        used = np.unique(np.asarray(Image.open(self.tmp / "b-1x.png").convert("RGB")).reshape(-1, 3), axis=0)
        self.assertTrue({"#%02x%02x%02x" % tuple(c) for c in used.tolist()} <= pal)

    def test_cells_overrides_the_grid_and_the_frame_stays_whole(self) -> None:
        out = self.tmp / "c.png"
        self.assertEqual(run_cli("trace", str(self.scene), "--out", str(out), "--cells", "100")[0], 0)
        self.assertEqual(Image.open(out).size, (1080, 1920))
        self.assertEqual(Image.open(self.tmp / "c-1x.png").size[0], 100)

    def test_a_coarser_drawing_keeps_its_own_grid_and_repeats_no_cell(self) -> None:
        truth = blocky_scene(160, 284, seed=4)
        coarse = write(self.tmp / "coarse.png", draw_like_codex(truth, PALETTE, 940 / 160, seed=4))
        code, _, err = run_cli("trace", str(coarse), "--out", str(self.tmp / "x.png"))
        self.assertEqual(code, 0)
        self.assertIn("coarser than the 216 of `hd`, so this shot uses 7 px cells (155 across)", err)
        self.assertEqual(cells_of(self.tmp / "x.png", 7).shape[1], 154)  # 1080 px holds 154 whole 7 px cells
        self.assertEqual(Image.open(self.tmp / "x.png").size, (1080, 1920))
        record = json.loads((self.tmp / "x.json").read_text())
        self.assertEqual((record["cell"], record["cols"]), (7, 155))
        self.assertEqual(Image.open(self.tmp / "x-1x.png").size, (155, 275))

    def test_sprite_is_cut_out_at_the_asked_height(self) -> None:
        sprite = np.full((120, 120), -1, dtype=np.int64)
        sprite[10:110, 40:80] = 0
        sprite[11:109, 41:79] = 1
        src = write(self.tmp / "sprite-codex.png", draw_like_codex(sprite, PALETTE, 9.0, noise=3))
        out = self.tmp / "sprite.png"
        code, _, err = run_cli("trace", str(src), "--kind", "sprite", "--height", "400", "--out", str(out))
        self.assertEqual(code, 0, err)
        blocks = cells_of(out, 5)
        self.assertEqual(blocks.shape[:2], (80 + 2, 32 + 2))  # 400 px / 5 px, 40:100 wide, a 1-cell margin
        self.assertTrue((blocks[0, :, 3] == 0).all() and (blocks[:, 0, 3] == 0).all())
        record = json.loads((self.tmp / "sprite.json").read_text())
        darkest = min(record["palette"], key=lambda h: sum(P.hex_rgb(h)))
        self.assertEqual("#%02x%02x%02x" % tuple(blocks[1, 1 + 16, :3]), darkest)  # the top edge is ink

    def test_a_coarser_sprite_keeps_its_cells_at_the_asked_height(self) -> None:
        sprite = np.full((60, 60), -1, dtype=np.int64)
        sprite[5:55, 20:40] = 0
        sprite[6:54, 21:39] = 1
        src = write(self.tmp / "coarse-codex.png", draw_like_codex(sprite, PALETTE, 20.9, noise=3))
        code, _, err = run_cli("trace", str(src), "--kind", "sprite", "--height", "400", "--out", str(self.tmp / "c.png"))
        self.assertEqual(code, 0, err)
        self.assertIn("uses 8 px cells and repeats no cell", err)  # 50 drawn cells for 400 px
        self.assertEqual(cells_of(self.tmp / "c.png", 8).shape[0], 50 + 2)

    def test_engine_script_holds_the_same_cells(self) -> None:
        project = self.tmp / "project"
        code, _, err = run_cli("trace", str(self.scene), "--out", str(self.tmp / "e.png"), "--detail", "low",
                               "--engine", str(project), "--name", "drink")
        self.assertEqual(code, 0, err)
        text = (project / "scenes" / "00-art-drink.js").read_text()
        payload = json.loads(text[text.index("{"):text.rindex("}") + 1])
        self.assertEqual((payload["cols"], payload["rows"], payload["cell"]), (90, 160, 12))
        data = np.frombuffer(base64.b64decode(payload["data"]), dtype=np.uint8).reshape(160, 90)
        pal = np.array([P.hex_rgb(h) for h in payload["palette"]])
        one = np.asarray(Image.open(self.tmp / "e-1x.png").convert("RGB"))
        self.assertTrue((pal[data] == one).all())

    def test_engine_needs_a_name(self) -> None:
        code, _, err = run_cli("trace", str(self.scene), "--out", str(self.tmp / "e.png"), "--engine", str(self.tmp))
        self.assertEqual(code, 1)
        self.assertIn("--engine and --name go together", err)


FAKE_IMAGEGEN = """#!/usr/bin/env python3
# imagegen's prompt rule: the words after the options, or stdin when there are none.
import json, os, shutil, sys
argv = sys.argv[1:]
takes_value = {"--aspect", "--out", "--ref", "--timeout"}
words, i = [], 1
while i < len(argv):
    if argv[i] in takes_value:
        i += 2
        continue
    if not argv[i].startswith("--"):
        words.append(argv[i])
    i += 1
prompt = " ".join(words).strip() or sys.stdin.read().strip()
log = os.environ["FAKE_LOG"]
calls = json.load(open(log)) if os.path.exists(log) else []
calls.append({"argv": argv, "prompt": prompt})
json.dump(calls, open(log, "w"))
code = int(os.environ.get("FAKE_EXIT", "0"))
if code:
    print("imagegen luna: " + os.environ.get("FAKE_SAY", "failed"), file=sys.stderr)
    sys.exit(code)
images = os.environ["FAKE_IMAGE"].split(os.pathsep)
shutil.copy(images[min(len(calls), len(images)) - 1], argv[argv.index("--out") + 1])
"""


class DrawTest(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.tmp, True)
        bindir = self.tmp / "bin"
        bindir.mkdir()
        (bindir / "imagegen").write_text(FAKE_IMAGEGEN)
        (bindir / "imagegen").chmod(0o755)
        self.scene = write(self.tmp / "fixture.png", draw_like_codex(blocky_scene(230, 409), PALETTE, 4.09))
        self.log = self.tmp / "calls.json"
        patch = mock.patch.dict(os.environ, {"PATH": f"{bindir}{os.pathsep}{os.environ['PATH']}",
                                             "FAKE_LOG": str(self.log), "FAKE_IMAGE": str(self.scene)})
        patch.start()
        self.addCleanup(patch.stop)

    def calls(self) -> list[dict[str, object]]:
        data: list[dict[str, object]] = json.loads(self.log.read_text())
        return data

    def test_draw_asks_codex_verbatim_and_traces_the_drawing(self) -> None:
        out = self.tmp / "shots" / "drink.png"
        code, _, err = run_cli("draw", "a giraffe drinking at a waterhole, side view", "--out", str(out),
                               "--parts", "head, neck, splayed front legs")
        self.assertEqual(code, 0, err)
        (call,) = self.calls()
        argv = call["argv"]
        assert isinstance(argv, list)
        self.assertEqual(argv[:5], ["luna", "--verbatim", "--aspect", "9:16", "--out"])
        self.assertTrue(str(argv[5]).endswith("drink-codex.png"))
        prompt = str(call["prompt"])
        for words in ("HD pixel-art frame for a vertical 9:16 video", "259×461 logical pixel", "a giraffe drinking at a waterhole",
                      "Make head, neck, splayed front legs clearly separable", "CRITICAL FORMAT"):
            self.assertIn(words, prompt)
        record = json.loads((self.tmp / "shots" / "drink.json").read_text())
        self.assertEqual((record["detail"], record["prompt"]), ("hd", prompt))
        self.assertTrue((self.tmp / "shots" / "drink-codex.png").exists())
        self.assertEqual(Image.open(out).size, (1080, 1920))

    def test_sprite_draw_asks_for_a_square_magenta_canvas(self) -> None:
        sprite = np.full((40, 40), -1, dtype=np.int64)
        sprite[4:36, 12:28] = 0
        sprite[5:35, 13:27] = 2
        os.environ["FAKE_IMAGE"] = str(write(self.tmp / "sprite.png", draw_like_codex(sprite, PALETTE, 31.0, noise=3)))
        code, _, err = run_cli("draw", "a giraffe standing, side view", "--kind", "sprite", "--height", "600",
                               "--detail", "medium", "--out", str(self.tmp / "g.png"), "--redraws", "0")
        self.assertEqual(code, 0, err)
        (call,) = self.calls()
        self.assertIn("1:1", call["argv"])
        self.assertIn("#FF00FF", str(call["prompt"]))
        # drawn 32 cells tall for 600 px: kept at 19 px cells rather than repeated to 75 cells of 8 px
        self.assertIn("repeats no cell", err)
        self.assertEqual(Image.open(self.tmp / "g.png").size[1], (32 + 2) * 19)

    def test_match_and_ref_images_are_named_in_order(self) -> None:
        a, b = write(self.tmp / "a.png", np.zeros((4, 4, 3), np.uint8)), write(self.tmp / "b.png", np.zeros((4, 4, 3), np.uint8))
        code, _, err = run_cli("draw", "the giraffe's head", "--match", str(a), "--ref", str(b), "--out", str(self.tmp / "h.png"))
        self.assertEqual(code, 0, err)
        argv = [str(x) for x in self.calls()[0]["argv"]]  # type: ignore[union-attr]
        self.assertLess(argv.index(str(a)), argv.index(str(b)))
        prompt = str(self.calls()[0]["prompt"])
        self.assertIn("The first supplied image is an approved frame", prompt)
        self.assertIn("The next supplied image is the composition", prompt)

    def test_a_drawing_well_coarser_than_the_level_is_drawn_again_and_the_finer_kept(self) -> None:
        coarse = write(self.tmp / "coarse.png", draw_like_codex(blocky_scene(140, 249), PALETTE, 940 / 140))
        os.environ["FAKE_IMAGE"] = os.pathsep.join([str(coarse), str(self.scene)])
        code, _, err = run_cli("draw", "a giraffe", "--out", str(self.tmp / "r.png"))
        self.assertEqual(code, 0, err)
        self.assertEqual(len(self.calls()), 2)
        self.assertIn("drawing once more", err)
        record = json.loads((self.tmp / "r.json").read_text())
        self.assertAlmostEqual(record["native_grid"][0], 230, delta=3)
        self.assertTrue(record["source"].endswith("r-codex.png"))
        self.assertTrue((np.asarray(Image.open(self.tmp / "r-codex.png")) == np.asarray(Image.open(self.scene))).all())
        self.assertTrue((np.asarray(Image.open(self.tmp / "r-codex-redraw1.png")) == np.asarray(Image.open(coarse))).all())
        self.log.unlink()
        os.environ["FAKE_IMAGE"] = str(coarse)  # still coarse: the finer of the two (the same here) is kept
        code, _, err = run_cli("draw", "a giraffe", "--out", str(self.tmp / "s.png"), "--redraws", "0")
        self.assertEqual(code, 0, err)
        self.assertEqual(len(self.calls()), 1)
        self.assertIn("uses 8 px cells", err)

    def test_a_scene_drawn_in_the_wrong_shape_is_drawn_again(self) -> None:
        wrong = write(self.tmp / "landscape.png", draw_like_codex(blocky_scene(300, 200), PALETTE, 5.12))
        os.environ["FAKE_IMAGE"] = os.pathsep.join([str(wrong), str(self.scene)])
        with mock.patch.object(pixel_art.time, "sleep") as slept:
            code, _, err = run_cli("draw", "a giraffe", "--out", str(self.tmp / "w.png"))
        self.assertEqual(code, 0, err)
        self.assertEqual(len(self.calls()), 2)
        self.assertIn("1.50 canvas", err)
        slept.assert_called_once()
        os.environ["FAKE_IMAGE"] = str(wrong)
        with mock.patch.object(pixel_art.time, "sleep"):
            code, _, err = run_cli("draw", "a giraffe", "--out", str(self.tmp / "w2.png"), "--tries", "2")
        self.assertEqual(code, 1)
        self.assertIn("no usable drawing after 2 tries", err)

    def test_a_drawing_with_no_pixel_grid_is_flagged(self) -> None:
        from PIL import ImageDraw, ImageFilter
        rng = np.random.default_rng(1)
        photo = Image.new("RGB", (940, 1672), (120, 140, 160))
        pen = ImageDraw.Draw(photo)
        for _ in range(900):  # soft shapes at any position and size, as in a painting or a photo
            x, y, r = rng.uniform(0, 940), rng.uniform(0, 1672), rng.uniform(4, 60)
            pen.ellipse((x - r, y - r * 0.7, x + r, y + r * 0.7), fill=tuple(int(v) for v in rng.integers(0, 256, 3)))
        src = self.tmp / "photo.png"
        photo.filter(ImageFilter.GaussianBlur(1.2)).save(src)
        code, _, err = run_cli("trace", str(src), "--out", str(self.tmp / "p.png"))
        self.assertEqual(code, 0, err)
        self.assertIn("grid may be off", err)
        flat = write(self.tmp / "flat.png", np.full((200, 120, 3), 90, dtype=np.uint8))
        code, _, err = run_cli("trace", str(flat), "--out", str(self.tmp / "f.png"))
        self.assertEqual(code, 1)
        self.assertIn("no colour edges found", err)

    def test_print_prompt_draws_nothing(self) -> None:
        code, stdout, _ = run_cli("draw", "a heart", "--detail", "low", "--print-prompt", "--out", str(self.tmp / "x.png"))
        self.assertEqual(code, 0)
        self.assertIn("90×160 logical pixel", stdout)
        self.assertFalse(self.log.exists())

    def test_imagegen_not_set_up_is_exit_2_and_a_failure_exit_1(self) -> None:
        with mock.patch.dict(os.environ, {"FAKE_EXIT": "2", "FAKE_SAY": "no Codex login"}):
            code, _, err = run_cli("draw", "x", "--out", str(self.tmp / "x.png"))
        self.assertEqual(code, 2)
        self.assertIn("no Codex login", err)
        with mock.patch.dict(os.environ, {"FAKE_EXIT": "1", "FAKE_SAY": "rate limited"}):
            code, _, err = run_cli("draw", "x", "--out", str(self.tmp / "y.png"), "--tries", "1")
        self.assertEqual(code, 1)
        self.assertIn("rate limited", err)


def engine_probe() -> Optional[Path]:
    """The video engine's kit probe runner, when node and Playwright are available."""
    probe = HERE.parent / "video-engine" / "tests" / "kit_probe.js"
    if not shutil.which("node") or not probe.exists():
        return None
    found = subprocess.run(["node", "-e", "require.resolve('playwright')"], cwd=probe.parent.parent,
                           capture_output=True)
    return probe if found.returncode == 0 else None


@unittest.skipUnless(engine_probe(), "needs node and Playwright for the video engine")
class EngineContractTest(unittest.TestCase):
    def test_the_engine_draws_the_written_script_as_the_1x_image(self) -> None:
        tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, tmp, True)
        idx = np.array([[0, 1, 2], [P.TRANSPARENT, 3, 0]], dtype=np.int32)
        pal = P.Palette(tuple(PALETTE[:4]))
        probe = tmp / "probe.js"
        probe.write_text(P.engine_script("contract", idx, pal, 3) + """
window.probe = () => {
  const c = document.createElement('canvas'); c.width = 9; c.height = 6;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  Pixel.place(ctx, 'contract', 0, 0);
  return Array.from(ctx.getImageData(0, 0, 9, 6).data);
};
""")
        probe_js = engine_probe()
        assert probe_js is not None
        res = subprocess.run(["node", str(probe_js), str(probe)], cwd=probe_js.parent.parent, capture_output=True,
                             text=True, timeout=120)
        self.assertEqual(res.returncode, 0, res.stderr)
        got = np.array(json.loads(res.stdout), dtype=np.uint8).reshape(6, 9, 4)
        want = P.enlarge(P.to_rgba(idx, pal), 3)
        self.assertTrue((got == want).all())


if __name__ == "__main__":
    unittest.main()
