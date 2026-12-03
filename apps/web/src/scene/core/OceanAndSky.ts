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
const COAST_SDF_SIZE = 512;
const COAST_SDF_FAR = 4.0;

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
      float coastDist = texture2D(uCoastSdfTex, coastUv).r;
      float coastDamp = clamp(coastDist * 0.55, 0.18, 1.0);
      float w1 = sin(p.x * 0.34 + p.y * 0.21 + uTime * 1.15) * 0.022;
      float w2 = cos(p.x * 0.19 - p.y * 0.39 + uTime * 0.92) * 0.018;
      float w3 = sin((p.x - p.y) * 0.62 - uTime * 1.55) * 0.008;
      wave = (w1 + w2 + w3) * coastDamp;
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

  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  float valueNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  }

  float fbm(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
    for (int i = 0; i < 3; i++) {
      v += a * valueNoise(p);
      p = rot * p * 2.04;
      a *= 0.5;
    }
    return v;
  }

  float waveSurface(vec2 p, float t) {
    float h = 0.0;
    h += sin(p.x * 0.95 + p.y * 0.62 + t * 1.35) * 0.30;
    h += sin(p.x * -0.58 + p.y * 1.18 + t * 1.05) * 0.25;
    h += sin(p.x * 1.85 - p.y * 1.42 - t * 1.85) * 0.16;
    h += (valueNoise(p * 1.35 + vec2(t * 0.24, -t * 0.19)) - 0.5) * 0.42;
    h += (valueNoise(p * 3.10 + vec2(-t * 0.36, t * 0.28)) - 0.5) * 0.22;
    return h;
  }

  void main() {
    vec2 p = vWorldPos.xz;
    float distFromCenter = length(p);

    // Single hardware-filtered float16 coastline SDF lookup (replaces 64-hex per-pixel loop with zero precision loss)
    vec2 coastUv = (p - uCoastCenter) * uCoastInvSpan + 0.5;
    float coastDist = texture2D(uCoastSdfTex, coastUv).r;

    // Radial maritime depth gradient + turquoise island shoals
    float radialShallow = 1.0 - smoothstep(uBoardRadius * 0.65, uBoardRadius * 2.35, distFromCenter);
    vec3 waterCol = mix(uDeepColor, uMidColor, clamp(radialShallow * 0.78 + 0.14, 0.0, 1.0));
    float foamMask = 0.0;

    // Evaluate shoreline shoals, caustics & surf foam only near islands (mathematically 0 beyond 1.6m)
    if (coastDist < 1.85) {
      float organicNoise = fbm(p * 0.68 + vec2(uTime * 0.05, -uTime * 0.04));
      float organicCoast = coastDist + (organicNoise - 0.5) * 0.26;

      float shoalFactor = 1.0 - smoothstep(-0.08, 1.42, organicCoast);
      float innerLagoon = 1.0 - smoothstep(-0.05, 0.46, organicCoast);

      waterCol = mix(waterCol, uShoalColor, shoalFactor * 0.88);
      waterCol = mix(waterCol, uLagoonColor, innerLagoon * 0.48);

      if (shoalFactor > 0.004 && uDetailLevel > 0.5) {
        float causticA = valueNoise(p * 2.6 + vec2(uTime * 0.42, uTime * 0.27));
        float causticB = valueNoise(p * 3.4 - vec2(uTime * 0.31, -uTime * 0.38));
        float caustics = smoothstep(0.58, 0.92, causticA * causticB * 1.9);
        waterCol += uLagoonColor * caustics * shoalFactor * 0.24;
      }

      if (organicCoast < 0.72) {
        float surfWave = sin(organicCoast * 15.0 - uTime * 2.3 + organicNoise * 4.2);
        float foamBands = smoothstep(0.52, 0.92, surfWave) * (1.0 - smoothstep(0.04, 0.68, organicCoast)) * smoothstep(-0.14, 0.02, organicCoast);
        float shoreHug = (1.0 - smoothstep(-0.04, 0.16, organicCoast)) * smoothstep(-0.18, -0.02, organicCoast);
        float foamNoise = uDetailLevel > 0.5
          ? smoothstep(0.32, 0.75, valueNoise(p * 4.5 + vec2(uTime * 0.2, -uTime * 0.16)))
          : 0.6;
        foamMask = clamp(shoreHug * (0.72 + 0.28 * foamNoise) + foamBands * (0.45 + 0.55 * foamNoise) * 0.72, 0.0, 1.0);
      }
    }

    // Ultra-fast software rasterizer fallback path (used ONLY on SwiftShader / CPU software WebGL)
    if (uDetailLevel < 0.5) {
      vec3 lowCol = mix(waterCol, uSkyHorizonColor, 0.08);
      lowCol = mix(lowCol, uFoamColor, foamMask * 0.88);
      float viewDistLow = length(cameraPosition - vWorldPos);
      float fdLow = viewDistLow * uFogDensity;
      float fogLow = 1.0 - exp(-fdLow * fdLow * 1.35);
      gl_FragColor = vec4(mix(lowCol, uFogColor, clamp(fogLow, 0.0, 1.0)), 1.0);
      return;
    }

    // Procedural perturbed surface normal (exact original crisp multi-octave ripples)
    float eps = 0.085;
    float hC = waveSurface(p, uTime);
    float hX = waveSurface(p + vec2(eps, 0.0), uTime);
    float hZ = waveSurface(p + vec2(0.0, eps), uTime);
    float rippleStrength = mix(0.24, 0.11, smoothstep(18.0, 125.0, distFromCenter));
    vec3 N = normalize(vec3((hC - hX) * rippleStrength / eps, 1.0, (hC - hZ) * rippleStrength / eps));

    vec3 viewVec = cameraPosition - vWorldPos;
    float viewDist = length(viewVec);
    vec3 V = viewVec / max(viewDist, 0.0001);
    vec3 L = normalize(uSunDir);
    vec3 H = normalize(L + V);

    // Crisp Fresnel sky reflection
    float NdotV = max(dot(N, V), 0.0);
    float fresnel = pow(1.0 - NdotV, 3.8);
    vec3 reflDir = reflect(-V, N);
    float skyGrad = smoothstep(-0.05, 0.55, reflDir.y);
    vec3 skyRefl = mix(uSkyHorizonColor, uSkyZenithColor, skyGrad);

    // Subtle sunlit subsurface scattering through wave crests
    float crestLift = smoothstep(-0.015, 0.032, vWaveHeight);
    waterCol += uLagoonColor * crestLift * 0.14 * (0.4 + 0.6 * radialShallow);

    vec3 color = mix(waterCol, skyRefl, clamp(fresnel * 0.72 + 0.06, 0.0, 0.85));

    // Warm golden sun specular glints (sharp sparkle + broad sunlit sheen)
    float NdotH = max(dot(N, H), 0.0);
    float specTight = pow(NdotH, 165.0) * 1.35;
    float specBroad = pow(NdotH, 24.0) * 0.22;
    color += uSunTint * (specTight + specBroad) * (1.0 - smoothstep(75.0, 165.0, distFromCenter) * 0.55);

    color = mix(color, uFoamColor, foamMask * 0.88);

    // Distance atmospheric marine haze seamlessly meeting sky dome horizon
    float fogFactor = 1.0 - exp(-pow(viewDist * uFogDensity, 1.72));
    color = mix(color, uFogColor, clamp(fogFactor, 0.0, 1.0));

    gl_FragColor = vec4(color, 1.0);
  }
`;

const SKY_VERTEX_SHADER = /* glsl */ `
  varying vec3 vDir;

  void main() {
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vDir = normalize(worldPos.xyz);
    vec4 clipPos = projectionMatrix * viewMatrix * worldPos;
    gl_Position = clipPos.xyww;
  }
`;

const SKY_FRAGMENT_SHADER = /* glsl */ `
  precision highp float;

  uniform float uTime;
  uniform vec3 uSunDir;
  uniform float uDetailLevel;
  uniform vec3 uHorizonColor;
  uniform vec3 uMidSkyColor;
  uniform vec3 uZenithColor;
  uniform vec3 uSunGlowColor;
  uniform vec3 uCloudColor;

  varying vec3 vDir;

  float hash21(vec2 p) {
    p = fract(p * vec2(127.1, 311.7));
    p += dot(p, p + 34.12);
    return fract(p.x * p.y);
  }

  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
      mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
  }

  float cloudFbm(vec2 p) {
    float v = 0.0;
    float a = 0.52;
    for (int i = 0; i < 4; i++) {
      v += a * noise(p);
      p = p * 2.07 + vec2(11.3, 5.7);
      a *= 0.48;
    }
    return v;
  }

  void main() {
    vec3 dir = normalize(vDir);
    float elev = clamp(dir.y, 0.0, 1.0);

    // Warm golden-peach horizon haze -> Mediterranean sky blue -> rich azure zenith
    vec3 col = mix(uHorizonColor, uMidSkyColor, smoothstep(0.0, 0.24, elev));
    col = mix(col, uZenithColor, smoothstep(0.20, 0.78, elev));

    // Warm golden glow near the sun azimuth (Sanzo Wada Naples Yellow & Sulpher Yellow)
    vec3 sunD = normalize(uSunDir);
    float sunAmt = max(dot(dir, sunD), 0.0);
    col += uSunGlowColor * pow(sunAmt, 6.0) * 0.26;
    col += uHorizonColor * pow(sunAmt, 42.0) * 0.45;
    col += uCloudColor * smoothstep(0.9985, 0.9996, sunAmt) * 0.95;

    // Soft drifting high-altitude clouds projected onto upper sky hemisphere
    if (dir.y > 0.04 && uDetailLevel > 0.5) {
      vec2 skyUv = dir.xz / (dir.y + 0.28) * 1.45;
      skyUv += vec2(uTime * 0.0085, uTime * 0.0035);
      float c = cloudFbm(skyUv * 1.4);
      float cloudMask = smoothstep(0.54, 0.80, c) * smoothstep(0.04, 0.22, dir.y) * (1.0 - smoothstep(0.62, 0.95, dir.y));
      vec3 cloudColor = mix(uCloudColor, uHorizonColor, pow(sunAmt, 3.0));
      col = mix(col, cloudColor, cloudMask * 0.58);
    }

    gl_FragColor = vec4(col, 1.0);
  }
`;

interface DriftingCloudEntry {
  mesh: THREE.Mesh;
  orbitRadius: number;
  baseAngle: number;
  angularSpeed: number;
  baseY: number;
  bobPhase: number;
}

export class OceanAndSky {
  private readonly scene: THREE.Scene;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly root = new THREE.Group();
  private readonly sunLight: THREE.DirectionalLight;
  private readonly rimLight: THREE.DirectionalLight;
  private readonly hemiLight: THREE.HemisphereLight;
  private readonly sunDirection = new THREE.Vector3(0.52, 0.72, 0.46).normalize();

  private readonly coastSdfFloat = new Float32Array(COAST_SDF_SIZE * COAST_SDF_SIZE);
  private readonly coastSdfHalf = new Uint16Array(COAST_SDF_SIZE * COAST_SDF_SIZE * 4);
  private readonly coastSdfTexture: THREE.DataTexture;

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
  private readonly cloudClusterGeos: THREE.BufferGeometry[] = [];
  private readonly cloudMaterial: THREE.MeshStandardMaterial;
  private readonly clouds: DriftingCloudEntry[] = [];

  private envRenderTarget: THREE.WebGLRenderTarget | null = null;
  private envMapWanted: boolean;
  private softwareFallback = false;
  private currentBoardRadius = 12;

  constructor(
    scene: THREE.Scene,
    renderer: THREE.WebGLRenderer,
    quality: QualityProfile,
    softwareFallback = false
  ) {
    this.scene = scene;
    this.renderer = renderer;
    this.softwareFallback = softwareFallback;
    this.oceanSubdivisions = softwareFallback ? 16 : quality.oceanSubdivisions;
    this.uDetailLevel.value = softwareFallback ? 0 : quality.shaderDetailLevel;
    this.envMapWanted = quality.envMapEnabled && !softwareFallback;
    this.root.name = "OceanAndSkyRoot";
    this.scene.add(this.root);

    // Initialize float16 coastline SDF texture to deep water (+4.0m)
    const farHalf = THREE.DataUtils.toHalfFloat(COAST_SDF_FAR);
    const oneHalf = THREE.DataUtils.toHalfFloat(1.0);
    for (let i = 0; i < COAST_SDF_SIZE * COAST_SDF_SIZE; i += 1) {
      const idx = i * 4;
      this.coastSdfHalf[idx] = farHalf;
      this.coastSdfHalf[idx + 1] = 0;
      this.coastSdfHalf[idx + 2] = 0;
      this.coastSdfHalf[idx + 3] = oneHalf;
    }
    this.coastSdfTexture = new THREE.DataTexture(
      this.coastSdfHalf,
      COAST_SDF_SIZE,
      COAST_SDF_SIZE,
      THREE.RGBAFormat,
      THREE.HalfFloatType
    );
    this.coastSdfTexture.wrapS = THREE.ClampToEdgeWrapping;
    this.coastSdfTexture.wrapT = THREE.ClampToEdgeWrapping;
    this.coastSdfTexture.minFilter = THREE.LinearFilter;
    this.coastSdfTexture.magFilter = THREE.LinearFilter;
    this.coastSdfTexture.generateMipmaps = false;
    this.coastSdfTexture.needsUpdate = true;

    // Subtle Wada Light Glaucous Blue horizon fog matching docs/color-ci.md
    this.scene.fog = new THREE.FogExp2(WADA.lightGlaucousBlue.num, 0.0036);

    // Warm sunlit Wada Sulpher Yellow key light
    this.sunLight = new THREE.DirectionalLight(WADA.sulpherYellow.num, 2.45);
    this.sunLight.castShadow = quality.shadowsEnabled;
    this.sunLight.shadow.mapSize.set(quality.shadowMapSize, quality.shadowMapSize);
    this.sunLight.shadow.bias = -0.00045;
    this.sunLight.shadow.normalBias = 0.028;
    this.sunLight.shadow.radius = quality.softShadows ? 2.5 : 1.0;
    this.root.add(this.sunLight);
    this.root.add(this.sunLight.target);

    // Cool maritime sky-to-water bounce hemisphere light (Pale King's Blue / Dark Medici Blue)
    this.hemiLight = new THREE.HemisphereLight(
      WADA.paleKingsBlue.num,
      WADA.darkMediciBlue.num,
      softwareFallback ? 1.32 : 0.98
    );
    this.root.add(this.hemiLight);

    // Warm Naples Yellow opposite rim fill so architecture & pines stay luminous
    this.rimLight = new THREE.DirectionalLight(
      WADA.naplesYellow.num,
      softwareFallback ? 0.74 : 0.56
    );
    this.rimLight.position.set(-22, 16, -20);
    this.root.add(this.rimLight);

    if (quality.envMapEnabled && !softwareFallback) {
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
    const skyGeo = new THREE.SphereGeometry(SKY_RADIUS, 32, 20);
    this.skyMesh = new THREE.Mesh(skyGeo, this.skyMaterial);
    // Render sky LAST among opaques at NDC z=1.0 so Early-Z skips ~92% of pixels covered by ocean & islands
    this.skyMesh.renderOrder = 2;
    this.skyMesh.matrixAutoUpdate = false;
    this.skyMesh.updateMatrix();
    this.root.add(this.skyMesh);

    // Soft sculptural high-altitude drifting 3D clouds (each multi-puff cluster merged to 1 mesh)
    this.cloudMaterial = new THREE.MeshStandardMaterial({
      color: WADA.white.num,
      roughness: 0.96,
      metalness: 0.0,
      transparent: true,
      opacity: 0.74,
      depthWrite: false
    });
    this.cloudsGroup.name = "DriftingSkyClouds";
    this.buildDriftingClouds();
    this.cloudsGroup.visible = quality.ambientParticles && !softwareFallback;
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
    if (!this.envMapWanted || this.softwareFallback) {
      return;
    }
    const pmrem = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    this.envRenderTarget = pmrem.fromScene(roomEnv, 0.04);
    this.scene.environment = this.envRenderTarget.texture;
    this.scene.environmentIntensity = 0.62;
    roomEnv.dispose();
    pmrem.dispose();
  }

  public setSoftwareFallback(enabled: boolean): void {
    this.softwareFallback = enabled;
    if (enabled) {
      this.uDetailLevel.value = 0;
      this.scene.environment = null;
      this.hemiLight.intensity = 1.32;
      this.rimLight.intensity = 0.74;
    }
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

  private buildDriftingClouds(): void {
    const basePuff = new THREE.IcosahedronGeometry(1, 1);
    const cloudCount = 12;
    const puffMat = new THREE.Matrix4();
    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    const scl = new THREE.Vector3();

    for (let i = 0; i < cloudCount; i += 1) {
      const parts: THREE.BufferGeometry[] = [];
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

        const g = basePuff.clone();
        g.applyMatrix4(puffMat);
        parts.push(g);
      }

      const mergedCluster = mergeGeometries(parts, false);
      for (const p of parts) {
        p.dispose();
      }
      if (!mergedCluster) {
        continue;
      }
      mergedCluster.computeBoundingSphere();
      this.cloudClusterGeos.push(mergedCluster);

      const orbitRadius = 56 + (i % 4) * 14;
      const baseAngle = (i / cloudCount) * Math.PI * 2 + (i % 2) * 0.22;
      const baseY = 23 + (i % 3) * 4.5;
      const angularSpeed = 0.0045 + (i % 4) * 0.0014;

      const clusterMesh = new THREE.Mesh(mergedCluster, this.cloudMaterial);
      clusterMesh.position.set(
        Math.cos(baseAngle) * orbitRadius,
        baseY,
        Math.sin(baseAngle) * orbitRadius
      );
      clusterMesh.rotation.y = -baseAngle;
      this.cloudsGroup.add(clusterMesh);

      this.clouds.push({
        mesh: clusterMesh,
        orbitRadius,
        baseAngle,
        angularSpeed,
        baseY,
        bobPhase: i * 1.37
      });
    }
    basePuff.dispose();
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
    const halfBuf = this.coastSdfHalf;
    sdf.fill(COAST_SDF_FAR);

    const farHalf = THREE.DataUtils.toHalfFloat(COAST_SDF_FAR);
    const oneHalf = THREE.DataUtils.toHalfFloat(1.0);

    if (points.length === 0) {
      this.uCoastCenter.value.set(0, 0);
      this.uCoastInvSpan.value = 1 / 36;
      for (let cell = 0; cell < sdf.length; cell += 1) {
        const bIdx = cell * 4;
        halfBuf[bIdx] = farHalf;
        halfBuf[bIdx + 1] = 0;
        halfBuf[bIdx + 2] = 0;
        halfBuf[bIdx + 3] = oneHalf;
      }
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
      Math.max(maxX - minX, maxZ - minZ) * 0.5 + hexInner + COAST_SDF_FAR + 1.0
    );
    const span = halfSpan * 2.0;
    const invSpan = 1.0 / span;
    const stepWorld = span / COAST_SDF_SIZE;
    const reach = hexInner + COAST_SDF_FAR + stepWorld * 1.5;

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
          if (d < (sdf[cell] ?? COAST_SDF_FAR)) {
            sdf[cell] = d;
          }
        }
      }
    }

    for (let cell = 0; cell < sdf.length; cell += 1) {
      const d = Math.max(-2.0, Math.min(COAST_SDF_FAR, sdf[cell] ?? COAST_SDF_FAR));
      const bIdx = cell * 4;
      halfBuf[bIdx] = THREE.DataUtils.toHalfFloat(d);
      halfBuf[bIdx + 1] = 0;
      halfBuf[bIdx + 2] = 0;
      halfBuf[bIdx + 3] = oneHalf;
    }

    this.coastSdfTexture.needsUpdate = true;
    this.updateShadowFrustum(this.currentBoardRadius);
  }

  public setQuality(quality: QualityProfile): void {
    this.uDetailLevel.value = this.softwareFallback ? 0 : quality.shaderDetailLevel;
    this.envMapWanted = quality.envMapEnabled;
    this.setShadowCasting(quality.shadowsEnabled && !this.softwareFallback);
    this.sunLight.shadow.radius = quality.softShadows ? 2.5 : 1.0;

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

    if (quality.envMapEnabled && !this.softwareFallback) {
      if (!this.envRenderTarget) {
        this.rebuildEnvironment(this.renderer);
      } else {
        this.scene.environment = this.envRenderTarget.texture;
        this.scene.environmentIntensity = 0.62;
      }
      this.hemiLight.intensity = 0.98;
      this.rimLight.intensity = 0.56;
    } else {
      this.scene.environment = null;
      this.hemiLight.intensity = 1.32;
      this.rimLight.intensity = 0.74;
    }

    const nextSubdivisions = this.softwareFallback ? 16 : quality.oceanSubdivisions;
    if (this.oceanSubdivisions !== nextSubdivisions) {
      this.oceanSubdivisions = nextSubdivisions;
      const oldGeo = this.oceanMesh.geometry;
      this.oceanMesh.geometry = this.createOceanGeometry(this.oceanSubdivisions);
      oldGeo.dispose();
    }

    this.cloudsGroup.visible = quality.ambientParticles && !this.softwareFallback;
  }

  public update(elapsedSec: number): void {
    this.uTime.value = elapsedSec;

    if (this.cloudsGroup.visible) {
      for (const cloud of this.clouds) {
        const angle = cloud.baseAngle + elapsedSec * cloud.angularSpeed;
        cloud.mesh.position.set(
          Math.cos(angle) * cloud.orbitRadius,
          cloud.baseY + Math.sin(elapsedSec * 0.28 + cloud.bobPhase) * 0.45,
          Math.sin(angle) * cloud.orbitRadius
        );
        cloud.mesh.rotation.y = -angle;
      }
    }
  }

  public dispose(): void {
    this.oceanMesh.geometry.dispose();
    this.oceanMaterial.dispose();
    this.skyMesh.geometry.dispose();
    this.skyMaterial.dispose();
    this.coastSdfTexture.dispose();
    for (const g of this.cloudClusterGeos) {
      g.dispose();
    }
    this.cloudClusterGeos.length = 0;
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
