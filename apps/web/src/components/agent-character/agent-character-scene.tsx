"use client";
/* eslint-disable react/no-unknown-property -- react-three-fiber elements take three.js props, which this rule does not know. */

import { useEffect, useMemo, useRef, useState } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { ContactShadows, Environment, Lightformer } from "@react-three/drei";
import * as THREE from "three";

import { luminanceGrey, oklchToSrgb, type Oklch } from "./colors";
import type { AgentCharacterState } from "./agent-character";

/* ------------------------------------------------------------------------------------------------
 * Tuning. Units are scene units. The body is about 2.4 wide.
 * ---------------------------------------------------------------------------------------------- */

/** The pointer tracks the character when it comes this close to the canvas, in CSS pixels. */
const TRACK_RADIUS_PX = 240;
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

/** The right-hand tentacles. The left-hand ones are mirror images. Index 0 of each list is the root in the body. */
const RIGHT_TENTACLES: readonly TentacleShape[] = [
  {
    active: [[0.3, 0.8, 0.1], [0.36, 1.32, 0.12], [0.7, 1.72, 0.16], [1.06, 1.95, 0.22]],
    idle: [[0.3, 0.8, 0.1], [0.44, 1.18, 0.2], [0.78, 1.32, 0.3], [1.02, 1.14, 0.42]],
    phase: 0,
  },
  {
    active: [[0.78, 0.52, 0.1], [1.16, 0.86, 0.12], [1.42, 1.08, 0.16], [1.72, 1.3, 0.22]],
    idle: [[0.78, 0.52, 0.1], [1.12, 0.76, 0.2], [1.44, 0.7, 0.3], [1.6, 0.46, 0.42]],
    phase: 2.1,
  },
  {
    active: [[1.04, 0.02, 0.1], [1.44, 0.08, 0.12], [1.7, 0.24, 0.16], [1.9, 0.48, 0.22]],
    idle: [[1.04, 0.02, 0.1], [1.38, 0.04, 0.2], [1.64, -0.04, 0.3], [1.76, -0.22, 0.42]],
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

function Character({ color, state, reducedMotion }: { color: Oklch; state: AgentCharacterState; reducedMotion: boolean }) {
  const materials = useMaterials();
  const { camera, gl } = useThree();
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

  // The awake color and its luminance-matched grey, in the renderer's linear space.
  const palette = useMemo(() => {
    const rgb = oklchToSrgb(color);
    const grey = luminanceGrey(rgb);
    return {
      awake: new THREE.Color().setRGB(rgb.r, rgb.g, rgb.b, THREE.SRGBColorSpace),
      asleep: new THREE.Color().setRGB(grey.r, grey.g, grey.b, THREE.SRGBColorSpace),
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

    // Color: from the grey to the agent color as the character wakes.
    materials.body.color.lerpColors(palette.asleep, palette.awake, rig.awake);
    materials.z.color.copy(palette.asleep);

    // Blink every 2.5 to 6 seconds while awake. A blink takes 160 ms.
    let blink = 0;
    if (active) {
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
    const rect = gl.domElement.getBoundingClientRect();
    const p = pointer.current;
    let near = false;
    if (p.present && rect.width > 0) {
      const dx = Math.max(rect.left - p.x, 0, p.x - rect.right);
      const dy = Math.max(rect.top - p.y, 0, p.y - rect.bottom);
      near = Math.hypot(dx, dy) <= TRACK_RADIUS_PX;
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

/** A studio of soft area lights. It is built in the scene, so it needs no network. */
function Studio() {
  return (
    <Environment resolution={256} frames={1}>
      <Lightformer form="rect" intensity={2.2} position={[0, 6, 3]} scale={[10, 5, 1]} />
      <Lightformer form="rect" intensity={1.6} position={[-6, 2, 4]} scale={[3, 8, 1]} />
      <Lightformer form="rect" intensity={0.8} position={[6, 1, 3]} scale={[3, 8, 1]} />
      <Lightformer form="ring" intensity={2.4} position={[4, 3, -6]} scale={3} />
      <Lightformer form="rect" intensity={0.35} position={[0, -5, 2]} scale={[12, 12, 1]} />
    </Environment>
  );
}

/**
 * Camera framing. An icon has no room for the floor and the air above the head, so the compact framing comes
 * closer, looks at the body and drops the contact shadow.
 */
const FULL_FRAME = { position: [0, 2.3, 9.8] as [number, number, number], fov: 28, lookY: 0.5 };
const COMPACT_FRAME = { position: [0, 1.3, 9.8] as [number, number, number], fov: 22, lookY: 0.75 };

export default function AgentCharacterScene({ color, state, compact = false }: { color: Oklch; state: AgentCharacterState; compact?: boolean }) {
  const frame = compact ? COMPACT_FRAME : FULL_FRAME;
  const reducedMotion = usePrefersReducedMotion();
  const host = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(true);

  // Draw only while the canvas is on screen.
  useEffect(() => {
    const node = host.current;
    if (!node || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(([entry]) => setVisible(Boolean(entry?.isIntersecting)), { rootMargin: "120px" });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  return (
    <div ref={host} style={{ position: "absolute", inset: 0 }}>
      <Canvas
        frameloop={visible ? "always" : "never"}
        dpr={[1, 2]}
        camera={{ position: frame.position, fov: frame.fov, near: 0.1, far: 50 }}
        gl={{ alpha: true, antialias: true, powerPreference: "low-power" }}
        onCreated={({ gl, camera }) => {
          gl.toneMapping = THREE.NeutralToneMapping;
          gl.setClearColor(0x000000, 0);
          camera.lookAt(0, frame.lookY, 0);
        }}
        style={{ background: "transparent" }}
      >
        <Studio />
        <directionalLight position={[-3, 5, 5]} intensity={1.5} color={[1, 0.97, 0.93]} />
        <directionalLight position={[4, 1.5, 4]} intensity={0.45} color={[0.93, 0.96, 1]} />
        <directionalLight position={[1.5, 3, -5]} intensity={2.2} />
        <Character color={color} state={state} reducedMotion={reducedMotion} />
        {compact ? null : <ContactShadows position={[0, FLOOR_Y - 0.01, 0]} opacity={0.42} scale={5.5} blur={2.6} far={2.2} resolution={256} />}
      </Canvas>
    </div>
  );
}
