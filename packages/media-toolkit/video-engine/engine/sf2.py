"""A SoundFont 2 sample player in numpy, so a score can use sampled instruments without fluidsynth.

It reads the presets, instruments and samples of an .sf2 file and renders one note at a time: the zones that match
the key and velocity, each sample pitched with 4-point interpolation and looped, the volume envelope, the low-pass
filter (opened by the modulation envelope where the instrument asks for it), pan, and the modulators driven by note
velocity, key number and MIDI controllers at their default values (the SoundFont's own and the spec's defaults). It
leaves out the LFOs, pitch modulation and the chorus and reverb sends (the engine adds its own reverb).

Units are the spec's: timecents for times (seconds = 2 ** (tc / 1200)), centibels for levels, cents for pitch and
filter cutoff. The attenuation generator is scaled by 0.4, as FluidSynth and the E-mu hardware the format came from
do, so instruments sit at the levels their author set in those players. Checked against FluidSynth 2.6 on two
phrases (research/music-samples/bakeoff in the dev repo).
"""

import math
import mmap
import struct
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

import numpy as np
import numpy.typing as npt

type Signal = npt.NDArray[np.float64]

SR = 48000

# Generator numbers (SoundFont 2.04, section 8.1.2)
START_OFS, END_OFS, LOOP_START_OFS, LOOP_END_OFS, START_COARSE = 0, 1, 2, 3, 4
FILTER_FC, FILTER_Q, MOD_ENV_TO_FC, END_COARSE, PAN = 8, 9, 11, 12, 17
DELAY_MOD, ATTACK_MOD, HOLD_MOD, DECAY_MOD, SUSTAIN_MOD, RELEASE_MOD, KEY_TO_MOD_HOLD, KEY_TO_MOD_DECAY = range(25, 33)
DELAY_VOL, ATTACK_VOL, HOLD_VOL, DECAY_VOL, SUSTAIN_VOL, RELEASE_VOL = 33, 34, 35, 36, 37, 38
KEY_TO_HOLD, KEY_TO_DECAY, INSTRUMENT, KEY_RANGE, VEL_RANGE = 39, 40, 41, 43, 44
LOOP_START_COARSE, KEYNUM, VELOCITY, ATTENUATION, LOOP_END_COARSE = 45, 46, 47, 48, 50
COARSE_TUNE, FINE_TUNE, SAMPLE_ID, SAMPLE_MODES, SCALE_TUNING, EXCLUSIVE, ROOT_KEY = 51, 52, 53, 54, 56, 57, 58
RANGES = (KEY_RANGE, VEL_RANGE)
# generators a preset zone may not offset (the spec ignores them at preset level)
NOT_AT_PRESET = {START_OFS, END_OFS, LOOP_START_OFS, LOOP_END_OFS, START_COARSE, END_COARSE, LOOP_START_COARSE,
                 LOOP_END_COARSE, KEYNUM, VELOCITY, SAMPLE_MODES, EXCLUSIVE, ROOT_KEY, INSTRUMENT, SAMPLE_ID, *RANGES}
DEFAULTS: dict[int, int] = {FILTER_FC: 13500, SCALE_TUNING: 100, ROOT_KEY: -1, KEYNUM: -1, VELOCITY: -1,
                            **{g: -12000 for g in (DELAY_MOD, ATTACK_MOD, HOLD_MOD, DECAY_MOD, RELEASE_MOD,
                                                   DELAY_VOL, ATTACK_VOL, HOLD_VOL, DECAY_VOL, RELEASE_VOL)}}
ATTENUATION_SCALE = 0.4
MAX_RELEASE = 6.0  # seconds; a longer release is cut there (a score's notes never need more)
FILTER_TAPS = 2048

# A modulator's identity is (source, destination, amount source); its value is the amount.
type ModKey = tuple[int, int, int]
VEL, KEY, NONE, LINK = 2, 3, 0, 127
CONCAVE, CONVEX, SWITCH = 1, 2, 3
# The spec's default modulators that change a voice when every controller is at rest: velocity to attenuation
# (concave, falling), velocity to cutoff (falling, switched on from velocity 64, as FluidSynth has it), and channel
# volume (CC 7) and expression (CC 11) to attenuation.
DEFAULT_MODS: dict[ModKey, int] = {(0x0502, ATTENUATION, 0): 960, (0x0102, FILTER_FC, 0x0C02): -2400,
                                   (0x0587, ATTENUATION, 0): 960, (0x058B, ATTENUATION, 0): 960}
CC_AT_REST = {7: 100, 10: 64, 11: 127, 91: 40}  # MIDI controllers at their reset values; any other is 0


class SoundFontError(Exception):
    """The file is not a SoundFont the player can read, or it has no such preset."""


@dataclass(frozen=True)
class Sample:
    name: str
    start: int
    end: int
    loop_start: int
    loop_end: int
    rate: int
    pitch: int  # MIDI key the sample was recorded at
    correction: int  # cents


type Gens = dict[int, int]  # generator number -> amount (ranges are packed as lo | hi << 8)
type Params = dict[int, float]  # a voice's generators with its modulators applied


@dataclass(frozen=True)
class Zone:
    gens: Gens
    mods: dict[ModKey, int]
    key_lo: int
    key_hi: int
    vel_lo: int
    vel_hi: int

    def matches(self, key: int, vel: int) -> bool:
        return self.key_lo <= key <= self.key_hi and self.vel_lo <= vel <= self.vel_hi


@dataclass(frozen=True)
class Preset:
    name: str
    bank: int
    program: int
    zones: list[Zone]  # with the preset's global zone merged in; gens[INSTRUMENT] names the instrument


def _zone(gens: Gens, mods: dict[ModKey, int]) -> Zone:
    k, v = gens.get(KEY_RANGE, 127 << 8), gens.get(VEL_RANGE, 127 << 8)
    return Zone(gens, mods, k & 0xFF, k >> 8, v & 0xFF, v >> 8)


def _chunks(buf: mmap.mmap | bytes, start: int, end: int) -> dict[str, tuple[int, int]]:
    """Sub-chunks of a RIFF list between start and end: id -> (data offset, size). LIST chunks are keyed by type."""
    out: dict[str, tuple[int, int]] = {}
    pos = start
    while pos + 8 <= end:
        cid, size = struct.unpack_from('<4sI', buf, pos)
        name = cid.decode('latin-1')
        if name == 'LIST':
            out[bytes(buf[pos + 8:pos + 12]).decode('latin-1')] = (pos + 12, size - 4)
        else:
            out[name] = (pos + 8, size)
        pos += 8 + size + (size & 1)
    return out


def _name(raw: bytes) -> str:
    return raw.split(b'\0', 1)[0].decode('latin-1').strip()


def concave(x: float) -> float:
    return 1.0 if x >= 1 else 0.0 if x <= 0 else min(1.0, -(20 / 96) * math.log10((1 - x) ** 2))


def source_value(src: int, key: int, vel: int) -> float:
    """A modulator source's value for this note, with controllers at rest: mapped by its direction, polarity and
    curve type (spec section 8.2)."""
    index, is_cc, falling, bipolar, kind = src & 0x7F, src & 0x80, src >> 8 & 1, src >> 9 & 1, src >> 10
    if is_cc:
        raw = CC_AT_REST.get(index, 0) / 127
    elif index == NONE:
        return 1.0
    elif index == VEL:
        raw = vel / 127
    elif index == KEY:
        raw = key / 127
    elif index == 14:  # pitch wheel, centred
        raw = 0.5
    elif index == 16:  # pitch wheel sensitivity, 2 semitones
        raw = 2 / 127
    else:  # pressure, or a linked modulator, which this player does not follow
        raw = 0.0
    x = 1 - raw if falling else raw

    def shape(v: float) -> float:
        if kind == CONCAVE:
            return concave(v)
        if kind == CONVEX:
            return 1 - concave(1 - v)
        if kind == SWITCH:
            return 1.0 if v >= 0.5 else 0.0
        return v

    if not bipolar:
        return shape(x)
    if kind in (CONCAVE, CONVEX):
        return shape(2 * x - 1) if x >= 0.5 else -shape(1 - 2 * x)
    return 2 * shape(x) - 1


class SoundFont:
    """An .sf2 file, memory-mapped; samples are read as float32 on first use."""

    def __init__(self, path: Path) -> None:
        self.path = path
        with open(path, 'rb') as f:
            self._buf = mmap.mmap(f.fileno(), 0, access=mmap.ACCESS_READ)
        head = bytes(self._buf[:12])
        if head[:4] != b'RIFF' or head[8:12] != b'sfbk':
            raise SoundFontError(f'{path} is not a SoundFont 2 file')
        top = _chunks(self._buf, 12, len(self._buf))
        if 'sdta' not in top or 'pdta' not in top:
            raise SoundFontError(f'{path} has no sample data or preset data')
        sdta = _chunks(self._buf, top['sdta'][0], sum(top['sdta']))
        if 'smpl' not in sdta:
            raise SoundFontError(f'{path} has no 16-bit samples (an .sf3 file needs converting to .sf2)')
        self._smpl = sdta['smpl']
        self._data: npt.NDArray[np.float32] | None = None
        pd = _chunks(self._buf, top['pdta'][0], sum(top['pdta']))
        missing = [n for n in ('phdr', 'pbag', 'pmod', 'pgen', 'inst', 'ibag', 'imod', 'igen', 'shdr') if n not in pd]
        if missing:
            raise SoundFontError(f'{path} is missing preset records: {", ".join(missing)}')
        self.samples = [self._sample(pd['shdr'], i) for i in range(pd['shdr'][1] // 46 - 1)]
        self.instruments = self._zone_lists(pd['inst'], 22, 20, pd['ibag'], pd['igen'], pd['imod'], SAMPLE_ID)
        self.presets: dict[tuple[int, int], Preset] = {}
        phdr_off, phdr_size = pd['phdr']
        preset_zones = self._zone_lists(pd['phdr'], 38, 24, pd['pbag'], pd['pgen'], pd['pmod'], INSTRUMENT)
        for i in range(phdr_size // 38 - 1):
            raw = bytes(self._buf[phdr_off + 38 * i:phdr_off + 38 * i + 24])
            program, bank = struct.unpack_from('<HH', raw, 20)
            self.presets[(bank, program)] = Preset(_name(raw[:20]), bank, program, preset_zones[i])

    def _sample(self, shdr: tuple[int, int], i: int) -> Sample:
        off = shdr[0] + 46 * i
        name = _name(bytes(self._buf[off:off + 20]))
        start, end, ls, le, rate, pitch, corr = struct.unpack_from('<IIIIIBb', self._buf, off + 20)
        return Sample(name, start, end, ls, le, rate, 60 if pitch > 127 else pitch, corr)

    def _zone_lists(self, hdr: tuple[int, int], size: int, bag_at: int, bag: tuple[int, int], gen: tuple[int, int],
                    mod: tuple[int, int], last_gen: int) -> list[list[Zone]]:
        """For each header record (preset or instrument), its zones with the global zone merged in. bag_at is the
        byte offset of the record's first-zone index. A first zone that does not end with last_gen (instrument or
        sampleID) is the global zone."""
        n = hdr[1] // size
        bag_idx = [struct.unpack_from('<H', self._buf, hdr[0] + size * i + bag_at)[0] for i in range(n)]
        bags = [struct.unpack_from('<HH', self._buf, bag[0] + 4 * j) for j in range(bag[1] // 4)]
        gens_raw = [struct.unpack_from('<Hh', self._buf, gen[0] + 4 * j) for j in range(gen[1] // 4)]
        mods_raw = [struct.unpack_from('<HHhH', self._buf, mod[0] + 10 * j) for j in range(mod[1] // 10)]
        out: list[list[Zone]] = []
        for i in range(n - 1):
            zones: list[Zone] = []
            global_gens: Gens = {}
            global_mods: dict[ModKey, int] = {}
            for b in range(bag_idx[i], bag_idx[i + 1]):
                gs: Gens = {}
                for op, amount in gens_raw[bags[b][0]:bags[b + 1][0]]:
                    # ranges are two bytes, lo then hi; sampleID and instrument are unsigned
                    gs[op] = amount & 0xFFFF if op in RANGES or op in (SAMPLE_ID, INSTRUMENT) else amount
                ms = {(src, dest, amt_src): amount for src, dest, amount, amt_src in mods_raw[bags[b][1]:bags[b + 1][1]]}
                if last_gen not in gs:
                    if b == bag_idx[i]:
                        global_gens, global_mods = gs, ms
                    continue
                zones.append(_zone({**global_gens, **gs}, {**global_mods, **ms}))
            out.append(zones)
        return out

    @property
    def data(self) -> npt.NDArray[np.float32]:
        if self._data is None:
            off, size = self._smpl
            raw = np.frombuffer(self._buf, dtype='<i2', count=size // 2, offset=off)
            self._data = raw.astype(np.float32) * np.float32(1 / 32768)
        return self._data

    def preset(self, bank: int, program: int) -> Preset:
        p = self.presets.get((bank, program))
        if p is None:
            raise SoundFontError(f'{self.path.name} has no preset at bank {bank}, program {program}')
        return p

    def voices(self, preset: Preset, key: int, vel: int) -> list[Params]:
        """Every voice a note starts: instrument generators absolute, preset generators added on top, then the
        modulators (the defaults, overridden by the instrument's, with the preset's added)."""
        out: list[Params] = []
        for pz in preset.zones:
            if not pz.matches(key, vel):
                continue
            for iz in self.instruments[pz.gens[INSTRUMENT]]:
                if not iz.matches(key, vel):
                    continue
                g = {**DEFAULTS, **iz.gens}
                for op, v in pz.gens.items():
                    if op not in NOT_AT_PRESET:
                        g[op] = g.get(op, 0) + v
                mods = {**DEFAULT_MODS, **iz.mods}
                for k, v in pz.mods.items():
                    mods[k] = mods.get(k, 0) + v
                p: Params = {op: float(v) for op, v in g.items()}
                p[ATTENUATION] = ATTENUATION_SCALE * p.get(ATTENUATION, 0.0)
                for (src, dest, amt_src), amount in mods.items():
                    if dest & 0x8000 or (src & 0x7F) == LINK and not src & 0x80:
                        continue  # linked modulators are not followed
                    p[dest] = p.get(dest, 0.0) + amount * source_value(src, key, vel) * source_value(amt_src, key, vel)
                out.append(p)
        return out

    def note(self, preset: Preset, key: int, vel: int, dur: float) -> Signal:
        """One note, stereo, held for dur seconds, then released; as long as it sounds."""
        parts = [self._voice(p, key, vel, dur) for p in self.voices(preset, key, vel)]
        n = max((len(p) for p in parts), default=0)
        out = np.zeros((n, 2))
        for part in parts:
            out[:len(part)] += part
        return out

    def _voice(self, p: Params, key: int, vel: int, dur: float) -> Signal:
        s = self.samples[int(p[SAMPLE_ID])]
        if p[KEYNUM] >= 0:
            key = int(p[KEYNUM])

        def offset(fine: int, coarse: int) -> int:
            return int(p.get(fine, 0) + 32768 * p.get(coarse, 0))

        start = s.start + offset(START_OFS, START_COARSE)
        end = s.end + offset(END_OFS, END_COARSE)
        ls = s.loop_start + offset(LOOP_START_OFS, LOOP_START_COARSE)
        le = s.loop_end + offset(LOOP_END_OFS, LOOP_END_COARSE)
        root = p[ROOT_KEY] if p[ROOT_KEY] >= 0 else s.pitch
        cents = (key - root) * p[SCALE_TUNING] + 100 * p.get(COARSE_TUNE, 0) + p.get(FINE_TUNE, 0) + s.correction
        step = 2 ** (cents / 1200) * s.rate / SR
        looped = int(p.get(SAMPLE_MODES, 0)) & 1 == 1 and le - ls > 4
        env = envelope(p, key, dur)
        n = len(env)
        pos: Signal = start + step * np.arange(n, dtype=np.float64)
        if looped:
            over = pos >= le
            pos[over] = ls + np.mod(pos[over] - ls, le - ls)
        else:
            n = min(n, max(0, int((end - 1 - start) / step)))
            pos, env = pos[:n], env[:n]
        y = hermite(self.data, pos) * env
        fc, q, sweep = p[FILTER_FC], p.get(FILTER_Q, 0.0), p.get(MOD_ENV_TO_FC, 0.0)
        if n and abs(sweep) > 1:
            # The modulation envelope moves the cutoff by sweep cents at its peak. A blend of the two static
            # filters, weighted by the envelope, stands in for the moving cutoff.
            m = mod_envelope(p, key, dur, n)
            y = filtered(y, fc, q) * (1 - m) + filtered(y, fc + sweep, q) * m
        elif n:
            y = filtered(y, fc, q)
        level = 10 ** (-max(0.0, p.get(ATTENUATION, 0.0)) / 200)
        pan = max(-1.0, min(1.0, p.get(PAN, 0.0) / 500))
        a = (pan + 1) * np.pi / 4
        return np.stack([y * level * np.cos(a), y * level * np.sin(a)], axis=1)


def seconds(tc: float) -> float:
    return 0.0 if tc <= -12000 else float(2 ** (tc / 1200))


def envelope(p: Params, key: int, dur: float) -> Signal:
    """The volume envelope as a gain curve: delay, a linear attack, hold, decay in dB to the sustain level, and a
    release in dB from note-off. Decay and release times are for a 100 dB fall, as the spec defines them."""
    delay, attack = seconds(p[DELAY_VOL]), seconds(p[ATTACK_VOL])
    hold = seconds(p[HOLD_VOL] + (60 - key) * p.get(KEY_TO_HOLD, 0))
    decay = max(seconds(p[DECAY_VOL] + (60 - key) * p.get(KEY_TO_DECAY, 0)), 0.001)
    release = min(max(seconds(p[RELEASE_VOL]), 0.004), MAX_RELEASE)
    sustain_db = -max(0.0, min(1440.0, p.get(SUSTAIN_VOL, 0.0))) / 10
    t = np.arange(max(1, int(dur * SR))) / SR
    db = np.where(t < delay + attack + hold, 0.0, np.maximum(sustain_db, -100 * (t - delay - attack - hold) / decay))
    amp: Signal = 10 ** (db / 20)
    amp *= np.clip((t - delay) / attack, 0, 1) if attack > 0 else (t >= delay)
    end_db, end_amp = float(db[-1]), float(amp[-1])
    # the release falls 100 dB per release time from the level at note-off, and stops at -80 dB
    rel_len = int(release * (80 + end_db) / 100 * SR) if end_amp > 1e-4 else 0
    rel = end_amp * 10 ** (-100 * np.arange(rel_len) / SR / release / 20)
    out: Signal = np.concatenate([amp, rel])
    return out


def mod_envelope(p: Params, key: int, dur: float, n: int) -> Signal:
    """The modulation envelope, 0 to 1, n samples long: delay, a linear attack, hold, decay to the sustain level
    (generator 29 is the drop in 0.1 % steps) and release, each time for the full 0 to 1 range."""
    delay, attack = seconds(p[DELAY_MOD]), seconds(p[ATTACK_MOD])
    hold = seconds(p[HOLD_MOD] + (60 - key) * p.get(KEY_TO_MOD_HOLD, 0))
    decay = max(seconds(p[DECAY_MOD] + (60 - key) * p.get(KEY_TO_MOD_DECAY, 0)), 0.001)
    release = max(seconds(p[RELEASE_MOD]), 0.001)
    sustain = 1 - max(0.0, min(1000.0, p.get(SUSTAIN_MOD, 0.0))) / 1000
    t = np.arange(n) / SR
    rise = np.clip((t - delay) / attack, 0, 1) if attack > 0 else (t >= delay).astype(np.float64)
    m: Signal = rise * np.maximum(sustain, 1 - np.maximum(0, t - delay - attack - hold) / decay)
    off = int(dur * SR)
    if 0 < off < n:
        m[off:] = np.maximum(0, float(m[off - 1]) - (t[off:] - dur) / release)
    return m


def filtered(y: Signal, fc_cents: float, q_cb: float) -> Signal:
    """y through the voice's low-pass at fc_cents (absolute cents: 8.176 Hz * 2 ** (fc / 1200)). At or above 0.45 * SR
    the filter would pass everything, so it is left out."""
    cutoff = 8.176 * 2 ** (fc_cents / 1200)
    return y if cutoff >= 0.45 * SR else lowpass(y, round(cutoff, -1), round(q_cb))


def hermite(data: npt.NDArray[np.float32], pos: Signal) -> Signal:
    """4-point, 3rd-order Hermite interpolation of data at fractional positions."""
    i = pos.astype(np.int64)
    f = pos - i
    i = np.clip(i, 1, len(data) - 3)
    xm1, x0, x1, x2 = data[i - 1], data[i], data[i + 1], data[i + 2]
    c1 = 0.5 * (x1 - xm1)
    c2 = xm1 - 2.5 * x0 + 2 * x1 - 0.5 * x2
    c3 = 0.5 * (x2 - xm1) + 1.5 * (x0 - x1)
    out: Signal = ((c3 * f + c2) * f + c1) * f + x0
    return out


@lru_cache(maxsize=1024)
def _lowpass_ir(cutoff: float, q_cb: int) -> Signal:
    """Impulse response of the voice filter, a 2-pole low-pass with q_cb centibels of resonance, FILTER_TAPS long."""
    q = 10 ** ((max(0, q_cb) / 10 - 3.01) / 20)  # as FluidSynth: 0 cB is a plain Butterworth (Q 0.707)
    w = 2 * np.pi * cutoff / SR
    alpha = np.sin(w) / (2 * q)
    b0, b1, b2 = (1 - np.cos(w)) / 2, 1 - np.cos(w), (1 - np.cos(w)) / 2
    a0, a1, a2 = 1 + alpha, -2 * np.cos(w), 1 - alpha
    z = np.exp(-1j * 2 * np.pi * np.fft.rfftfreq(FILTER_TAPS * 2, 1 / SR) / SR)
    h = (b0 + b1 * z + b2 * z ** 2) / (a0 + a1 * z + a2 * z ** 2)
    ir: Signal = np.fft.irfft(h, FILTER_TAPS * 2)[:FILTER_TAPS]
    return ir


def lowpass(y: Signal, cutoff: float, q_cb: int) -> Signal:
    ir = _lowpass_ir(max(cutoff, 20.0), q_cb)
    size = 1 << int(np.ceil(np.log2(len(y) + len(ir))))
    out: Signal = np.fft.irfft(np.fft.rfft(y, size) * np.fft.rfft(ir, size), size)[:len(y)]
    return out
