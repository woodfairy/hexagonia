import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import {
  HEX_RADIUS,
  WATER_LEVEL_Y,
  type QualityProfile,
  type WorldPoint2D
} from "../artSpec";
import { WADA } from "../../theme/wadaPalette";

const OCEAN_EXTENT = 360;
const SKY_RADIUS = 210;
const COAST_SDF_SIZE = 256;
const COAST_SDF_MIN = -1.6;
const COAST_SDF_MAX = 2.4;
const COAST_SDF_RANGE = COAST_SDF_MAX - COAST_SDF_MIN;
const NOISE_TEX_SIZE = 128;

function sdPointyHex(dx: number, dz: number, r: number): number {
  const kx = -0.866025404;
  const ky = 0.5;
  const kz = 0.577350269;
  let px = Math.abs(dz);
  let py = Math.abs(dx);
  const dot = Math.min(kx * px + ky * py, 0.0);
  px -= 2.0 * dot * kx;
  py -= 2.0 * dot * ky;
  const clamped = Math.max(-kz * r, Math.min(kz * r, px));
  px -= clamped;
  py -= r;
  const len = Math.hypot(px, py);
  return py < 0 ? -len : py > 0 ? len : 0;
}

function hashPeriodic(ix: number, iy: number, period: number): number {
  const x = ((ix % period) + period) % period;
  const y = ((iy % period) + period) % period;
  let h = Math.imul(x + 37, 0x27d4eb2d) ^ Math.imul(y + 131, 0x165667b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

function periodicValueNoise(u: number, v: number, period: number): number {
  const x = u * period;
  const y = v * period;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3.0 - 2.0 * fx);
  const uy = fy * fy * (3.0 - 2.0 * fy);
  const a = hashPeriodic(ix, iy, period);
  const b = hashPeriodic(ix + 1, iy, period);
  const c = hashPeriodic(ix, iy + 1, period);
  const d = hashPeriodic(ix + 1, iy + 1, period);
  return a + (b - a) * ux + (c - a + (a - b - c + d) * ux) * uy;
}

/**
 * Prebakes a seamlessly tileable 128x128 RGBA procedural noise lookup texture once on startup:
 * - R: medium-scale smooth value noise (period 16)
 * - G: 3-octave FBM noise for clouds & organic coastline wobble (periods 8, 16, 32)
 * - B: finer caustic / foam lace noise (period 24)
 * - A: secondary offset value noise (period 20)
 */
function createTileableNoiseTexture(): THREE.DataTexture {
  const data = new Uint8Array(NOISE_TEX_SIZE * NOISE_TEX_SIZE * 4);
  for (let iy = 0; iy < NOISE_TEX_SIZE; iy += 1) {
    const v = (iy + 0.5) / NOISE_TEX_SIZE;
    for (let ix = 0; ix < NOISE_TEX_SIZE; ix += 1) {
      const u = (ix + 0.5) / NOISE_TEX_SIZE;
      const n1 = periodicValueNoise(u, v, 16);
      const fbm =
        0.53 * periodicValueNoise(u, v, 8) +
        0.31 * periodicValueNoise(u + 0.37, v + 0.19, 16) +
        0.16 * periodicValueNoise(u + 0.71, v + 0.53, 32);
      const caustic = periodicValueNoise(u + 0.13, v + 0.61, 24);
      const n2 = periodicValueNoise(u + 0.47, v + 0.29, 20);

      const idx = (iy * NOISE_TEX_SIZE + ix) * 4;
      data[idx] = Math.max(0, Math.min(255, Math.round(n1 * 255)));
      data[idx + 1] = Math.max(0, Math.min(255, Math.round(fbm * 255)));
      data[idx + 2] = Math.max(0, Math.min(255, Math.round(caustic * 255)));
      data[idx + 3] = Math.max(0, Math.min(255, Math.round(n2 * 255)));
    }
  }
  const tex = new THREE.DataTexture(data, NOISE_TEX_SIZE, NOISE_TEX_SIZE, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

const OCEAN_VERTEX_SHADER = /* glsl */ `
  uniform float uTime;
  uniform sampler2D uCoastSdfTex;
  uniform vec2 uCoastCenter;
  uniform float uCoastInvSpan;
  uniform float uDetailLevel;

  varying vec3 vWorldPos;
  varying float vWaveHeight;

  void main() {
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vec2 p = worldPos.xz;

    float wave = 0.0;
    if (uDetailLevel > 0.5) {
      vec2 coastUv = (p - uCoastCenter) * uCoastInvSpan + 0.5;
      float coastDist = texture2D(uCoastSdfTex, coastUv).r * ${COAST_SDF_RANGE.toFixed(1)} + (${COAST_SDF_MIN.toFixed(1)});
      float coastDamp = clamp(coastDist * 0.55, 0.18, 1.0);
      float w1 = sin(p.x * 0.34 + p.y * 0.21 + uTime * 1.15) * 0.022;
      float w2 = cos(p.x * 0.19 - p.y * 0.39 + uTime * 0.92) * 0.018;
      wave = (w1 + w2) * coastDamp;
      worldPos.y += wave;
    }

    vWorldPos = worldPos.xyz;
    vWaveHeight = wave;

    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

const OCEAN_FRAGMENT_SHADER = /* glsl */ `
  precision highp float;

  uniform float uTime;
  uniform vec3 uSunDir;
  uniform sampler2D uCoastSdfTex;
  uniform sampler2D uNoiseTex;
  uniform vec2 uCoastCenter;
  uniform float uCoastInvSpan;
  uniform float uDetailLevel;
  uniform float uBoardRadius;
  uniform vec3 uDeepColor;
  uniform vec3 uMidColor;
  uniform vec3 uShoalColor;
  uniform vec3 uLagoonColor;
  uniform vec3 uFoamColor;
  uniform vec3 uSunTint;
  uniform vec3 uSkyHorizonColor;
  uniform vec3 uSkyZenithColor;
  uniform vec3 uFogColor;
  uniform float uFogDensity;

  varying vec3 vWorldPos;
  varying float vWaveHeight;

  void main() {
    vec2 p = vWorldPos.xz;
    float distFromCenter = length(p);

    // Single hardware-interpolated coastline SDF lookup (replaces 64-hex per-pixel loop!)
    vec2 coastUv = (p - uCoastCenter) * uCoastInvSpan + 0.5;
    float coastDist = texture2D(uCoastSdfTex, coastUv).r * ${COAST_SDF_RANGE.toFixed(1)} + (${COAST_SDF_MIN.toFixed(1)});

    float radialShallow = 1.0 - smoothstep(uBoardRadius * 0.65, uBoardRadius * 2.35, distFromCenter);
    vec3 waterCol = mix(uDeepColor, uMidColor, clamp(radialShallow * 0.78 + 0.14, 0.0, 1.0));

    float foamMask = 0.0;

    // Coherent shoreline & turquoise shoal evaluation only near islands (skips ~85% of deep sea pixels!)
    if (coastDist < 1.65) {
      float organicNoise = texture2D(uNoiseTex, p * 0.0425 + vec2(uTime * 0.0031, -uTime * 0.0025)).g;
      float organicCoast = coastDist + (organicNoise - 0.5) * 0.26;

      float shoalFactor = 1.0 - smoothstep(-0.08, 1.42, organicCoast);
      float innerLagoon = 1.0 - smoothstep(-0.05, 0.46, organicCoast);

      waterCol = mix(waterCol, uShoalColor, shoalFactor * 0.88);
      waterCol = mix(waterCol, uLagoonColor, innerLagoon * 0.48);

      if (uDetailLevel > 0.5 && shoalFactor > 0.02) {
        float causticA = texture2D(uNoiseTex, p * 0.108 + vec2(uTime * 0.0175, uTime * 0.0112)).b;
        float causticB = texture2D(uNoiseTex, p * 0.142 - vec2(uTime * 0.013, -uTime * 0.0158)).a;
        float caustics = smoothstep(0.56, 0.90, causticA * causticB * 1.92);
        waterCol += uLagoonColor * caustics * shoalFactor * 0.24;
      }

      if (organicCoast < 0.72) {
        float surfWave = sin(organicCoast * 15.0 - uTime * 2.3 + organicNoise * 4.2);
        float foamBands = smoothstep(0.52, 0.92, surfWave) * (1.0 - smoothstep(0.04, 0.68, organicCoast)) * smoothstep(-0.14, 0.02, organicCoast);
        float shoreHug = (1.0 - smoothstep(-0.04, 0.16, organicCoast)) * smoothstep(-0.18, -0.02, organicCoast);
        float foamNoise = uDetailLevel > 0.5
          ? smoothstep(0.32, 0.75, texture2D(uNoiseTex, p * 0.188 + vec2(uTime * 0.0083, -uTime * 0.0067)).b)
          : 0.6;
        foamMask = clamp(shoreHug * (0.72 + 0.28 * foamNoise) + foamBands * (0.45 + 0.55 * foamNoise) * 0.72, 0.0, 1.0);
      }
    }

    // Fast low-power path for weak/integrated/software GPUs (skips per-pixel wave normals & specular chain)
    if (uDetailLevel < 0.5) {
      vec3 lowCol = mix(waterCol, uSkyHorizonColor, 0.08);
      lowCol = mix(lowCol, uFoamColor, foamMask * 0.86);
      vec3 viewVecLow = cameraPosition - vWorldPos;
      float fdLow = length(viewVecLow) * uFogDensity;
      float fogLow = 1.0 - exp(-fdLow * fdLow * 1.35);
      gl_FragColor = vec4(mix(lowCol, uFogColor, clamp(fogLow, 0.0, 1.0)), 1.0);
      return;
    }

    // Analytic directional wave surface gradient + single noise micro-ripple (replaces 3x finite-difference noise!)
    float ph1 = p.x * 0.95 + p.y * 0.62 + uTime * 1.35;
    float ph2 = p.x * -0.58 + p.y * 1.18 + uTime * 1.05;
    float c1 = cos(ph1) * 0.30;
    float c2 = cos(ph2) * 0.25;
    float dHx = c1 * 0.95 - c2 * 0.58;
    float dHz = c1 * 0.62 + c2 * 1.18;

    if (uDetailLevel > 1.5 && distFromCenter < 110.0) {
      float ph3 = p.x * 1.85 - p.y * 1.42 - uTime * 1.85;
      float c3 = cos(ph3) * 0.16;
      vec2 nSample = texture2D(uNoiseTex, p * 0.085 + vec2(uTime * 0.014, -uTime * 0.011)).ra - 0.5;
      dHx += c3 * 1.85 + nSample.x * 1.35;
      dHz += -c3 * 1.42 + nSample.y * 1.35;
    }

    float rippleStrength = mix(0.24, 0.10, smoothstep(18.0, 125.0, distFromCenter));
    vec3 N = normalize(vec3(-dHx * rippleStrength, 1.0, -dHz * rippleStrength));

    vec3 viewVec = cameraPosition - vWorldPos;
    float viewDist = length(viewVec);
    vec3 V = viewVec / max(viewDist, 0.001);
    vec3 L = uSunDir;
    vec3 H = normalize(L + V);

    // Crisp Schlick-style Fresnel sky reflection (avoids expensive fractional pow)
    float oneMinusNdotV = 1.0 - max(dot(N, V), 0.0);
    float o2 = oneMinusNdotV * oneMinusNdotV;
    float fresnel = o2 * o2;
    vec3 reflDir = reflect(-V, N);
    float skyGrad = smoothstep(-0.05, 0.55, reflDir.y);
    vec3 skyRefl = mix(uSkyHorizonColor, uSkyZenithColor, skyGrad);

    float crestLift = smoothstep(-0.015, 0.032, vWaveHeight);
    waterCol += uLagoonColor * crestLift * 0.14 * (0.4 + 0.6 * radialShallow);

    vec3 color = mix(waterCol, skyRefl, clamp(fresnel * 0.72 + 0.06, 0.0, 0.85));

    // Warm golden sun specular glints using fast squared-chain powers
    float NdotH = max(dot(N, H), 0.0);
    float nh2 = NdotH * NdotH;
    float nh4 = nh2 * nh2;
    float nh8 = nh4 * nh4;
    float nh16 = nh8 * nh8;
    float nh24 = nh16 * nh8;
    float nh64 = nh16 * nh16 * nh16 * nh16;
    float specTight = nh64 * nh64 * nh24 * 1.35;
    float specBroad = nh24 * 0.22;
    color += uSunTint * (specTight + specBroad) * (1.0 - smoothstep(75.0, 165.0, distFromCenter) * 0.55);

    color = mix(color, uFoamColor, foamMask * 0.88);

    // Fast quadratic-exponential horizon haze matching THREE.FogExp2
    float fd = viewDist * uFogDensity;
    float fogFactor = 1.0 - exp(-fd * fd * 1.35);
    color = mix(color, uFogColor, clamp(fogFactor, 0.0, 1.0));

    gl_FragColor = vec4(color, 1.0);
  }
`;

const SKY_VERTEX_SHADER = /* glsl */ `
  varying vec3 vDir;

  void main() {
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vDir = worldPos.xyz;
    vec4 clipPos = projectionMatrix * viewMatrix * worldPos;
    gl_Position = clipPos.xyww;
  }
`;

const SKY_FRAGMENT_SHADER = /* glsl */ `
  precision mediump float;

  uniform float uTime;
  uniform vec3 uSunDir;
  uniform sampler2D uNoiseTex;
  uniform float uDetailLevel;
  uniform vec3 uHorizonColor;
  uniform vec3 uMidSkyColor;
  uniform vec3 uZenithColor;
  uniform vec3 uSunGlowColor;
  uniform vec3 uCloudColor;

  varying vec3 vDir;

  void main() {
    vec3 dir = normalize(vDir);
    float elev = clamp(dir.y, 0.0, 1.0);

    vec3 col = mix(uHorizonColor, uMidSkyColor, smoothstep(0.0, 0.24, elev));
    col = mix(col, uZenithColor, smoothstep(0.20, 0.78, elev));

    float sunAmt = max(dot(dir, uSunDir), 0.0);
    float s2 = sunAmt * sunAmt;
    float s6 = s2 * s2 * s2;
    float s36 = s6 * s6 * s6 * s6 * s6 * s6;
    col += uSunGlowColor * s6 * 0.26;
    col += uHorizonColor * (s36 * s6) * 0.45;
    col += uCloudColor * smoothstep(0.9985, 0.9996, sunAmt) * 0.95;

    if (dir.y > 0.04 && uDetailLevel > 0.5) {
      vec2 skyUv = dir.xz / (dir.y + 0.28) * 0.175 + vec2(uTime * 0.0011, uTime * 0.00045);
      float c = texture2D(uNoiseTex, skyUv).g * 0.72 + texture2D(uNoiseTex, skyUv * 2.13 + vec2(0.31, 0.17)).r * 0.28;
      float cloudMask = smoothstep(0.53, 0.79, c) * smoothstep(0.04, 0.22, dir.y) * (1.0 - smoothstep(0.62, 0.95, dir.y));
      vec3 cloudColor = mix(uCloudColor, uHorizonColor, s2 * sunAmt);
      col = mix(col, cloudColor, cloudMask * 0.58);
    }

    gl_FragColor = vec4(col, 1.0);
  }
`;

export class OceanAndSky {
  private readonly scene: THREE.Scene;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly root = new THREE.Group();
  private readonly sunLight: THREE.DirectionalLight;
  private readonly rimLight: THREE.DirectionalLight;
  private readonly hemiLight: THREE.HemisphereLight;
  private readonly sunDirection = new THREE.Vector3(0.52, 0.72, 0.46).normalize();

  private readonly coastSdfFloat = new Float32Array(COAST_SDF_SIZE * COAST_SDF_SIZE);
  private readonly coastSdfBytes = new Uint8Array(COAST_SDF_SIZE * COAST_SDF_SIZE * 4);
  private readonly coastSdfTexture: THREE.DataTexture;
  private readonly noiseTexture: THREE.DataTexture;

  private readonly uTime: THREE.IUniform<number> = { value: 0 };
  private readonly uSunDir: THREE.IUniform<THREE.Vector3> = { value: this.sunDirection.clone() };
  private readonly uCoastCenter: THREE.IUniform<THREE.Vector2> = { value: new THREE.Vector2(0, 0) };
  private readonly uCoastInvSpan: THREE.IUniform<number> = { value: 1 / 36 };
  private readonly uDetailLevel: THREE.IUniform<number> = { value: 2 };
  private readonly uBoardRadius: THREE.IUniform<number> = { value: 12.0 };

  private readonly oceanMaterial: THREE.ShaderMaterial;
  private oceanMesh: THREE.Mesh;
  private oceanSubdivisions: number;

  private readonly skyMaterial: THREE.ShaderMaterial;
  private readonly skyMesh: THREE.Mesh;

  private readonly cloudsGroup = new THREE.Group();
  private mergedCloudsGeo: THREE.BufferGeometry | null = null;
  private readonly cloudMaterial: THREE.MeshLambertMaterial;

  private envRenderTarget: THREE.WebGLRenderTarget | null = null;
  private envMapWanted: boolean;
  private envMapActive = false;
  private currentBoardRadius = 12;

  constructor(scene: THREE.Scene, renderer: THREE.WebGLRenderer, quality: QualityProfile) {
    this.scene = scene;
    this.renderer = renderer;
    this.oceanSubdivisions = quality.oceanSubdivisions;
    this.uDetailLevel.value = quality.shaderDetailLevel;
    this.envMapWanted = quality.envMapEnabled;
    this.root.name = "OceanAndSkyRoot";
    this.scene.add(this.root);

    // Initialize coastline SDF to deep water (255 = +2.4m)
    this.coastSdfBytes.fill(255);
    this.coastSdfTexture = new THREE.DataTexture(
      this.coastSdfBytes,
      COAST_SDF_SIZE,
      COAST_SDF_SIZE,
      THREE.RGBAFormat
    );
    this.coastSdfTexture.wrapS = THREE.ClampToEdgeWrapping;
    this.coastSdfTexture.wrapT = THREE.ClampToEdgeWrapping;
    this.coastSdfTexture.minFilter = THREE.LinearFilter;
    this.coastSdfTexture.magFilter = THREE.LinearFilter;
    this.coastSdfTexture.generateMipmaps = false;
    this.coastSdfTexture.needsUpdate = true;

    this.noiseTexture = createTileableNoiseTexture();

    // Subtle Wada Light Glaucous Blue horizon fog matching docs/color-ci.md
    this.scene.fog = new THREE.FogExp2(WADA.lightGlaucousBlue.num, 0.0036);

    // Warm sunlit Wada Sulpher Yellow key light
    this.sunLight = new THREE.DirectionalLight(WADA.sulpherYellow.num, 2.45);
    this.sunLight.castShadow = quality.shadowsEnabled;
    this.sunLight.shadow.mapSize.set(quality.shadowMapSize, quality.shadowMapSize);
    this.sunLight.shadow.bias = -0.00045;
    this.sunLight.shadow.normalBias = 0.028;
    this.sunLight.shadow.radius = quality.softShadows ? 2.2 : 1.0;
    this.root.add(this.sunLight);
    this.root.add(this.sunLight.target);

    // Cool maritime sky-to-water bounce hemisphere light (boosted slightly when PMREM envMap is off on low tier)
    this.hemiLight = new THREE.HemisphereLight(
      WADA.paleKingsBlue.num,
      WADA.darkMediciBlue.num,
      quality.envMapEnabled ? 0.98 : 1.32
    );
    this.root.add(this.hemiLight);

    // Warm Naples Yellow opposite rim fill so architecture & pines stay luminous
    this.rimLight = new THREE.DirectionalLight(
      WADA.naplesYellow.num,
      quality.envMapEnabled ? 0.56 : 0.74
    );
    this.rimLight.position.set(-22, 16, -20);
    this.root.add(this.rimLight);

    if (quality.envMapEnabled) {
      this.rebuildEnvironment(renderer);
    }

    // Custom GLSL Ocean plane (Sanzo Wada Ukiyo-e Plates #182, #208, #343)
    this.oceanMaterial = new THREE.ShaderMaterial({
      vertexShader: OCEAN_VERTEX_SHADER,
      fragmentShader: OCEAN_FRAGMENT_SHADER,
      uniforms: {
        uTime: this.uTime,
        uSunDir: this.uSunDir,
        uCoastSdfTex: { value: this.coastSdfTexture },
        uNoiseTex: { value: this.noiseTexture },
        uCoastCenter: this.uCoastCenter,
        uCoastInvSpan: this.uCoastInvSpan,
        uDetailLevel: this.uDetailLevel,
        uBoardRadius: this.uBoardRadius,
        uDeepColor: { value: new THREE.Color(WADA.darkTyrianBlue.num) },
        uMidColor: { value: new THREE.Color(WADA.vandarPoelsBlue.num) },
        uShoalColor: { value: new THREE.Color(WADA.greenBlue.num) },
        uLagoonColor: { value: new THREE.Color(WADA.veniceGreen.num) },
        uFoamColor: { value: new THREE.Color(WADA.nileBlue.num) },
        uSunTint: { value: new THREE.Color(WADA.sulpherYellow.num) },
        uSkyHorizonColor: { value: new THREE.Color(WADA.sulpherYellow.num) },
        uSkyZenithColor: { value: new THREE.Color(WADA.olympicBlue.num) },
        uFogColor: { value: new THREE.Color(WADA.lightGlaucousBlue.num) },
        uFogDensity: { value: 0.0036 }
      },
      depthWrite: true
    });

    const oceanGeo = this.createOceanGeometry(this.oceanSubdivisions);
    this.oceanMesh = new THREE.Mesh(oceanGeo, this.oceanMaterial);
    this.oceanMesh.position.y = WATER_LEVEL_Y;
    this.oceanMesh.receiveShadow = false;
    // Render opaque ocean AFTER opaque board terrain (renderOrder 0) so Early-Z skips sub-island ocean pixels
    this.oceanMesh.renderOrder = 1;
    this.oceanMesh.matrixAutoUpdate = false;
    this.oceanMesh.updateMatrix();
    this.root.add(this.oceanMesh);

    // Sunlit Sky Dome (Sulpher Yellow horizon -> Pale King's Blue -> Olympic Blue zenith)
    this.skyMaterial = new THREE.ShaderMaterial({
      vertexShader: SKY_VERTEX_SHADER,
      fragmentShader: SKY_FRAGMENT_SHADER,
      uniforms: {
        uTime: this.uTime,
        uSunDir: this.uSunDir,
        uNoiseTex: { value: this.noiseTexture },
        uDetailLevel: this.uDetailLevel,
        uHorizonColor: { value: new THREE.Color(WADA.sulpherYellow.num) },
        uMidSkyColor: { value: new THREE.Color(WADA.paleKingsBlue.num) },
        uZenithColor: { value: new THREE.Color(WADA.olympicBlue.num) },
        uSunGlowColor: { value: new THREE.Color(WADA.naplesYellow.num) },
        uCloudColor: { value: new THREE.Color(WADA.white.num) }
      },
      side: THREE.BackSide,
      depthTest: true,
      depthWrite: false,
      depthFunc: THREE.LessEqualDepth
    });
    const skyGeo = new THREE.SphereGeometry(SKY_RADIUS, 24, 14);
    this.skyMesh = new THREE.Mesh(skyGeo, this.skyMaterial);
    // Render sky LAST among opaques at NDC z=1.0 so Early-Z skips 100% of land & ocean pixels
    this.skyMesh.renderOrder = 2;
    this.skyMesh.matrixAutoUpdate = false;
    this.skyMesh.updateMatrix();
    this.root.add(this.skyMesh);

    // Soft sculptural high-altitude drifting 3D clouds merged into a SINGLE draw call!
    this.cloudMaterial = new THREE.MeshLambertMaterial({
      color: WADA.white.num,
      transparent: true,
      opacity: 0.74,
      depthWrite: false
    });
    this.cloudsGroup.name = "DriftingSkyClouds";
    this.buildMergedDriftingClouds();
    this.cloudsGroup.visible = quality.ambientParticles;
    this.root.add(this.cloudsGroup);

    this.updateShadowFrustum(this.currentBoardRadius);
  }

  public rebuildEnvironment(renderer: THREE.WebGLRenderer): void {
    if (this.envRenderTarget) {
      if (this.scene.environment === this.envRenderTarget.texture) {
        this.scene.environment = null;
      }
      this.envRenderTarget.dispose();
      this.envRenderTarget = null;
    }
    if (this.sunLight?.shadow?.map) {
      this.sunLight.shadow.map.dispose();
      this.sunLight.shadow.map = null;
    }
    if (!this.envMapWanted) {
      this.envMapActive = false;
      return;
    }
    const pmrem = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    this.envRenderTarget = pmrem.fromScene(roomEnv, 0.04);
    this.scene.environment = this.envRenderTarget.texture;
    this.scene.environmentIntensity = 0.62;
    this.envMapActive = true;
    roomEnv.dispose();
    pmrem.dispose();
  }

  public setShadowCasting(enabled: boolean): void {
    this.sunLight.castShadow = enabled;
    if (!enabled && this.sunLight.shadow.map) {
      this.sunLight.shadow.map.dispose();
      this.sunLight.shadow.map = null;
    }
  }

  private createOceanGeometry(subdivisions: number): THREE.PlaneGeometry {
    const geo = new THREE.PlaneGeometry(OCEAN_EXTENT, OCEAN_EXTENT, subdivisions, subdivisions);
    geo.rotateX(-Math.PI / 2);
    return geo;
  }

  private buildMergedDriftingClouds(): void {
    const basePuff = new THREE.IcosahedronGeometry(1, 1);
    const parts: THREE.BufferGeometry[] = [];
    const cloudCount = 12;
    const clusterMat = new THREE.Matrix4();
    const puffMat = new THREE.Matrix4();
    const rotY = new THREE.Matrix4();
    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    const scl = new THREE.Vector3();

    for (let i = 0; i < cloudCount; i += 1) {
      const orbitRadius = 56 + (i % 4) * 14;
      const baseAngle = (i / cloudCount) * Math.PI * 2 + (i % 2) * 0.22;
      const baseY = 23 + (i % 3) * 4.5;

      rotY.makeRotationY(-baseAngle);
      quat.setFromRotationMatrix(rotY);
      pos.set(Math.cos(baseAngle) * orbitRadius, baseY, Math.sin(baseAngle) * orbitRadius);
      scl.set(1, 1, 1);
      clusterMat.compose(pos, quat, scl);

      const puffCount = 3 + (i % 3);
      for (let p = 0; p < puffCount; p += 1) {
        const angle = (p / puffCount) * Math.PI * 2;
        const spread = p === 0 ? 0 : 1.7 + (p % 2) * 0.9;
        pos.set(
          Math.cos(angle) * spread,
          p === 0 ? 0.35 : -0.1,
          Math.sin(angle) * spread * 0.65
        );
        quat.identity();
        scl.set(
          p === 0 ? 3.2 : 2.1 + ((i + p) % 3) * 0.45,
          p === 0 ? 1.05 : 0.72 + ((i + p) % 2) * 0.25,
          p === 0 ? 2.1 : 1.55 + (p % 2) * 0.35
        );
        puffMat.compose(pos, quat, scl);
        puffMat.premultiply(clusterMat);

        const g = basePuff.clone();
        g.applyMatrix4(puffMat);
        parts.push(g);
      }
    }
    basePuff.dispose();

    const merged = mergeGeometries(parts, false);
    for (const p of parts) {
      p.dispose();
    }
    if (merged) {
      merged.computeBoundingSphere();
      this.mergedCloudsGeo = merged;
      const cloudRingMesh = new THREE.Mesh(merged, this.cloudMaterial);
      cloudRingMesh.castShadow = false;
      cloudRingMesh.receiveShadow = false;
      this.cloudsGroup.add(cloudRingMesh);
    }
  }

  private updateShadowFrustum(boardRadius: number): void {
    const span = Math.max(10, boardRadius * 1.36);
    const sunDist = Math.max(24, boardRadius * 2.55);
    this.sunLight.position.copy(this.sunDirection).multiplyScalar(sunDist);
    this.sunLight.target.position.set(0, 0, 0);
    this.sunLight.target.updateMatrixWorld();

    const cam = this.sunLight.shadow.camera;
    cam.left = -span;
    cam.right = span;
    cam.top = span;
    cam.bottom = -span;
    cam.near = 2;
    cam.far = sunDist * 2.6 + span;
    cam.updateProjectionMatrix();

    this.rimLight.position.set(-sunDist * 0.72, sunDist * 0.48, -sunDist * 0.68);
  }

  public setLandCenters(points: WorldPoint2D[], boardRadius: number): void {
    this.currentBoardRadius = Math.max(7.5, boardRadius);
    this.uBoardRadius.value = this.currentBoardRadius;

    const hexInner = HEX_RADIUS * 0.8660254 * 0.975;
    const sdf = this.coastSdfFloat;
    const bytes = this.coastSdfBytes;
    sdf.fill(COAST_SDF_MAX);

    if (points.length === 0) {
      this.uCoastCenter.value.set(0, 0);
      this.uCoastInvSpan.value = 1 / 36;
      bytes.fill(255);
      this.coastSdfTexture.needsUpdate = true;
      this.updateShadowFrustum(this.currentBoardRadius);
      return;
    }

    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const pt of points) {
      if (pt.x < minX) minX = pt.x;
      if (pt.x > maxX) maxX = pt.x;
      if (pt.z < minZ) minZ = pt.z;
      if (pt.z > maxZ) maxZ = pt.z;
    }

    const centerX = (minX + maxX) * 0.5;
    const centerZ = (minZ + maxZ) * 0.5;
    const halfSpan = Math.max(
      9.0,
      Math.max(maxX - minX, maxZ - minZ) * 0.5 + hexInner + COAST_SDF_MAX + 1.0
    );
    const span = halfSpan * 2.0;
    const invSpan = 1.0 / span;
    const stepWorld = span / COAST_SDF_SIZE;
    const reach = hexInner + COAST_SDF_MAX + stepWorld * 1.5;

    this.uCoastCenter.value.set(centerX, centerZ);
    this.uCoastInvSpan.value = invSpan;

    for (let i = 0; i < points.length; i += 1) {
      const pt = points[i];
      if (!pt) continue;
      const uMin = (pt.x - reach - centerX) * invSpan + 0.5;
      const uMax = (pt.x + reach - centerX) * invSpan + 0.5;
      const vMin = (pt.z - reach - centerZ) * invSpan + 0.5;
      const vMax = (pt.z + reach - centerZ) * invSpan + 0.5;

      const ix0 = Math.max(1, Math.floor(uMin * COAST_SDF_SIZE));
      const ix1 = Math.min(COAST_SDF_SIZE - 2, Math.ceil(uMax * COAST_SDF_SIZE));
      const iy0 = Math.max(1, Math.floor(vMin * COAST_SDF_SIZE));
      const iy1 = Math.min(COAST_SDF_SIZE - 2, Math.ceil(vMax * COAST_SDF_SIZE));

      for (let iy = iy0; iy <= iy1; iy += 1) {
        const wz = centerZ + ((iy + 0.5) / COAST_SDF_SIZE - 0.5) * span;
        const dz = wz - pt.z;
        const rowOff = iy * COAST_SDF_SIZE;
        for (let ix = ix0; ix <= ix1; ix += 1) {
          const wx = centerX + ((ix + 0.5) / COAST_SDF_SIZE - 0.5) * span;
          const d = sdPointyHex(wx - pt.x, dz, hexInner);
          const cell = rowOff + ix;
          if (d < (sdf[cell] ?? COAST_SDF_MAX)) {
            sdf[cell] = d;
          }
        }
      }
    }

    const invRange = 255.0 / COAST_SDF_RANGE;
    for (let cell = 0; cell < sdf.length; cell += 1) {
      const d = sdf[cell] ?? COAST_SDF_MAX;
      const encoded = Math.max(0, Math.min(255, Math.round((d - COAST_SDF_MIN) * invRange)));
      const bIdx = cell * 4;
      bytes[bIdx] = encoded;
      bytes[bIdx + 1] = encoded;
      bytes[bIdx + 2] = encoded;
      bytes[bIdx + 3] = 255;
    }

    this.coastSdfTexture.needsUpdate = true;
    this.updateShadowFrustum(this.currentBoardRadius);
  }

  public setQuality(quality: QualityProfile): void {
    this.uDetailLevel.value = quality.shaderDetailLevel;
    this.envMapWanted = quality.envMapEnabled;
    this.setShadowCasting(quality.shadowsEnabled);
    this.sunLight.shadow.radius = quality.softShadows ? 2.2 : 1.0;

    if (
      this.sunLight.shadow.mapSize.x !== quality.shadowMapSize ||
      this.sunLight.shadow.mapSize.y !== quality.shadowMapSize
    ) {
      this.sunLight.shadow.mapSize.set(quality.shadowMapSize, quality.shadowMapSize);
      if (this.sunLight.shadow.map) {
        this.sunLight.shadow.map.dispose();
        this.sunLight.shadow.map = null;
      }
    }

    if (quality.envMapEnabled) {
      if (!this.envRenderTarget) {
        this.rebuildEnvironment(this.renderer);
      } else {
        this.scene.environment = this.envRenderTarget.texture;
        this.scene.environmentIntensity = 0.62;
      }
      this.envMapActive = true;
      this.hemiLight.intensity = 0.98;
      this.rimLight.intensity = 0.56;
    } else {
      this.scene.environment = null;
      this.envMapActive = false;
      this.hemiLight.intensity = 1.32;
      this.rimLight.intensity = 0.74;
    }

    if (this.oceanSubdivisions !== quality.oceanSubdivisions) {
      this.oceanSubdivisions = quality.oceanSubdivisions;
      const oldGeo = this.oceanMesh.geometry;
      this.oceanMesh.geometry = this.createOceanGeometry(this.oceanSubdivisions);
      oldGeo.dispose();
    }

    this.cloudsGroup.visible = quality.ambientParticles;
  }

  public update(elapsedSec: number): void {
    const wrappedTime = elapsedSec % 7200;
    this.uTime.value = wrappedTime;

    if (this.cloudsGroup.visible) {
      this.cloudsGroup.rotation.y = wrappedTime * 0.0052;
      this.cloudsGroup.position.y = Math.sin(wrappedTime * 0.28) * 0.35;
    }
  }

  public dispose(): void {
    this.oceanMesh.geometry.dispose();
    this.oceanMaterial.dispose();
    this.skyMesh.geometry.dispose();
    this.skyMaterial.dispose();
    this.coastSdfTexture.dispose();
    this.noiseTexture.dispose();
    this.mergedCloudsGeo?.dispose();
    this.cloudMaterial.dispose();

    if (this.sunLight?.shadow?.map) {
      this.sunLight.shadow.map.dispose();
      this.sunLight.shadow.map = null;
    }

    if (this.envRenderTarget) {
      if (this.scene.environment === this.envRenderTarget.texture) {
        this.scene.environment = null;
      }
      this.envRenderTarget.dispose();
      this.envRenderTarget = null;
    }

    this.scene.remove(this.root);
  }
}
