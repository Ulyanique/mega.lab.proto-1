/**
 * Игра: бесконечный процедурный мир от первого лица.
 * Всё в ней — потребитель контрактов лаборатории:
 *  - tex/1 + material/1: детальная текстура и нормали терраина — из опубликованного материала (или из генератора шума);
 *  - part/1 → mesh/1: гигантские ISO-монументы и собираемые детали строятся тем же генератором, что и узел «ISO деталь»;
 *  - fx/1: костры, снег и дождь — те же GPU-эффекты, что в узлах.
 */
import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { createFx, type FxHandle } from "@/lab/fx";
import { disposeTemporaryGeometry, meshToGeometry, releaseMaterial, retainMaterial } from "@/lab/bridge";
import { fbm, clamp01, smoothstep } from "@/lab/noise";
import { buildPart } from "@/lab/parts";
import { makeRaster, meanLuma, normalFromHeight, toGray } from "@/lab/raster";
import type { MatData, MeshData, Raster } from "@/lab/types";
import { CHUNK, SEA, World, hash01 } from "./world";

export type Weather = "clear" | "snow" | "rain";

export interface GameOptions {
  seed: number;
  radius: number;
  weather: Weather;
  hour: number;
  timeScale: number;
}

export interface Hud {
  x: number; y: number; z: number;
  biome: string;
  hour: number;
  fps: number;
  parts: number;
  locked: boolean;
  fly: boolean;
  fires: number;
  chunks: number;
  weather: Weather;
  swimming: boolean;
}

interface Item {
  id: string;
  mesh: THREE.Mesh;
  base: number;
  taken: boolean;
}
interface Chunk {
  key: string;
  cx: number;
  cz: number;
  lod: number;
  props: boolean;
  group: THREE.Group;
  terrain: THREE.Mesh;
  items: Item[];
  colliders: { x: number; z: number; r: number }[];
  dispose: () => void;
}

const TAU = Math.PI * 2;
const LOD_SEGS = [40, 20, 10];

function paint(g: THREE.BufferGeometry, hex: string): THREE.BufferGeometry {
  const ng = g.index ? g.toNonIndexed() : g;
  const c = new THREE.Color(hex);
  const n = ng.attributes.position.count;
  const a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) a.set([c.r, c.g, c.b], i * 3);
  ng.setAttribute("color", new THREE.BufferAttribute(a, 3));
  return ng;
}

function pineGeo() {
  const parts = [
    paint(new THREE.CylinderGeometry(0.25, 0.38, 3, 6).translate(0, 1.5, 0), "#4a3524"),
    paint(new THREE.ConeGeometry(2.3, 4.6, 7).translate(0, 4.4, 0), "#2c5733"),
    paint(new THREE.ConeGeometry(1.8, 4, 7).translate(0, 6.6, 0), "#336338"),
    paint(new THREE.ConeGeometry(1.2, 3.2, 7).translate(0, 8.5, 0), "#3a6e40"),
  ];
  return mergeGeometries(parts)!;
}
function broadGeo() {
  const parts = [
    paint(new THREE.CylinderGeometry(0.3, 0.46, 3.6, 6).translate(0, 1.8, 0), "#5a4130"),
    paint(new THREE.IcosahedronGeometry(2.7, 1).scale(1, 0.85, 1).translate(0, 5.2, 0), "#5c8a3c"),
    paint(new THREE.IcosahedronGeometry(1.8, 1).translate(1.3, 6.6, 0.5), "#6a9a45"),
  ];
  return mergeGeometries(parts)!;
}
function rockGeo() {
  const g = new THREE.IcosahedronGeometry(1, 1);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const k = 0.78 + hash01(Math.round(p.getX(i) * 100), Math.round(p.getY(i) * 100), Math.round(p.getZ(i) * 100)) * 0.45;
    p.setXYZ(i, p.getX(i) * k, p.getY(i) * k * 0.75, p.getZ(i) * k);
  }
  return paint(g, "#8a8884");
}

const PALETTE = {
  sand: new THREE.Color("#cdbb8c"), wet: new THREE.Color("#7d7557"),
  dry: new THREE.Color("#9a9552"), meadow: new THREE.Color("#5f8a3a"), lush: new THREE.Color("#3a6f33"),
  taiga: new THREE.Color("#4d6b45"), rock: new THREE.Color("#7c7a77"), snow: new THREE.Color("#eef3f8"),
};

const MONO = [
  { family: 0, size: 8, length: 120, target: 26, bury: 0.3 },
  { family: 5, size: 5, bearing: 8, target: 20, bury: 0.45 },
  { family: 6, size: 5, teeth: 28, module: 5, width: 10, target: 18, bury: 0.4 },
  { family: 2, size: 9, target: 14, bury: 0.25 },
  { family: 7, size: 6, length: 70, target: 16, bury: 0.12 },
  { family: 3, size: 9, target: 24, bury: 0.4 },
  { family: 4, size: 8, length: 100, target: 20, bury: 0.3 },
  { family: 8, size: 9, target: 13, bury: 0.5 },
];

export class Game {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(72, 1, 0.1, 2000);
  private world: World;
  private opts: GameOptions;
  private chunks = new Map<string, Chunk>();
  private queue: { cx: number; cz: number; lod: number; props: boolean; d: number }[] = [];
  private lastPC = "";
  private terrainMat: THREE.MeshStandardMaterial;
  private snowU = { value: 0 };
  private sun = new THREE.DirectionalLight(0xffffff, 2);
  private hemi = new THREE.HemisphereLight(0xaaccff, 0x443322, 0.6);
  private sky: THREE.Mesh;
  private skyU: Record<string, { value: unknown }>;
  private water: THREE.Mesh;
  private waterTex: THREE.DataTexture | null = null;
  private weatherFx: FxHandle | null = null;
  private weatherKind: Weather = "clear";
  private fires: { group: THREE.Group; light: THREE.PointLight; fx: FxHandle[]; seed: number }[] = [];
  private geo = { pine: pineGeo(), broad: broadGeo(), rock: rockGeo() };
  private treeMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, flatShading: true });
  private monoMeshes = new Map<number, { geo: THREE.BufferGeometry; scale: number; size: THREE.Vector3; center: THREE.Vector3 }>();
  private itemGeos = new Map<number, { geo: THREE.BufferGeometry; k: number }>();
  private itemMat = new THREE.MeshStandardMaterial({ color: 0xffb35a, metalness: 0.85, roughness: 0.3, emissive: 0xff7a1a, emissiveIntensity: 0.55 });
  private defaultMonoMat = new THREE.MeshStandardMaterial({ color: 0x9a9da3, metalness: 0.85, roughness: 0.5 });
  private published: MatData | null = null;
  private pmrem: THREE.PMREMGenerator;
  private env: THREE.Texture;

  // игрок
  private pos = new THREE.Vector3(0, 40, 0);
  private vel = new THREE.Vector3();
  private yaw = 0.6;
  private pitch = -0.15;
  private keys = new Set<string>();
  private fly = false;
  private onGround = false;
  private swimming = false;
  private locked = false;
  private parts = 0;
  private taken = new Set<string>();
  private hour: number;
  private timeSpeedIdx = 1;
  private raf = 0;
  private last = performance.now();
  private t0 = performance.now();
  private hudT = 0;
  private fpsAcc = 0;
  private fpsN = 0;
  private fps = 60;
  private disposed = false;
  private spawned = false;

  constructor(private host: HTMLElement, opts: GameOptions, private onHud: (h: Hud) => void) {
    this.opts = { ...opts };
    this.hour = opts.hour;
    this.world = new World(opts.seed);
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(1.75, window.devicePixelRatio));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    host.appendChild(this.renderer.domElement);
    this.renderer.domElement.style.display = "block";
    this.renderer.domElement.tabIndex = 0;

    this.pmrem = new THREE.PMREMGenerator(this.renderer);
    this.env = this.pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environment = this.env;
    this.scene.environmentIntensity = 0.35;
    this.scene.fog = new THREE.Fog(0xaecbe6, 50, 300);
    this.scene.add(this.sun, this.sun.target, this.hemi);

    // небо
    this.skyU = {
      uZenith: { value: new THREE.Color() }, uHorizon: { value: new THREE.Color() },
      uSun: { value: new THREE.Vector3(0, 1, 0) }, uNight: { value: 0 }, uWarm: { value: 0 },
    };
    this.sky = new THREE.Mesh(
      new THREE.SphereGeometry(900, 32, 16),
      new THREE.ShaderMaterial({
        side: THREE.BackSide, depthWrite: false, fog: false, uniforms: this.skyU as never,
        vertexShader: "varying vec3 vD; void main(){ vD = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }",
        fragmentShader: `varying vec3 vD; uniform vec3 uZenith,uHorizon,uSun; uniform float uNight,uWarm;
          void main(){ vec3 d = normalize(vD); float t = pow(clamp(d.y,0.0,1.0), 0.55);
            vec3 c = mix(uHorizon, uZenith, t);
            float s = max(dot(d, normalize(uSun)), 0.0);
            c += vec3(1.0,0.82,0.55) * (pow(s,600.0)*3.0 + pow(s,12.0)*0.25*(0.4+uWarm));
            vec3 g = floor(d*260.0); float h = fract(sin(dot(g, vec3(12.9898,78.233,37.719)))*43758.5453);
            c += vec3(step(0.9972,h)) * uNight * smoothstep(0.02,0.3,d.y);
            if (d.y < 0.0) c = mix(c, uHorizon*0.8, clamp(-d.y*6.0,0.0,1.0));
            gl_FragColor = vec4(c,1.0); }`,
      }),
    );
    this.sky.renderOrder = -10;
    this.scene.add(this.sky);

    // терраин
    this.terrainMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0, side: THREE.DoubleSide });
    this.terrainMat.onBeforeCompile = (sh) => {
      sh.uniforms.uSnow = this.snowU;
      sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nvarying float vNy;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvNy = normal.y;");
      sh.fragmentShader = sh.fragmentShader
        .replace("#include <common>", "#include <common>\nvarying float vNy; uniform float uSnow;")
        .replace("#include <color_fragment>", "#include <color_fragment>\nfloat sn = uSnow * smoothstep(0.55, 0.9, vNy);\ndiffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.9, 0.94, 1.0), sn);");
    };
    this.setMaterial(null);

    // вода
    const wn = makeRaster(128, 128, 1);
    for (let y = 0; y < 128; y++) for (let x = 0; x < 128; x++) wn.data[y * 128 + x] = fbm((x / 128) * 8, (y / 128) * 8, { octaves: 4, seed: 7, px: 8, py: 8 });
    const nr = normalFromHeight(wn, 0.05);
    const nd = new Uint8Array(128 * 128 * 4);
    for (let i = 0; i < 128 * 128; i++) {
      nd[i * 4] = nr.data[i * 3] * 255; nd[i * 4 + 1] = nr.data[i * 3 + 1] * 255; nd[i * 4 + 2] = nr.data[i * 3 + 2] * 255; nd[i * 4 + 3] = 255;
    }
    this.waterTex = new THREE.DataTexture(nd, 128, 128, THREE.RGBAFormat);
    this.waterTex.wrapS = this.waterTex.wrapT = THREE.RepeatWrapping;
    this.waterTex.repeat.set(260, 260);
    this.waterTex.needsUpdate = true;
    this.water = new THREE.Mesh(
      new THREE.PlaneGeometry(3200, 3200).rotateX(-Math.PI / 2),
      new THREE.MeshStandardMaterial({ color: 0x1d5b7a, transparent: true, opacity: 0.82, roughness: 0.12, metalness: 0.1, normalMap: this.waterTex, normalScale: new THREE.Vector2(0.6, 0.6), envMapIntensity: 1.5 }),
    );
    this.water.position.y = SEA;
    this.scene.add(this.water);

    this.setupInput();
    this.applyOptions(true);
    this.applySky();
    this.resize();
    this.raf = requestAnimationFrame(this.loop);
  }

  /* ------------------------------ опции ------------------------------ */

  setOptions(p: Partial<GameOptions>) {
    const reseed = p.seed !== undefined && p.seed !== this.opts.seed;
    this.opts = { ...this.opts, ...p };
    if (p.hour !== undefined) this.hour = p.hour;
    if (reseed) {
      this.world = new World(this.opts.seed);
      this.clearChunks();
      this.taken.clear();
      this.spawned = false;
    }
    this.applyOptions(false);
  }

  private applyOptions(init: boolean) {
    const R = this.opts.radius;
    const fog = this.scene.fog as THREE.Fog;
    fog.near = R * CHUNK * 0.3;
    fog.far = R * CHUNK * 0.95;
    this.camera.far = Math.max(1500, R * CHUNK * 1.5);
    this.camera.updateProjectionMatrix();
    this.lastPC = "";
    if (!init || this.opts.weather !== "clear") this.setWeather(this.opts.weather);
  }

  /** Контракт material/1 → детальная текстура и нормали терраина. */
  setMaterial(m: MatData | null) {
    if (this.published !== m) {
      releaseMaterial(this.published);
      this.published = m;
      this.monoMat = m ? retainMaterial(m) : null;
    }
    let src: Raster | null = m?.albedo ?? null;
    if (!src) {
      src = makeRaster(256, 256, 1);
      for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) src.data[y * 256 + x] = 0.35 + 0.65 * fbm((x / 256) * 24, (y / 256) * 24, { octaves: 4, seed: 3, px: 24, py: 24 });
    }
    const g = toGray(src);
    const mean = meanLuma(g) || 0.5;
    const n = g.w * g.h;
    const d = new Uint8Array(n * 4);
    for (let i = 0; i < n; i++) {
      const v = Math.min(255, Math.max(0, (g.data[i] / mean) * 0.5 * 255));
      d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = v;
      d[i * 4 + 3] = 255;
    }
    const tex = new THREE.DataTexture(d, g.w, g.h, THREE.RGBAFormat);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.generateMipmaps = true;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.anisotropy = 8;
    tex.needsUpdate = true;
    const old = this.terrainMat.map;
    this.terrainMat.map = tex;
    this.terrainMat.color.setScalar(2.1);
    const heightSrc = m?.height ?? (m?.albedo ? g : src);
    const nr = m?.normal ?? normalFromHeight(heightSrc, 0.03);
    const nd = new Uint8Array(nr.w * nr.h * 4);
    for (let i = 0; i < nr.w * nr.h; i++) {
      nd[i * 4] = nr.data[i * 3] * 255; nd[i * 4 + 1] = nr.data[i * 3 + 1] * 255; nd[i * 4 + 2] = nr.data[i * 3 + 2] * 255; nd[i * 4 + 3] = 255;
    }
    const nt = new THREE.DataTexture(nd, nr.w, nr.h, THREE.RGBAFormat);
    nt.wrapS = nt.wrapT = THREE.RepeatWrapping;
    nt.generateMipmaps = true;
    nt.minFilter = THREE.LinearMipmapLinearFilter;
    nt.needsUpdate = true;
    this.terrainMat.normalMap?.dispose();
    this.terrainMat.normalMap = nt;
    this.terrainMat.normalScale.set(0.7, 0.7);
    this.terrainMat.needsUpdate = true;
    old?.dispose();
    // монументы берут материал лаборатории, если он опубликован
    for (const c of this.chunks.values()) c.group.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.userData.mono) mesh.material = this.monoMaterial();
    });
  }

  private monoMat: THREE.Material | null = null;
  private monoMaterial(): THREE.Material {
    return this.monoMat ?? this.defaultMonoMat;
  }

  /* ------------------------------ погода и время ------------------------------ */

  private setWeather(w: Weather) {
    this.weatherKind = w;
    if (this.weatherFx) {
      this.scene.remove(this.weatherFx.object);
      this.weatherFx.dispose();
      this.weatherFx = null;
    }
    if (w === "snow") this.weatherFx = createFx({ kind: "snow", intensity: 2.4, size: 38, height: 30, color: "#fff" });
    if (w === "rain") this.weatherFx = createFx({ kind: "rain", intensity: 2.2, size: 30, height: 26, color: "#9ab" });
    if (this.weatherFx) this.scene.add(this.weatherFx.object);
  }

  private applySky() {
    const h = this.hour;
    const e = Math.sin(((h - 6) / 24) * TAU);
    const sunDir = new THREE.Vector3(Math.cos(((h - 6) / 24) * TAU), e, 0.35).normalize();
    const d = smoothstep(-0.1, 0.22, e);
    const warm = Math.exp(-(e * e) / 0.018) * (e > -0.2 ? 1 : 0);
    const zen = new THREE.Color("#02040b").lerp(new THREE.Color("#3a76c2"), d).lerp(new THREE.Color("#3c3a73"), warm * 0.4);
    const hor = new THREE.Color("#0a0f1f").lerp(new THREE.Color("#b3cfe8"), d).lerp(new THREE.Color("#ff8f4f"), warm * 0.75);
    const w = this.weatherKind;
    const over = w === "clear" ? 0 : w === "snow" ? 0.6 : 0.8;
    if (over) {
      const grey = new THREE.Color(w === "snow" ? "#c9d0d8" : "#59636d").multiplyScalar(0.15 + 0.85 * d);
      zen.lerp(grey, over);
      hor.lerp(grey, over);
    }
    (this.skyU.uZenith.value as THREE.Color).copy(zen);
    (this.skyU.uHorizon.value as THREE.Color).copy(hor);
    (this.skyU.uSun.value as THREE.Vector3).copy(sunDir);
    this.skyU.uNight.value = (1 - d) * (1 - over);
    this.skyU.uWarm.value = warm;
    const underwater = this.pos.y + 1.6 < SEA;
    const fog = this.scene.fog as THREE.Fog;
    if (underwater) {
      fog.color.set("#0e3f52").multiplyScalar(0.3 + d * 0.7);
      fog.near = 0.5;
      fog.far = 45;
    } else {
      fog.color.copy(hor);
      const R = this.opts.radius * CHUNK;
      fog.near = R * (w === "clear" ? 0.3 : 0.08);
      fog.far = R * (w === "clear" ? 0.95 : w === "snow" ? 0.55 : 0.6);
    }
    this.sun.color.set("#fff2e0").lerp(new THREE.Color("#ff9a5a"), warm * 0.8);
    this.sun.intensity = Math.max(0, d * 2.8 * (1 - over * 0.6));
    this.sun.position.copy(this.pos).addScaledVector(sunDir, 300);
    this.sun.target.position.copy(this.pos);
    this.hemi.color.copy(zen).lerp(new THREE.Color("#ffffff"), 0.4);
    this.hemi.groundColor.set("#2b2a22");
    this.hemi.intensity = 0.1 + d * 0.75 + (1 - d) * 0.06;
    this.scene.environmentIntensity = 0.08 + d * 0.4;
    this.renderer.toneMappingExposure = 0.85 + (1 - d) * 0.5;
    if (this.water) (this.water.material as THREE.MeshStandardMaterial).color.set("#1d5b7a").multiplyScalar(0.25 + d * 0.75);
  }

  /* ------------------------------ ввод ------------------------------ */

  private onKey = (e: KeyboardEvent) => {
    if (!this.locked) return;
    const down = e.type === "keydown";
    if (down) this.keys.add(e.code);
    else this.keys.delete(e.code);
    if (!down) return;
    if (e.code === "KeyF") this.fly = !this.fly;
    if (e.code === "KeyE") this.placeFire();
    if (e.code === "Digit1") this.setOptions({ weather: "clear" });
    if (e.code === "Digit2") this.setOptions({ weather: "snow" });
    if (e.code === "Digit3") this.setOptions({ weather: "rain" });
    if (e.code === "KeyT") this.timeSpeedIdx = (this.timeSpeedIdx + 1) % 4;
    if (["Space", "ArrowUp", "ArrowDown"].includes(e.code)) e.preventDefault();
  };
  private onMouse = (e: MouseEvent) => {
    if (!this.locked) return;
    this.yaw -= e.movementX * 0.0022;
    this.pitch = Math.max(-1.5, Math.min(1.5, this.pitch - e.movementY * 0.0022));
  };
  private onLock = () => {
    this.locked = document.pointerLockElement === this.renderer.domElement;
    if (!this.locked) this.keys.clear();
    this.emitHud();
  };
  private onClick = () => {
    if (!this.locked) this.renderer.domElement.requestPointerLock();
  };

  private setupInput() {
    window.addEventListener("keydown", this.onKey);
    window.addEventListener("keyup", this.onKey);
    document.addEventListener("mousemove", this.onMouse);
    document.addEventListener("pointerlockchange", this.onLock);
    this.renderer.domElement.addEventListener("click", this.onClick);
  }

  requestLock() {
    this.renderer.domElement.requestPointerLock();
  }

  /* ------------------------------ чанки ------------------------------ */

  private clearChunks() {
    for (const c of this.chunks.values()) this.removeChunk(c);
    this.chunks.clear();
    this.queue = [];
    this.lastPC = "";
  }

  private removeChunk(c: Chunk) {
    this.scene.remove(c.group);
    c.dispose();
    this.chunks.delete(c.key);
  }

  private plan() {
    const pcx = Math.floor(this.pos.x / CHUNK), pcz = Math.floor(this.pos.z / CHUNK);
    const key = `${pcx},${pcz},${this.opts.radius}`;
    if (key === this.lastPC) return;
    this.lastPC = key;
    const R = this.opts.radius;
    const want = new Map<string, { cx: number; cz: number; lod: number; props: boolean; d: number }>();
    for (let dz = -R; dz <= R; dz++)
      for (let dx = -R; dx <= R; dx++) {
        const d2 = dx * dx + dz * dz;
        if (d2 > R * R + 1) continue;
        const ring = Math.max(Math.abs(dx), Math.abs(dz));
        const lod = ring <= 2 ? 0 : ring <= 4 ? 1 : 2;
        want.set(`${pcx + dx},${pcz + dz}`, { cx: pcx + dx, cz: pcz + dz, lod, props: ring <= 3, d: d2 });
      }
    for (const c of [...this.chunks.values()]) if (!want.has(c.key)) this.removeChunk(c);
    this.queue = [];
    for (const [k, w] of want) {
      const ex = this.chunks.get(k);
      if (!ex || ex.lod !== w.lod || ex.props !== w.props) this.queue.push(w);
    }
    this.queue.sort((a, b) => a.d - b.d);
  }

  private pump(budgetMs: number) {
    const t0 = performance.now();
    let built = 0;
    while (this.queue.length && (built === 0 || performance.now() - t0 < budgetMs)) {
      const w = this.queue.shift()!;
      const key = `${w.cx},${w.cz}`;
      const old = this.chunks.get(key);
      const c = this.buildChunk(w.cx, w.cz, w.lod, w.props);
      if (old) this.removeChunk(old);
      this.chunks.set(key, c);
      this.scene.add(c.group);
      built++;
    }
  }

  private biomeColor(h: number, slope: number, m: number, out: THREE.Color) {
    const P = PALETTE;
    if (h < SEA + 1.6) {
      out.copy(h < SEA - 1 ? P.wet : P.sand);
      return;
    }
    const lowland = m > 0.55 ? P.lush : m > 0.43 ? P.meadow : P.dry;
    if (h < 32) out.copy(lowland);
    else if (h < 62) out.copy(P.taiga).lerp(P.rock, smoothstep(40, 62, h) * 0.6);
    else out.copy(P.rock);
    out.lerp(P.sand, smoothstep(SEA + 1.6, SEA + 0.4, h));
    out.lerp(P.rock, smoothstep(0.45, 0.85, slope) * 0.9);
    out.lerp(P.snow, smoothstep(88, 108, h + slope * -15));
  }

  private buildChunk(cx: number, cz: number, lod: number, props: boolean): Chunk {
    const n = LOD_SEGS[lod];
    const step = CHUNK / n;
    const x0 = cx * CHUNK, z0 = cz * CHUNK;
    const m = n + 3;
    const H = new Float32Array(m * m);
    for (let j = 0; j < m; j++) for (let i = 0; i < m; i++) H[j * m + i] = this.world.height(x0 + (i - 1) * step, z0 + (j - 1) * step);
    const nv = (n + 1) * (n + 1);
    const skirt = 4 * n;
    const pos = new Float32Array((nv + skirt) * 3);
    const nor = new Float32Array((nv + skirt) * 3);
    const col = new Float32Array((nv + skirt) * 3);
    const uv = new Float32Array((nv + skirt) * 2);
    const c = new THREE.Color();
    for (let j = 0; j <= n; j++)
      for (let i = 0; i <= n; i++) {
        const k = j * (n + 1) + i;
        const hi = (j + 1) * m + (i + 1);
        const x = x0 + i * step, z = z0 + j * step, h = H[hi];
        const nx = H[hi - 1] - H[hi + 1], nz = H[hi - m] - H[hi + m], ny = 2 * step;
        const l = Math.hypot(nx, ny, nz);
        pos.set([x, h, z], k * 3);
        nor.set([nx / l, ny / l, nz / l], k * 3);
        this.biomeColor(h, 1 - ny / l, this.world.moisture(x, z), c);
        // лёгкая вариация цвета
        const v = 0.93 + 0.14 * hash01(Math.round(x * 3), Math.round(z * 3), 5);
        col.set([c.r * v, c.g * v, c.b * v], k * 3);
        uv.set([x / 7, z / 7], k * 2);
      }
    const idx: number[] = [];
    for (let j = 0; j < n; j++)
      for (let i = 0; i < n; i++) {
        const a = j * (n + 1) + i, b = a + 1, cc = a + n + 2, d = a + n + 1;
        idx.push(a, d, cc, a, cc, b);
      }
    // юбка против щелей между LOD
    const border: number[] = [];
    for (let i = 0; i <= n; i++) border.push(i);
    for (let j = 1; j <= n; j++) border.push(j * (n + 1) + n);
    for (let i = n - 1; i >= 0; i--) border.push(n * (n + 1) + i);
    for (let j = n - 1; j >= 1; j--) border.push(j * (n + 1));
    border.forEach((src, s) => {
      const k = nv + s;
      pos.set([pos[src * 3], pos[src * 3 + 1] - 7, pos[src * 3 + 2]], k * 3);
      nor.set([nor[src * 3], nor[src * 3 + 1], nor[src * 3 + 2]], k * 3);
      col.set([col[src * 3], col[src * 3 + 1], col[src * 3 + 2]], k * 3);
      uv.set([uv[src * 2], uv[src * 2 + 1]], k * 2);
    });
    for (let s = 0; s < border.length; s++) {
      const s1 = (s + 1) % border.length;
      idx.push(border[s], border[s1], nv + s1, border[s], nv + s1, nv + s);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    geo.setAttribute("normal", new THREE.BufferAttribute(nor, 3));
    geo.setAttribute("color", new THREE.BufferAttribute(col, 3));
    geo.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
    geo.setIndex(idx);
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(x0 + CHUNK / 2, 20, z0 + CHUNK / 2), CHUNK * 1.2 + 120);
    const terrain = new THREE.Mesh(geo, this.terrainMat);
    const group = new THREE.Group();
    group.add(terrain);
    const disposables: THREE.BufferGeometry[] = [geo];
    const items: Item[] = [];
    const colliders: Chunk["colliders"] = [];
    const inst: THREE.InstancedMesh[] = [];

    if (props) {
      const dummy = new THREE.Object3D();
      const pines: THREE.Matrix4[] = [], broads: THREE.Matrix4[] = [], rocks: THREE.Matrix4[] = [];
      const cell = CHUNK / 8;
      const seed = this.opts.seed;
      for (let gz = 0; gz < 8; gz++)
        for (let gx = 0; gx < 8; gx++) {
          const gi = cx * 8 + gx, gj = cz * 8 + gz;
          const px = x0 + (gx + 0.15 + hash01(gi, gj, seed + 1) * 0.7) * cell;
          const pz = z0 + (gz + 0.15 + hash01(gi, gj, seed + 2) * 0.7) * cell;
          const h = this.world.height(px, pz);
          if (h < SEA + 2) continue;
          const sl = this.world.slope(px, pz, h);
          const dens = smoothstep(0.34, 0.62, this.world.forest(px, pz)) * smoothstep(0.35, 0.55, this.world.moisture(px, pz) + 0.12) * (1 - smoothstep(55, 75, h));
          const r = hash01(gi, gj, seed + 3);
          if (sl < 0.55 && r < dens * 0.85) {
            const s = 0.75 + hash01(gi, gj, seed + 4) * 0.9;
            dummy.position.set(px, h - 0.25, pz);
            dummy.rotation.set(0, hash01(gi, gj, seed + 5) * TAU, 0);
            dummy.scale.set(s, s * (0.9 + hash01(gi, gj, seed + 6) * 0.4), s);
            dummy.updateMatrix();
            (h > 30 || this.world.moisture(px, pz) < 0.5 ? pines : broads).push(dummy.matrix.clone());
          } else if (hash01(gi, gj, seed + 7) < 0.1 + smoothstep(40, 90, h) * 0.2 && sl < 0.9) {
            const s = 0.5 + hash01(gi, gj, seed + 8) * 1.9;
            dummy.position.set(px, h + s * 0.1, pz);
            dummy.rotation.set(hash01(gi, gj, seed + 9) * 3, hash01(gi, gj, seed + 10) * TAU, 0);
            dummy.scale.set(s * 1.2, s, s);
            dummy.updateMatrix();
            rocks.push(dummy.matrix.clone());
          }
        }
      const mk = (g: THREE.BufferGeometry, list: THREE.Matrix4[], tint: boolean) => {
        if (!list.length) return;
        const im = new THREE.InstancedMesh(g, this.treeMat, list.length);
        const cc = new THREE.Color();
        list.forEach((mm, i) => {
          im.setMatrixAt(i, mm);
          if (tint) im.setColorAt(i, cc.setHSL(0, 0, 0.8 + hash01(i, cx, cz) * 0.35));
        });
        im.frustumCulled = true;
        im.computeBoundingSphere();
        group.add(im);
        inst.push(im);
      };
      mk(this.geo.pine, pines, true);
      mk(this.geo.broad, broads, true);
      mk(this.geo.rock, rocks, false);
    }

    // ISO-монумент (раз в ~15 чанков) и собираемые детали
    const mr = hash01(cx, cz, this.opts.seed + 77);
    if (mr < 0.075) {
      const mx = x0 + 12 + hash01(cx, cz, 78) * (CHUNK - 24), mz = z0 + 12 + hash01(cx, cz, 79) * (CHUNK - 24);
      const mh = this.world.height(mx, mz);
      if (mh > SEA + 2) {
        const type = Math.floor(hash01(cx, cz, 80) * MONO.length);
        const info = this.monoInfo(type);
        const spec = MONO[type];
        const mesh = new THREE.Mesh(info.geo, this.monoMaterial());
        mesh.userData.mono = true;
        mesh.scale.setScalar(info.scale);
        const upright = [0, 4, 6].includes(type);
        const flat = [3, 5].includes(type);
        mesh.rotation.set(
          upright ? 0.1 + hash01(cx, cz, 81) * 0.25 : flat ? 0.25 + hash01(cx, cz, 81) * 0.4 : Math.PI / 2 - 0.15,
          hash01(cx, cz, 82) * TAU,
          upright ? 0.08 : 0,
        );
        const half = (Math.max(info.size.x, info.size.y, info.size.z) * info.scale) / 2;
        mesh.position.set(mx, mh + half * (1 - 2 * spec.bury), mz);
        group.add(mesh);
        colliders.push({ x: mx, z: mz, r: Math.max(2, Math.max(info.size.x, info.size.z) * info.scale * 0.35) });
        // собираемые детали вокруг
        for (let k = 0; k < 3; k++) {
          const a = hash01(cx, cz, 90 + k) * TAU, rr = 7 + hash01(cx, cz, 95 + k) * 12;
          const ix = mx + Math.cos(a) * rr, iz = mz + Math.sin(a) * rr;
          const ih = this.world.height(ix, iz);
          if (ih < SEA + 0.5) continue;
          this.addItem(group, items, `${cx},${cz},${k}`, ix, ih + 1.3, iz, Math.floor(hash01(cx, cz, 99 + k) * 5));
        }
      }
    } else if (mr > 0.85) {
      const ix = x0 + hash01(cx, cz, 110) * CHUNK, iz = z0 + hash01(cx, cz, 111) * CHUNK;
      const ih = this.world.height(ix, iz);
      if (ih > SEA + 0.5) this.addItem(group, items, `${cx},${cz},s`, ix, ih + 1.3, iz, Math.floor(hash01(cx, cz, 112) * 5));
    }

    return {
      key: `${cx},${cz}`, cx, cz, lod, props, group, terrain, items, colliders,
      dispose: () => {
        disposables.forEach((g) => g.dispose());
        inst.forEach((i) => i.dispose());
      },
    };
  }

  private monoInfo(type: number) {
    let info = this.monoMeshes.get(type);
    if (!info) {
      const s = MONO[type];
      const md: MeshData = buildPart({ family: s.family, size: s.size, length: s.length ?? 40, bearing: s.bearing ?? 0, teeth: s.teeth ?? 24, module: s.module ?? 5, width: s.width ?? 8 });
      const raw = meshToGeometry(md);
      raw.computeBoundingBox();
      const size = raw.boundingBox!.getSize(new THREE.Vector3());
      const center = raw.boundingBox!.getCenter(new THREE.Vector3());
      const geo = raw.clone().translate(-center.x, -center.y, -center.z);
      disposeTemporaryGeometry(md);
      const maxDim = Math.max(size.x, size.y, size.z);
      info = { geo, scale: s.target / maxDim, size, center };
      this.monoMeshes.set(type, info);
    }
    return info;
  }

  private addItem(group: THREE.Group, items: Item[], id: string, x: number, y: number, z: number, kind: number) {
    if (this.taken.has(id)) return;
    const fam = [0, 2, 3, 5, 4][kind];
    let ic = this.itemGeos.get(kind);
    if (!ic) {
      const md = buildPart({ family: fam, size: 4, length: 20, bearing: 4, teeth: 14, module: 2, width: 6 });
      const geo = meshToGeometry(md);
      geo.computeBoundingBox();
      const sz = geo.boundingBox!.getSize(new THREE.Vector3());
      const cen = geo.boundingBox!.getCenter(new THREE.Vector3());
      ic = { geo: geo.clone().translate(-cen.x, -cen.y, -cen.z), k: 0.55 / Math.max(sz.x, sz.y, sz.z) };
      disposeTemporaryGeometry(md);
      this.itemGeos.set(kind, ic);
    }
    const mesh = new THREE.Mesh(ic.geo, this.itemMat);
    mesh.scale.setScalar(ic.k);
    mesh.position.set(x, y, z);
    group.add(mesh);
    items.push({ id, mesh, base: y, taken: false });
  }

  /* ------------------------------ костры ------------------------------ */

  private placeFire() {
    const dir = new THREE.Vector3(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    const x = this.pos.x + dir.x * 5, z = this.pos.z + dir.z * 5;
    const y = Math.max(SEA, this.world.height(x, z));
    if (this.world.height(x, z) < SEA) return;
    const group = new THREE.Group();
    group.position.set(x, y, z);
    const fx = [
      createFx({ kind: "fire", intensity: 0.7, size: 0.55, height: 2.3, color: "#f80" }),
      createFx({ kind: "sparks", intensity: 0.5, size: 1.4, height: 3.2, color: "#fa0" }),
      createFx({ kind: "smoke", intensity: 0.5, size: 0.45, height: 7, color: "#555" }),
    ];
    fx.forEach((f) => (f.object.position.y = 0.2, group.add(f.object)));
    const ring = new THREE.InstancedMesh(this.geo.rock, this.treeMat, 8);
    const d = new THREE.Object3D();
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * TAU;
      d.position.set(Math.cos(a) * 0.9, 0.08, Math.sin(a) * 0.9);
      d.scale.setScalar(0.22);
      d.rotation.y = a;
      d.updateMatrix();
      ring.setMatrixAt(i, d.matrix);
    }
    group.add(ring);
    const light = new THREE.PointLight(0xff8a3a, 40, 34, 1.6);
    light.position.y = 1.2;
    group.add(light);
    this.scene.add(group);
    this.fires.push({ group, light, fx, seed: Math.random() * 10 });
    if (this.fires.length > 10) {
      const o = this.fires.shift()!;
      this.scene.remove(o.group);
      o.fx.forEach((f) => f.dispose());
      o.light.dispose();
    }
  }

  /* ------------------------------ цикл ------------------------------ */

  resize() {
    const w = this.host.clientWidth, h = this.host.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  private loop = () => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.loop);
    const now = performance.now();
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    const t = (now - this.t0) / 1000;
    this.fpsAcc += dt;
    this.fpsN++;
    if (this.fpsAcc > 0.5) {
      this.fps = this.fpsN / this.fpsAcc;
      this.fpsAcc = 0;
      this.fpsN = 0;
    }

    if (!this.spawned) {
      this.pos.y = Math.max(SEA + 2, this.world.height(this.pos.x, this.pos.z)) + 3;
      this.spawned = true;
    }
    this.step(dt);
    this.plan();
    this.pump(this.chunks.size < 12 ? 40 : 5);

    // время суток
    const rates = [0, 0.02, 0.2, 2];
    this.hour = (this.hour + dt * rates[this.timeSpeedIdx]) % 24;
    this.opts.hour = this.hour;
    this.applySky();

    // снег на земле
    const target = this.weatherKind === "snow" ? 1 : 0;
    this.snowU.value += (target - this.snowU.value) * Math.min(1, dt * 0.25);

    // камера
    this.camera.position.copy(this.pos);
    this.camera.position.y += 1.7;
    this.camera.rotation.set(this.pitch, this.yaw, 0, "YXZ");
    this.sky.position.copy(this.camera.position);
    this.water.position.set(this.camera.position.x, SEA, this.camera.position.z);
    if (this.waterTex) this.waterTex.offset.set(this.camera.position.x / 12 + t * 0.01, -this.camera.position.z / 12 + t * 0.014);
    if (this.weatherFx) {
      this.weatherFx.object.position.set(this.camera.position.x, this.camera.position.y - (this.weatherKind === "snow" ? 12 : 10), this.camera.position.z);
      this.weatherFx.update(t);
    }
    for (const f of this.fires) {
      f.fx.forEach((x) => x.update(t));
      f.light.intensity = 36 + Math.sin(t * 17 + f.seed) * 6 + Math.sin(t * 31 + f.seed * 2) * 4;
    }
    // предметы
    for (const c of this.chunks.values()) {
      for (const it of c.items) {
        if (it.taken) continue;
        it.mesh.rotation.y = t * 1.4;
        it.mesh.position.y = it.base + Math.sin(t * 2 + it.base) * 0.15;
        const dx = it.mesh.position.x - this.pos.x, dz = it.mesh.position.z - this.pos.z, dy = it.mesh.position.y - (this.pos.y + 1);
        if (dx * dx + dz * dz + dy * dy < 6) {
          it.taken = true;
          it.mesh.visible = false;
          this.taken.add(it.id);
          this.parts++;
        }
      }
    }

    this.renderer.render(this.scene, this.camera);
    this.hudT += dt;
    if (this.hudT > 0.25) {
      this.hudT = 0;
      this.emitHud();
    }
  };

  private step(dt: number) {
    const k = this.keys;
    const fwd = (k.has("KeyW") ? 1 : 0) - (k.has("KeyS") ? 1 : 0);
    const side = (k.has("KeyD") ? 1 : 0) - (k.has("KeyA") ? 1 : 0);
    const sprint = k.has("ShiftLeft") || k.has("ShiftRight");
    const sy = Math.sin(this.yaw), cy = Math.cos(this.yaw);
    const wx = -sy * fwd + cy * side, wz = -cy * fwd - sy * side;
    const len = Math.hypot(wx, wz) || 1;
    const ground = this.world.height(this.pos.x, this.pos.z);
    this.swimming = !this.fly && ground < SEA - 0.4 && this.pos.y < SEA + 0.6;
    if (this.fly) {
      const sp = sprint ? 120 : 28;
      const ux = -Math.sin(this.yaw) * Math.cos(this.pitch), uy = Math.sin(this.pitch), uz = -Math.cos(this.yaw) * Math.cos(this.pitch);
      this.pos.x += (ux * fwd + cy * side) * sp * dt;
      this.pos.y += (uy * fwd + ((k.has("Space") ? 1 : 0) - (k.has("KeyC") ? 1 : 0)) * 0.6) * sp * dt;
      this.pos.z += (uz * fwd - sy * side) * sp * dt;
      this.vel.set(0, 0, 0);
    } else {
      const sp = this.swimming ? 3.2 : sprint ? 11 : 5.6;
      const tx = (fwd || side ? wx / len : 0) * sp, tz = (fwd || side ? wz / len : 0) * sp;
      const a = Math.min(1, dt * (this.onGround ? 12 : 3));
      this.vel.x += (tx - this.vel.x) * a;
      this.vel.z += (tz - this.vel.z) * a;
      if (this.swimming) {
        this.vel.y += ((SEA - 0.35 - this.pos.y) * 3 - this.vel.y * 2) * dt;
        if (k.has("Space")) this.vel.y += 14 * dt;
      } else {
        this.vel.y -= 26 * dt;
        if (k.has("Space") && this.onGround) {
          this.vel.y = 8.6;
          this.onGround = false;
        }
      }
      this.pos.addScaledVector(this.vel, dt);
      // коллизии с монументами
      for (const c of this.chunks.values())
        for (const co of c.colliders) {
          const dx = this.pos.x - co.x, dz = this.pos.z - co.z;
          const d = Math.hypot(dx, dz);
          if (d < co.r + 0.5) {
            const push = (co.r + 0.5 - d) / (d || 1);
            this.pos.x += dx * push;
            this.pos.z += dz * push;
          }
        }
      const gh = Math.max(this.world.height(this.pos.x, this.pos.z), this.swimming ? -999 : -999);
      if (this.pos.y <= gh) {
        this.pos.y = gh;
        this.vel.y = Math.max(0, this.vel.y);
        this.onGround = true;
      } else this.onGround = this.pos.y - gh < 0.08;
    }
  }

  private emitHud() {
    const biome = this.world.biome(this.pos.x, this.pos.z);
    this.onHud({
      x: this.pos.x, y: this.pos.y, z: this.pos.z, biome, hour: this.hour, fps: this.fps, parts: this.parts,
      locked: this.locked, fly: this.fly, fires: this.fires.length, chunks: this.chunks.size, weather: this.weatherKind, swimming: this.swimming,
    });
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    window.removeEventListener("keydown", this.onKey);
    window.removeEventListener("keyup", this.onKey);
    document.removeEventListener("mousemove", this.onMouse);
    document.removeEventListener("pointerlockchange", this.onLock);
    this.renderer.domElement.removeEventListener("click", this.onClick);
    if (document.pointerLockElement === this.renderer.domElement) document.exitPointerLock();
    this.clearChunks();
    this.fires.forEach((f) => f.fx.forEach((x) => x.dispose()));
    this.weatherFx?.dispose();
    releaseMaterial(this.published);
    this.published = null;
    this.terrainMat.map?.dispose();
    this.terrainMat.normalMap?.dispose();
    this.terrainMat.dispose();
    this.waterTex?.dispose();
    this.water.geometry.dispose();
    (this.water.material as THREE.Material).dispose();
    this.sky.geometry.dispose();
    (this.sky.material as THREE.Material).dispose();
    Object.values(this.geo).forEach((geometry) => geometry.dispose());
    for (const info of this.monoMeshes.values()) info.geo.dispose();
    for (const info of this.itemGeos.values()) info.geo.dispose();
    this.treeMat.dispose();
    this.itemMat.dispose();
    this.defaultMonoMat.dispose();
    this.pmrem.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}

void clamp01;
