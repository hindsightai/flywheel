"use client";
/* eslint-disable react/no-unknown-property -- react-three-fiber elements take three.js props, which this rule does not know. */

import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { ContactShadows, PerspectiveCamera, View } from "@react-three/drei";
import * as THREE from "three";

import { idleColor, oklchToSrgb, type Oklch } from "./colors";
import { distanceToBox, isNearestCompact, type AgentCharacterState, type CharacterEntry } from "./character-registry";

/* ------------------------------------------------------------------------------------------------
 * Tuning. Units are scene units. The body is about 2.4 wide.
 * ---------------------------------------------------------------------------------------------- */

/** The pointer tracks the character when it comes this close to the canvas, in CSS pixels. */
const TRACK_RADIUS_PX = 240;
/** An icon in a list looks only at a pointer on it or this close to it. Of two icons this close, the nearer one looks. */
const COMPACT_TRACK_RADIUS_PX = 12;
/** The most that one eye turns away from its rest direction. */
const MAX_EYE_TURN = THREE.MathUtils.degToRad(35);
/** The damping rate of the idle-to-active change. The change is about 94 percent done after 400 ms. */
const WAKE_RATE = 7;

const BODY_HALF = { x: 1.2, y: 1.0, z: 0.98 };
const BODY_FLATTEN = 0.2;
const FLOOR_Y = -BODY_HALF.y * (1 - BODY_FLATTEN);

const BIG_EYE_POSITION: [number, number, number] = [0, 0.06, 0.5];
/** The big eye is wider than it is tall, like the almond eye of the favicon. */
const BIG_EYE_SCALE: [number, number, number] = [1.3, 1, 1];
const BIG_EYE = { radius: 0.6, iris: 0.5, pupil: 0.24, open: 0.62 };
const SMALL_EYE = { radius: 0.145, bulb: 0.2, iris: 0.62, pupil: 0.3, open: 1.3 };

type Vec3 = readonly [number, number, number];
type TentacleShape = { active: readonly Vec3[]; idle: readonly Vec3[]; phase: number };

/**
 * The right-hand tentacles. The left-hand ones are mirror images. Index 0 of each list is the root in the body.
 * Asleep, every tentacle folds up and back over the head. A tentacle that hangs down to the floor reads as a leg.
 */
const RIGHT_TENTACLES: readonly TentacleShape[] = [
  {
    active: [[0.3, 0.8, 0.1], [0.36, 1.32, 0.12], [0.7, 1.72, 0.16], [1.06, 1.95, 0.22]],
    idle: [[0.3, 0.8, 0.1], [0.32, 1.02, -0.05], [0.4, 1.12, -0.3], [0.44, 1.1, -0.58]],
    phase: 0,
  },
  {
    active: [[0.78, 0.52, 0.1], [1.16, 0.86, 0.12], [1.42, 1.08, 0.16], [1.72, 1.3, 0.22]],
    idle: [[0.78, 0.52, 0.1], [0.92, 0.8, -0.1], [0.98, 0.92, -0.38], [0.92, 0.94, -0.64]],
    phase: 2.1,
  },
  {
    active: [[1.04, 0.02, 0.1], [1.44, 0.08, 0.12], [1.7, 0.24, 0.16], [1.9, 0.48, 0.22]],
    idle: [[1.04, 0.02, 0.1], [0.98, 0.12, -0.4], [0.86, 0.36, -0.74], [0.6, 0.5, -0.96]],
    phase: 4.2,
  },
];

const mirror = (p: Vec3): Vec3 => [-p[0], p[1], p[2]];
const TENTACLES: readonly TentacleShape[] = [
  ...RIGHT_TENTACLES,
  ...RIGHT_TENTACLES.map((t) => ({ active: t.active.map(mirror), idle: t.idle.map(mirror), phase: t.phase + 1.05 })),
];

/* ------------------------------------------------------------------------------------------------
 * Shared per-frame state. One object per character, written by the character and read by its parts.
 * ---------------------------------------------------------------------------------------------- */

type Rig = {
  /** 0 is asleep, 1 is awake. Eased. */
  awake: number;
  /** 0 is shut, 1 is open, for every eye. */
  eyeOpen: number;
  /** 0 to 1. A near pointer half-opens the big eye of a sleeping character. */
  drowsy: number;
  /** The world point that the eyes look at, when `tracking` is true. */
  target: THREE.Vector3;
  tracking: boolean;
  time: number;
  reducedMotion: boolean;
};

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReduced(media.matches);
    const onChange = () => setReduced(media.matches);
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, []);
  return reduced;
}

/* ------------------------------------------------------------------------------------------------
 * Geometry.
 * ---------------------------------------------------------------------------------------------- */

/** A sphere with a round dome on top and a broad, flat base: the body of the favicon monster. */
function makeBodyGeometry(): THREE.BufferGeometry {
  const geometry = new THREE.SphereGeometry(1, 96, 64);
  const pos = geometry.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i += 1) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    // Below the middle, a cubic eases the curve flat. The slope at the middle stays 1, so there is no crease.
    const ny = y >= 0 ? y : -(-y - BODY_FLATTEN * Math.pow(-y, 3));
    pos.setXYZ(i, x * BODY_HALF.x, ny * BODY_HALF.y, z * BODY_HALF.z);
  }
  geometry.computeVertexNormals();
  return geometry;
}

const TUBE_SEGMENTS = 40;
const TUBE_RADIAL = 18;

/** A tube along a curve. The radius goes from `rootRadius` to `tipRadius`. The vertices are rewritten every frame. */
class TaperedTube {
  readonly geometry = new THREE.BufferGeometry();
  private readonly positions: Float32Array;
  private readonly normals: Float32Array;
  private readonly point = new THREE.Vector3();
  private readonly normal = new THREE.Vector3();

  constructor(
    private readonly rootRadius: number,
    private readonly tipRadius: number,
  ) {
    const count = (TUBE_SEGMENTS + 1) * (TUBE_RADIAL + 1);
    this.positions = new Float32Array(count * 3);
    this.normals = new Float32Array(count * 3);
    const indices: number[] = [];
    for (let i = 1; i <= TUBE_SEGMENTS; i += 1) {
      for (let j = 1; j <= TUBE_RADIAL; j += 1) {
        const a = (TUBE_RADIAL + 1) * (i - 1) + (j - 1);
        const b = (TUBE_RADIAL + 1) * i + (j - 1);
        const c = (TUBE_RADIAL + 1) * i + j;
        const d = (TUBE_RADIAL + 1) * (i - 1) + j;
        indices.push(a, b, d, b, c, d);
      }
    }
    this.geometry.setIndex(indices);
    this.geometry.setAttribute("position", new THREE.BufferAttribute(this.positions, 3).setUsage(THREE.DynamicDrawUsage));
    this.geometry.setAttribute("normal", new THREE.BufferAttribute(this.normals, 3).setUsage(THREE.DynamicDrawUsage));
  }

  /** The root flares into the body. The rest tapers to the tip. */
  private radiusAt(u: number): number {
    return this.tipRadius + (this.rootRadius - this.tipRadius) * Math.pow(1 - u, 2.2);
  }

  update(curve: THREE.Curve<THREE.Vector3>) {
    const frames = curve.computeFrenetFrames(TUBE_SEGMENTS, false);
    let k = 0;
    for (let i = 0; i <= TUBE_SEGMENTS; i += 1) {
      const u = i / TUBE_SEGMENTS;
      curve.getPointAt(u, this.point);
      const n = frames.normals[i]!;
      const b = frames.binormals[i]!;
      const r = this.radiusAt(u);
      for (let j = 0; j <= TUBE_RADIAL; j += 1) {
        const v = (j / TUBE_RADIAL) * Math.PI * 2;
        const sin = Math.sin(v);
        const cos = -Math.cos(v);
        this.normal.set(cos * n.x + sin * b.x, cos * n.y + sin * b.y, cos * n.z + sin * b.z).normalize();
        this.normals[k] = this.normal.x;
        this.normals[k + 1] = this.normal.y;
        this.normals[k + 2] = this.normal.z;
        this.positions[k] = this.point.x + r * this.normal.x;
        this.positions[k + 1] = this.point.y + r * this.normal.y;
        this.positions[k + 2] = this.point.z + r * this.normal.z;
        k += 3;
      }
    }
    this.geometry.attributes.position!.needsUpdate = true;
    this.geometry.attributes.normal!.needsUpdate = true;
  }
}

/** A white "z" on a clear ground. The sprite material tints it. */
let zTexture: THREE.CanvasTexture | null = null;
function getZTexture(): THREE.CanvasTexture {
  if (zTexture) return zTexture;
  const canvas = document.createElement("canvas");
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "white";
  ctx.font = "800 112px ui-rounded, 'SF Pro Rounded', system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("z", 64, 60);
  zTexture = new THREE.CanvasTexture(canvas);
  zTexture.colorSpace = THREE.SRGBColorSpace;
  return zTexture;
}

/* ------------------------------------------------------------------------------------------------
 * Parts.
 * ---------------------------------------------------------------------------------------------- */

type Materials = {
  body: THREE.MeshPhysicalMaterial;
  sclera: THREE.MeshPhysicalMaterial;
  pupil: THREE.MeshPhysicalMaterial;
  z: THREE.SpriteMaterial;
  catchlight: THREE.MeshBasicMaterial;
};

let grainTexture: THREE.DataTexture | null = null;

/** A fine, tiling value-noise grain, made once in memory. No image is fetched. */
function getGrainTexture(): THREE.DataTexture {
  if (grainTexture) return grainTexture;
  const size = 128;
  const data = new Uint8Array(size * size * 4);
  let seed = 7;
  const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < size * size; i++) {
    const value = 112 + Math.floor(random() * 32);
    data.set([value, value, value, 255], i * 4);
  }
  grainTexture = new THREE.DataTexture(data, size, size);
  grainTexture.wrapS = grainTexture.wrapT = THREE.RepeatWrapping;
  grainTexture.repeat.set(6, 6);
  grainTexture.magFilter = THREE.LinearFilter;
  grainTexture.minFilter = THREE.LinearMipmapLinearFilter;
  grainTexture.generateMipmaps = true;
  grainTexture.needsUpdate = true;
  return grainTexture;
}

function useMaterials(): Materials {
  const materials = useMemo<Materials>(
    () => ({
      // Soft-touch vinyl: a matte base with a faint satin coat and a velvet sheen at the edges. A fine grain in the
      // bump map breaks up the highlight, so the body reads as a material and not as wet plastic.
      body: new THREE.MeshPhysicalMaterial({
        roughness: 0.68,
        clearcoat: 0.18,
        clearcoatRoughness: 0.55,
        sheen: 0.6,
        sheenRoughness: 0.8,
        sheenColor: new THREE.Color(1, 1, 1),
        bumpMap: getGrainTexture(),
        bumpScale: 0.6,
        side: THREE.DoubleSide,
      }),
      sclera: new THREE.MeshPhysicalMaterial({
        color: new THREE.Color().setRGB(0.97, 0.97, 0.96, THREE.SRGBColorSpace),
        roughness: 0.18,
        clearcoat: 1,
        clearcoatRoughness: 0.04,
      }),
      pupil: new THREE.MeshPhysicalMaterial({
        color: new THREE.Color().setRGB(0.05, 0.05, 0.07, THREE.SRGBColorSpace),
        roughness: 0.1,
        clearcoat: 1,
        clearcoatRoughness: 0.02,
      }),
      catchlight: new THREE.MeshBasicMaterial({ color: new THREE.Color(1, 1, 1), toneMapped: false }),
      z: new THREE.SpriteMaterial({ map: getZTexture(), transparent: true, depthWrite: false, opacity: 0 }),
    }),
    [],
  );
  useEffect(
    () => () => {
      for (const m of Object.values(materials)) m.dispose();
    },
    [materials],
  );
  return materials;
}

type EyeProps = {
  rig: Rig;
  materials: Materials;
  radius: number;
  /** The half-angle of the colored iris cap, in radians. */
  iris: number;
  /** The half-angle of the dark pupil cap, in radians. */
  pupil: number;
  /** How far each lid draws back from the middle of the eye when it is fully open, in radians. */
  open: number;
  /** A per-eye offset so the eyes do not all wander in step. */
  phase: number;
  /** The most the eye turns up or down. Keep it inside the lid opening, so the iris stays in view. */
  maxPitch: number;
  /** The big eye can half-open while the character sleeps. */
  canBeDrowsy?: boolean;
  /** A small fixed highlight on the eye surface, as on a glossy toy. */
  catchlight?: boolean;
};

const UP = new THREE.Vector3(0, 1, 0);
const FORWARD_Z = new THREE.Vector3(0, 0, 1);
/** Where the catchlight sits on the eye: up and to the left, toward the key light. */
const CATCHLIGHT_DIR = new THREE.Vector3(-0.2, 0.22, 0.95).normalize();
const scratch = new THREE.Vector3();

/** One eye: a sclera with an iris and a pupil that turn in the socket, and two lids in the body color. */
function Eye({ rig, materials, radius, iris, pupil, open, phase, maxPitch, canBeDrowsy, catchlight }: EyeProps) {
  const socket = useRef<THREE.Group>(null);
  const ball = useRef<THREE.Group>(null);
  const upperLid = useRef<THREE.Group>(null);
  const lowerLid = useRef<THREE.Group>(null);
  const look = useRef({ yaw: 0, pitch: 0 });

  const geometries = useMemo(() => {
    const capToFront = (g: THREE.BufferGeometry) => g.rotateX(Math.PI / 2);
    return {
      sclera: new THREE.SphereGeometry(radius, 48, 32),
      iris: capToFront(new THREE.SphereGeometry(radius * 1.004, 48, 12, 0, Math.PI * 2, 0, iris)),
      pupil: capToFront(new THREE.SphereGeometry(radius * 1.008, 40, 8, 0, Math.PI * 2, 0, pupil)),
      upper: new THREE.SphereGeometry(radius * 1.05, 48, 16, 0, Math.PI * 2, 0, Math.PI / 2),
      lower: new THREE.SphereGeometry(radius * 1.03, 48, 16, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2),
      // A rounded rim on the edge of each lid, so the lid reads as a thick shell.
      upperRim: new THREE.TorusGeometry(radius * 1.05, radius * 0.03, 12, 64).rotateX(Math.PI / 2),
      lowerRim: new THREE.TorusGeometry(radius * 1.03, radius * 0.02, 12, 64).rotateX(Math.PI / 2),
      catchlight: new THREE.SphereGeometry(radius * 0.09, 16, 12).scale(1, 1, 0.3),
    };
  }, [radius, iris, pupil]);
  useEffect(
    () => () => {
      for (const g of Object.values(geometries)) g.dispose();
    },
    [geometries],
  );

  useFrame((_, delta) => {
    if (!socket.current || !ball.current || !upperLid.current || !lowerLid.current) return;
    const dt = Math.min(delta, 0.1);

    // Lids. The upper lid travels further and closes over the lower lid, a little below the middle, as real lids do.
    let openness = rig.eyeOpen;
    if (canBeDrowsy) openness = Math.max(openness, rig.drowsy * 0.32);
    upperLid.current.rotation.x = THREE.MathUtils.lerp(0.14, -open, openness);
    lowerLid.current.rotation.x = THREE.MathUtils.lerp(0.04, open, openness);

    // Gaze.
    let yaw: number;
    let pitch: number;
    if (rig.tracking) {
      socket.current.worldToLocal(scratch.copy(rig.target));
      scratch.normalize();
      yaw = Math.atan2(scratch.x, scratch.z);
      pitch = -Math.asin(THREE.MathUtils.clamp(scratch.y, -1, 1));
    } else if (rig.reducedMotion) {
      yaw = 0;
      pitch = 0;
    } else {
      yaw = 0.28 * Math.sin(rig.time * 0.41 + phase) * Math.sin(rig.time * 0.17 + phase * 2.3);
      pitch = 0.14 * Math.sin(rig.time * 0.33 + phase * 1.7);
    }
    yaw = THREE.MathUtils.clamp(yaw, -MAX_EYE_TURN, MAX_EYE_TURN);
    pitch = THREE.MathUtils.clamp(pitch, -maxPitch, maxPitch);
    const rate = rig.tracking ? 12 : 3;
    look.current.yaw = THREE.MathUtils.damp(look.current.yaw, yaw, rate, dt);
    look.current.pitch = THREE.MathUtils.damp(look.current.pitch, pitch, rate, dt);
    ball.current.rotation.set(look.current.pitch, look.current.yaw, 0, "YXZ");
  });

  return (
    <group ref={socket}>
      <group ref={ball}>
        <mesh geometry={geometries.sclera} material={materials.sclera} />
        <mesh geometry={geometries.iris} material={materials.body} />
        <mesh geometry={geometries.pupil} material={materials.pupil} />
      </group>
      {catchlight ? (
        <mesh
          geometry={geometries.catchlight}
          material={materials.catchlight}
          position={CATCHLIGHT_DIR.clone().multiplyScalar(radius * 1.006)}
          quaternion={new THREE.Quaternion().setFromUnitVectors(FORWARD_Z, CATCHLIGHT_DIR)}
        />
      ) : null}
      <group ref={upperLid}>
        <mesh geometry={geometries.upper} material={materials.body} />
        <mesh geometry={geometries.upperRim} material={materials.body} />
      </group>
      <group ref={lowerLid}>
        <mesh geometry={geometries.lower} material={materials.body} />
        <mesh geometry={geometries.lowerRim} material={materials.body} />
      </group>
    </group>
  );
}

const FORWARD = new THREE.Vector3(0, 0, 1);

/** One tentacle: a tapered tube on a Catmull-Rom curve, with an eye on a bulb at its tip. */
function Tentacle({ shape, rig, materials, index }: { shape: TentacleShape; rig: Rig; materials: Materials; index: number }) {
  const tip = useRef<THREE.Group>(null);
  const state = useMemo(() => {
    const points = shape.active.map((p) => new THREE.Vector3(...p));
    const curve = new THREE.CatmullRomCurve3(points, false, "centripetal");
    return { points, curve, tube: new TaperedTube(0.25, 0.085), tangent: new THREE.Vector3(), dir: new THREE.Vector3() };
  }, [shape]);
  useEffect(() => () => state.tube.geometry.dispose(), [state]);

  const bulb = useMemo(() => new THREE.SphereGeometry(SMALL_EYE.bulb, 40, 28), []);
  useEffect(() => () => bulb.dispose(), [bulb]);

  useFrame(() => {
    const { points, curve, tube, tangent, dir } = state;
    const t = rig.time;
    const a = rig.awake;
    const moving = !rig.reducedMotion;
    // The side of the body this tentacle grows from. The sway leans outward on both sides.
    const side = Math.sign(shape.active[3]![0]);
    for (let i = 1; i < points.length; i += 1) {
      const act = shape.active[i]!;
      const sleep = shape.idle[i]!;
      const p = points[i]!;
      p.set(
        THREE.MathUtils.lerp(sleep[0], act[0], a),
        THREE.MathUtils.lerp(sleep[1], act[1], a),
        THREE.MathUtils.lerp(sleep[2], act[2], a),
      );
      if (moving) {
        const reach = i / (points.length - 1);
        // Awake: quick wiggles with an offset phase per tentacle. Asleep: a slow, heavy sway.
        const wiggle = a * 0.1 * reach;
        const sway = (1 - a) * 0.06 * reach;
        const ph = shape.phase + i * 0.9;
        p.x += side * (Math.sin(t * 2.6 + ph) * wiggle + Math.sin(t * 0.8 + ph) * sway);
        p.y += Math.cos(t * 3.1 + ph) * wiggle * 0.8 + Math.sin(t * 0.6 + ph + 1) * sway;
        p.z += Math.sin(t * 1.9 + ph) * wiggle * 0.5;
      }
    }
    curve.updateArcLengths();
    tube.update(curve);

    if (tip.current) {
      tip.current.position.copy(points[points.length - 1]!);
      // The tip eye looks mostly at the viewer and a little along the tentacle.
      curve.getTangentAt(1, tangent);
      dir.copy(tangent).multiplyScalar(0.55).add(FORWARD).add(scratch.copy(UP).multiplyScalar(0.15)).normalize();
      tip.current.quaternion.setFromUnitVectors(FORWARD, dir);
    }
  });

  return (
    <group>
      <mesh geometry={state.tube.geometry} material={materials.body} frustumCulled={false} />
      <group ref={tip}>
        <mesh geometry={bulb} material={materials.body} />
        <group position={[0, 0, SMALL_EYE.bulb * 0.42]}>
          <Eye
            rig={rig}
            materials={materials}
            radius={SMALL_EYE.radius}
            iris={SMALL_EYE.iris}
            pupil={SMALL_EYE.pupil}
            open={SMALL_EYE.open}
            maxPitch={MAX_EYE_TURN}
            phase={index * 1.37}
          />
        </group>
      </group>
    </group>
  );
}

/** Three "z" glyphs that rise from the head, fade and repeat while the character sleeps. */
function Snore({ rig, materials }: { rig: Rig; materials: Materials }) {
  const sprites = useRef<(THREE.Sprite | null)[]>([]);
  const own = useMemo(() => [0, 1, 2].map(() => materials.z.clone()), [materials]);
  useEffect(() => () => own.forEach((m) => m.dispose()), [own]);

  useFrame(() => {
    const sleep = 1 - rig.awake;
    sprites.current.forEach((sprite, i) => {
      if (!sprite) return;
      const material = own[i]!;
      material.color.copy(materials.z.color);
      // Reduced motion: the glyphs stand still, so the state still shows.
      const phase = rig.reducedMotion ? [0.3, 0.55, 0.8][i]! : (rig.time * 0.3 + i / 3) % 1;
      sprite.position.set(0.32 + phase * 0.5 + Math.sin(phase * 7 + i) * 0.05, 1.12 + phase * 1.15, 0.5);
      const s = 0.2 + phase * 0.26;
      sprite.scale.set(s, s, s);
      const fade = rig.reducedMotion ? 1 : Math.sin(phase * Math.PI);
      material.opacity = sleep * fade * 0.95;
      sprite.visible = material.opacity > 0.01;
    });
  });

  return (
    <group>
      {own.map((material, i) => (
        <sprite
          key={i}
          material={material}
          ref={(s) => {
            sprites.current[i] = s;
          }}
        />
      ))}
    </group>
  );
}

/** The squash and stretch of the hop on waking, `t` seconds after the hop starts. */
function hopAt(t: number): { y: number; sx: number; sy: number } {
  if (t < 0.1) {
    const k = Math.sin((t / 0.1) * (Math.PI / 2));
    return { y: 0, sx: 1 + 0.07 * k, sy: 1 - 0.13 * k };
  }
  if (t < 0.48) {
    const k = (t - 0.1) / 0.38;
    const arc = Math.sin(k * Math.PI);
    const stretch = Math.cos(k * Math.PI);
    return { y: 0.4 * arc, sx: 1 - 0.04 * stretch, sy: 1 + 0.09 * stretch };
  }
  if (t < 0.8) {
    const k = (t - 0.48) / 0.32;
    const s = 0.15 * Math.sin(k * Math.PI) * (1 - k * 0.5);
    return { y: 0, sx: 1 + s * 0.55, sy: 1 - s };
  }
  return { y: 0, sx: 1, sy: 1 };
}

/* ------------------------------------------------------------------------------------------------
 * The character.
 * ---------------------------------------------------------------------------------------------- */

function Character({ id, color, state, reducedMotion, track, compact, still }: { id: string; color: Oklch; state: AgentCharacterState; reducedMotion: boolean; track: RefObject<HTMLDivElement | null>; compact: boolean; still: boolean }) {
  const materials = useMaterials();
  const camera = useThree((s) => s.camera);
  const body = useMemo(makeBodyGeometry, []);
  useEffect(() => () => body.dispose(), [body]);

  const rig = useRef<Rig>({
    awake: state === "active" ? 1 : 0,
    eyeOpen: state === "active" ? 1 : 0,
    drowsy: 0,
    target: new THREE.Vector3(),
    tracking: false,
    time: 0,
    reducedMotion,
  }).current;

  const hopRoot = useRef<THREE.Group>(null);
  const lean = useRef<THREE.Group>(null);
  const squash = useRef<THREE.Group>(null);

  // The awake color and its muted idle color, in the renderer's linear space.
  const palette = useMemo(() => {
    const rgb = oklchToSrgb(color);
    const muted = oklchToSrgb(idleColor(color));
    return {
      awake: new THREE.Color().setRGB(rgb.r, rgb.g, rgb.b, THREE.SRGBColorSpace),
      asleep: new THREE.Color().setRGB(muted.r, muted.g, muted.b, THREE.SRGBColorSpace),
    };
  }, [color]);

  // The pointer, from the whole window: the character notices a pointer before it reaches the canvas.
  const pointer = useRef({ x: 0, y: 0, present: false });
  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      pointer.current.x = e.clientX;
      pointer.current.y = e.clientY;
      pointer.current.present = true;
    };
    const onLeave = (e: PointerEvent) => {
      if (!e.relatedTarget) pointer.current.present = false;
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    document.addEventListener("pointerout", onLeave);
    return () => {
      window.removeEventListener("pointermove", onMove);
      document.removeEventListener("pointerout", onLeave);
    };
  }, []);

  // Wake-up hop and blinks.
  const motion = useRef({ hopStart: -1, nextBlink: 2.5, blinkStart: -1, wasActive: state === "active", leanX: 0, leanY: 0 });
  const raycaster = useMemo(() => new THREE.Raycaster(), []);
  const lookPlane = useMemo(() => new THREE.Plane(new THREE.Vector3(0, 0, 1), -3), []);
  const ndc = useMemo(() => new THREE.Vector2(), []);

  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.1);
    const m = motion.current;
    rig.time += dt;
    rig.reducedMotion = reducedMotion;
    const t = rig.time;
    const active = state === "active";

    if (active && !m.wasActive && !reducedMotion) m.hopStart = t;
    m.wasActive = active;

    rig.awake = THREE.MathUtils.damp(rig.awake, active ? 1 : 0, WAKE_RATE, dt);
    if (Math.abs(rig.awake - (active ? 1 : 0)) < 0.001) rig.awake = active ? 1 : 0;

    // Color: from the muted color to the agent color as the character wakes.
    materials.body.color.lerpColors(palette.asleep, palette.awake, rig.awake);
    materials.z.color.copy(palette.asleep);

    // Blink every 2.5 to 6 seconds while awake. A blink takes 160 ms.
    let blink = 0;
    if (active && !still) {
      if (t >= m.nextBlink && m.blinkStart < 0) m.blinkStart = t;
      if (m.blinkStart >= 0) {
        const k = (t - m.blinkStart) / 0.16;
        if (k >= 1) {
          m.blinkStart = -1;
          m.nextBlink = t + 2.5 + Math.random() * 3.5;
        } else blink = Math.sin(k * Math.PI);
      }
    }
    rig.eyeOpen = rig.awake * (1 - blink);

    // Pointer tracking.
    // The box of this character, not the shared canvas, which covers the whole window.
    const rect = track.current?.getBoundingClientRect();
    const p = pointer.current;
    let near = false;
    if (p.present && rect && rect.width > 0) {
      near = compact ? isNearestCompact(id, p.x, p.y, COMPACT_TRACK_RADIUS_PX) : distanceToBox(rect, p.x, p.y) <= TRACK_RADIUS_PX;
      if (near) {
        ndc.set(((p.x - rect.left) / rect.width) * 2 - 1, -((p.y - rect.top) / rect.height) * 2 + 1);
        raycaster.setFromCamera(ndc, camera);
        near = raycaster.ray.intersectPlane(lookPlane, rig.target) !== null;
      }
    }
    rig.tracking = near;
    rig.drowsy = THREE.MathUtils.damp(rig.drowsy, near && !active ? 1 : 0, near ? 1.5 : 4, dt);

    // The body leans a little toward the pointer.
    const leanX = near ? THREE.MathUtils.clamp(ndc.x, -1.5, 1.5) : 0;
    const leanY = near ? THREE.MathUtils.clamp(ndc.y, -1.5, 1.5) : 0;
    m.leanX = THREE.MathUtils.damp(m.leanX, leanX, 4, dt);
    m.leanY = THREE.MathUtils.damp(m.leanY, leanY, 4, dt);
    if (lean.current) {
      lean.current.rotation.set(-m.leanY * 0.06, m.leanX * 0.16, -m.leanX * 0.05 * rig.awake);
    }

    // Hop on waking, and breathing.
    let hop = { y: 0, sx: 1, sy: 1 };
    if (m.hopStart >= 0) {
      const ht = t - m.hopStart;
      if (ht > 0.8) m.hopStart = -1;
      else hop = hopAt(ht);
    }
    const breath = reducedMotion
      ? 0
      : THREE.MathUtils.lerp(0.03 * Math.sin(t * 1.3), 0.012 * Math.sin(t * 2.4), rig.awake);
    if (hopRoot.current) hopRoot.current.position.y = hop.y;
    if (squash.current) squash.current.scale.set(hop.sx * (1 - breath * 0.4), hop.sy * (1 + breath), hop.sx * (1 - breath * 0.4));
  });

  return (
    <group ref={hopRoot}>
      <group ref={lean} position={[0, FLOOR_Y, 0]}>
        <group ref={squash}>
          <group position={[0, -FLOOR_Y, 0]}>
            <mesh geometry={body} material={materials.body} />
            <group position={BIG_EYE_POSITION} scale={BIG_EYE_SCALE}>
              <Eye
                rig={rig}
                materials={materials}
                radius={BIG_EYE.radius}
                iris={BIG_EYE.iris}
                pupil={BIG_EYE.pupil}
                open={BIG_EYE.open}
                maxPitch={BIG_EYE.open * 0.6}
                phase={0.4}
                canBeDrowsy
                catchlight
              />
            </group>
            {TENTACLES.map((shape, i) => (
              <Tentacle key={i} index={i} shape={shape} rig={rig} materials={materials} />
            ))}
            <Snore rig={rig} materials={materials} />
          </group>
        </group>
      </group>
    </group>
  );
}

/* ------------------------------------------------------------------------------------------------
 * The studio light. One environment map for every character on the page.
 * ---------------------------------------------------------------------------------------------- */

/** One soft area light: a bright card that faces the middle of the scene. */
function addLight(scene: THREE.Scene, form: "rect" | "ring", intensity: number, position: Vec3, scale: Vec3) {
  const geometry = form === "ring" ? new THREE.RingGeometry(0.5, 1, 64) : new THREE.PlaneGeometry(1, 1);
  const material = new THREE.MeshBasicMaterial({ color: new THREE.Color(intensity, intensity, intensity), side: THREE.DoubleSide, toneMapped: false });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(...position);
  mesh.scale.set(...scale);
  mesh.lookAt(0, 0, 0);
  scene.add(mesh);
}

/** The studio of soft area lights, made once per renderer as a prefiltered map. It needs no network. */
function useStudioMap(): THREE.Texture {
  const gl = useThree((s) => s.gl);
  const map = useMemo(() => {
    const scene = new THREE.Scene();
    addLight(scene, "rect", 2.2, [0, 6, 3], [10, 5, 1]);
    addLight(scene, "rect", 1.6, [-6, 2, 4], [3, 8, 1]);
    addLight(scene, "rect", 0.8, [6, 1, 3], [3, 8, 1]);
    addLight(scene, "ring", 2.4, [4, 3, -6], [3, 3, 3]);
    addLight(scene, "rect", 0.35, [0, -5, 2], [12, 12, 1]);
    const generator = new THREE.PMREMGenerator(gl);
    const target = generator.fromScene(scene, 0, 0.1, 50, { size: 256 });
    generator.dispose();
    scene.traverse((node) => {
      if (node instanceof THREE.Mesh) {
        node.geometry.dispose();
        (node.material as THREE.Material).dispose();
      }
    });
    return target;
  }, [gl]);
  useEffect(() => () => map.dispose(), [map]);
  return map.texture;
}

const StudioContext = createContext<THREE.Texture | null>(null);

/* ------------------------------------------------------------------------------------------------
 * One view per character, inside the shared canvas.
 * ---------------------------------------------------------------------------------------------- */

/**
 * Camera framing. An icon has no room for the floor and the air above the head, so the compact framing comes
 * closer, looks at the body and drops the contact shadow.
 */
const FULL_FRAME = { position: [0, 2.3, 9.8] as [number, number, number], fov: 28, lookY: 0.5 };
const COMPACT_FRAME = { position: [0, 1.3, 9.8] as [number, number, number], fov: 22, lookY: 0.75 };
/** A still for the flat images: the icon's angle, pulled back until the outer eyes fit. The crop trims the rest. */
const STILL_FRAME = { position: [0, 1.3, 14] as [number, number, number], fov: 22, lookY: 0.55 };

/** The ancestors of `node` that clip their content: a scroll box, or a box with hidden overflow. */
function clippingAncestors(node: HTMLElement): HTMLElement[] {
  const list: HTMLElement[] = [];
  for (let el = node.parentElement; el && el !== document.body; el = el.parentElement) {
    const style = getComputedStyle(el);
    if (style.overflowX !== "visible" || style.overflowY !== "visible") list.push(el);
  }
  return list;
}

/**
 * The scene of one character. The drei view draws it in the box of `track`. This part narrows the draw to the part
 * of the box that a scroll box does not clip, and draws nothing where another element covers the box.
 */
function CharacterView({ entry, reducedMotion }: { entry: CharacterEntry; reducedMotion: boolean }) {
  const frame = entry.still ? STILL_FRAME : entry.compact ? COMPACT_FRAME : FULL_FRAME;
  const studio = useContext(StudioContext);
  const scene = useThree((s) => s.scene);
  const camera = useRef<THREE.PerspectiveCamera>(null);
  const clip = useRef<{ ancestors: HTMLElement[]; x: number; y: number; w: number; h: number }>({ ancestors: [], x: 0, y: 0, w: 0, h: 0 });

  useLayoutEffect(() => {
    camera.current?.lookAt(0, frame.lookY, 0);
  }, [frame.lookY]);

  useEffect(() => {
    scene.environment = studio;
  }, [scene, studio]);

  useEffect(() => {
    const host = entry.track.current;
    if (host) clip.current.ancestors = clippingAncestors(host);
  }, [entry.track]);

  // Before the view draws: find the part of the box that shows, in canvas pixels from the bottom left.
  useFrame((state) => {
    const host = entry.track.current;
    const c = clip.current;
    c.w = 0;
    c.h = 0;
    if (!host) return;
    // Inside the view, `state.size` is the size of the box. The canvas element gives the size of the window.
    const canvas = state.gl.domElement;
    const box = host.getBoundingClientRect();
    let left = Math.max(box.left, 0);
    let top = Math.max(box.top, 0);
    let right = Math.min(box.right, canvas.clientWidth);
    let bottom = Math.min(box.bottom, canvas.clientHeight);
    for (const ancestor of c.ancestors) {
      const r = ancestor.getBoundingClientRect();
      left = Math.max(left, r.left);
      top = Math.max(top, r.top);
      right = Math.min(right, r.right);
      bottom = Math.min(bottom, r.bottom);
    }
    if (right - left < 1 || bottom - top < 1) return;
    // Sample the middle and four points near the corners of the part that shows. A bar across the whole width, such
    // as a sticky page header, clips the draw at its edge. Any other cover, such as a menu or a dialog, stops the draw.
    for (let pass = 0; pass < 2; pass += 1) {
      const ix = (right - left) * 0.2;
      const iy = (bottom - top) * 0.2;
      const points: [number, number][] = [
        [left + ix, top + iy],
        [right - ix, top + iy],
        [left + ix, bottom - iy],
        [right - ix, bottom - iy],
        [(left + right) / 2, (top + bottom) / 2],
      ];
      let changed = false;
      for (const [x, y] of points) {
        const cover = document.elementFromPoint(x, y);
        if (cover !== null && (cover === host || host.contains(cover))) continue;
        if (cover === null || pass === 1) return;
        // The point can hit a child of the bar. Climb to the first box that spans the width, short of a box that holds `host`.
        let bar: Element | null = cover;
        let r = bar.getBoundingClientRect();
        while (bar && !bar.contains(host) && (r.left > left || r.right < right)) {
          bar = bar.parentElement;
          if (bar) r = bar.getBoundingClientRect();
        }
        if (!bar || bar.contains(host)) return;
        if (r.top <= top && r.bottom < bottom) top = Math.max(top, r.bottom);
        else if (r.bottom >= bottom && r.top > top) bottom = Math.min(bottom, r.top);
        else return;
        changed = true;
        if (bottom - top < 1) return;
      }
      if (!changed) break;
    }
    c.x = left;
    c.y = canvas.clientHeight - bottom;
    c.w = right - left;
    c.h = bottom - top;
  });

  // The view sets the scissor to the whole box, then draws. Narrow it here, as the draw starts.
  useEffect(() => {
    const previous = scene.onBeforeRender;
    scene.onBeforeRender = (renderer, _scene, _camera, target) => {
      if (target) return;
      const c = clip.current;
      renderer.setScissor(c.x, c.y, c.w, c.h);
    };
    return () => {
      scene.onBeforeRender = previous;
    };
  }, [scene]);

  return (
    <>
      <PerspectiveCamera ref={camera} makeDefault position={frame.position} fov={frame.fov} near={0.1} far={50} />
      <directionalLight position={[-3, 5, 5]} intensity={1.5} color={[1, 0.97, 0.93]} />
      <directionalLight position={[4, 1.5, 4]} intensity={0.45} color={[0.93, 0.96, 1]} />
      <directionalLight position={[1.5, 3, -5]} intensity={2.2} />
      <Character id={entry.id} color={entry.color} state={entry.state} reducedMotion={reducedMotion || entry.still === true} track={entry.track} compact={entry.compact} still={entry.still === true} />
      {entry.compact || entry.still ? null : <ContactShadows position={[0, FLOOR_Y - 0.01, 0]} opacity={0.42} scale={5.5} blur={2.6} far={2.2} resolution={256} />}
    </>
  );
}

/** Clears the whole canvas at the start of each frame, before the views draw. A view that stops drawing leaves no trace. */
function ClearEachFrame() {
  useFrame(({ gl }) => {
    gl.setScissorTest(false);
    gl.clear(true, true, true);
  }, 1);
  return null;
}

function Views({ characters, reducedMotion }: { characters: readonly CharacterEntry[]; reducedMotion: boolean }) {
  const studio = useStudioMap();
  return (
    <StudioContext.Provider value={studio}>
      <ClearEachFrame />
      {characters.map((entry) => (
        <View key={entry.id} track={entry.track as RefObject<HTMLElement>} index={2}>
          <CharacterView entry={entry} reducedMotion={reducedMotion} />
        </View>
      ))}
    </StudioContext.Provider>
  );
}

/**
 * The one WebGL canvas for every character on the page. It covers the window, takes no pointer events and sits over
 * the page. Each character draws in its own box through a drei view, so a page with many agents stays under the
 * browser limit on WebGL contexts.
 */
export default function SharedCharacterCanvas({ characters }: { characters: readonly CharacterEntry[] }) {
  const reducedMotion = usePrefersReducedMotion();
  return (
    <div aria-hidden style={{ position: "fixed", inset: 0, pointerEvents: "none", zIndex: 60 }}>
      <Canvas
        // The scene loads with ssr false, so `document` is always there. The page body is the event source, so the
        // canvas takes no pointer events away from the page.
        eventSource={document.body}
        eventPrefix="client"
        dpr={[1, 2]}
        gl={{ alpha: true, antialias: true, powerPreference: "low-power" }}
        onCreated={({ gl }) => {
          gl.toneMapping = THREE.NeutralToneMapping;
          gl.setClearColor(0x000000, 0);
        }}
        style={{ background: "transparent", pointerEvents: "none" }}
      >
        <Views characters={characters} reducedMotion={reducedMotion} />
      </Canvas>
    </div>
  );
}
