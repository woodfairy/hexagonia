import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import {
  HEX_RADIUS,
  WATER_LEVEL_Y,
  type QualityProfile,
  type WorldPoint2D
} from "../artSpec";
import { WADA } from "../../theme/wadaPalette";

const MAX_LAND_CENTERS = 64;
const OCEAN_EXTENT = 360;
const SKY_RADIUS = 210;

const OCEAN_VERTEX_SHADER = /* glsl */ `
  uniform float uTime;
  uniform vec2 uLandCenters[${MAX_LAND_CENTERS}];
  uniform int uLandCount;
  uniform float uHexRadius;

  varying vec3 vWorldPos;
  varying float vWaveHeight;

  float quickCoastFactor(vec2 p) {
    float minD = 999.0;
    for (int i = 0; i < ${MAX_LAND_CENTERS}; i++) {
      if (i >= uLandCount) break;
      float d = length(p - uLandCenters[i]) - uHexRadius * 0.92;
      minD = min(minD, d);
    }
    return clamp(minD * 0.55, 0.18, 1.0);
  }

  void main() {
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vec2 p = worldPos.xz;

    float coastDamp = quickCoastFactor(p);
    float w1 = sin(p.x * 0.34 + p.y * 0.21 + uTime * 1.15) * 0.022;
    float w2 = cos(p.x * 0.19 - p.y * 0.39 + uTime * 0.92) * 0.018;
    float w3 = sin((p.x - p.y) * 0.62 - uTime * 1.55) * 0.008;
    float wave = (w1 + w2 + w3) * coastDamp;

    worldPos.y += wave;
    vWorldPos = worldPos.xyz;
    vWaveHeight = wave;

    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

const OCEAN_FRAGMENT_SHADER = /* glsl */ `
  precision highp float;

  uniform float uTime;
  uniform vec3 uSunDir;
  uniform vec2 uLandCenters[${MAX_LAND_CENTERS}];
  uniform int uLandCount;
  uniform float uBoardRadius;
  uniform float uHexRadius;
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

  // Pointy-top hexagon signed distance in XZ (tips along +-Z, flat edges along +-X)
  float sdPointyHex(vec2 p, float r) {
    const vec3 k = vec3(-0.866025404, 0.5, 0.577350269);
    p = abs(p.yx);
    p -= 2.0 * min(dot(k.xy, p), 0.0) * k.xy;
    p -= vec2(clamp(p.x, -k.z * r, k.z * r), r);
    return length(p) * sign(p.y);
  }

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

    // Distance to nearest land tile shoreline using pointy-top hex SDF
    float coastDist = 999.0;
    float hexInner = uHexRadius * 0.8660254 * 0.975;
    for (int i = 0; i < ${MAX_LAND_CENTERS}; i++) {
      if (i >= uLandCount) break;
      float d = sdPointyHex(p - uLandCenters[i], hexInner);
      coastDist = min(coastDist, d);
    }

    // Organic coastline wobble so shoals & foam feel natural rather than rigid
    float organicNoise = fbm(p * 0.68 + vec2(uTime * 0.05, -uTime * 0.04));
    float organicCoast = coastDist + (organicNoise - 0.5) * 0.26;

    // Radial maritime depth gradient + turquoise island shoals
    float radialShallow = 1.0 - smoothstep(uBoardRadius * 0.65, uBoardRadius * 2.35, distFromCenter);
    float shoalFactor = 1.0 - smoothstep(-0.08, 1.42, organicCoast);
    float innerLagoon = 1.0 - smoothstep(-0.05, 0.46, organicCoast);

    vec3 waterCol = mix(uDeepColor, uMidColor, clamp(radialShallow * 0.78 + 0.14, 0.0, 1.0));
    waterCol = mix(waterCol, uShoalColor, shoalFactor * 0.88);
    waterCol = mix(waterCol, uLagoonColor, innerLagoon * 0.48);

    // Subtle sunlit underwater caustics in shallow turquoise water
    float causticA = valueNoise(p * 2.6 + vec2(uTime * 0.42, uTime * 0.27));
    float causticB = valueNoise(p * 3.4 - vec2(uTime * 0.31, -uTime * 0.38));
    float caustics = smoothstep(0.58, 0.92, causticA * causticB * 1.9);
    waterCol += uLagoonColor * caustics * shoalFactor * 0.24;

    // Procedural perturbed surface normal
    float eps = 0.085;
    float hC = waveSurface(p, uTime);
    float hX = waveSurface(p + vec2(eps, 0.0), uTime);
    float hZ = waveSurface(p + vec2(0.0, eps), uTime);
    float rippleStrength = mix(0.24, 0.11, smoothstep(18.0, 125.0, distFromCenter));
    vec3 N = normalize(vec3((hC - hX) * rippleStrength / eps, 1.0, (hC - hZ) * rippleStrength / eps));

    vec3 V = normalize(cameraPosition - vWorldPos);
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

    // Animated white shoreline surf lace & gentle rolling foam rings
    float surfWave = sin(organicCoast * 15.0 - uTime * 2.3 + organicNoise * 4.2);
    float foamBands = smoothstep(0.52, 0.92, surfWave) * (1.0 - smoothstep(0.04, 0.68, organicCoast)) * smoothstep(-0.14, 0.02, organicCoast);
    float shoreHug = (1.0 - smoothstep(-0.04, 0.16, organicCoast)) * smoothstep(-0.18, -0.02, organicCoast);
    float foamNoise = smoothstep(0.32, 0.75, valueNoise(p * 4.5 + vec2(uTime * 0.2, -uTime * 0.16)));
    float foamMask = clamp(shoreHug * (0.72 + 0.28 * foamNoise) + foamBands * (0.45 + 0.55 * foamNoise) * 0.72, 0.0, 1.0);
    color = mix(color, uFoamColor, foamMask * 0.88);

    // Distance atmospheric marine haze seamlessly meeting sky dome horizon
    float viewDist = length(cameraPosition - vWorldPos);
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
    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

const SKY_FRAGMENT_SHADER = /* glsl */ `
  precision highp float;

  uniform float uTime;
  uniform vec3 uSunDir;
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
    if (dir.y > 0.04) {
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
  group: THREE.Group;
  orbitRadius: number;
  baseAngle: number;
  angularSpeed: number;
  baseY: number;
  bobPhase: number;
}

export class OceanAndSky {
  private readonly scene: THREE.Scene;
  private readonly root = new THREE.Group();
  private readonly sunLight: THREE.DirectionalLight;
  private readonly rimLight: THREE.DirectionalLight;
  private readonly hemiLight: THREE.HemisphereLight;
  private readonly sunDirection = new THREE.Vector3(0.52, 0.72, 0.46).normalize();

  private readonly uTime: THREE.IUniform<number> = { value: 0 };
  private readonly uSunDir: THREE.IUniform<THREE.Vector3> = { value: this.sunDirection.clone() };
  private readonly uLandCenters: THREE.IUniform<THREE.Vector2[]> = {
    value: Array.from({ length: MAX_LAND_CENTERS }, () => new THREE.Vector2(9999, 9999))
  };
  private readonly uLandCount: THREE.IUniform<number> = { value: 0 };
  private readonly uBoardRadius: THREE.IUniform<number> = { value: 12.0 };
  private readonly uHexRadius: THREE.IUniform<number> = { value: HEX_RADIUS };

  private readonly oceanMaterial: THREE.ShaderMaterial;
  private oceanMesh: THREE.Mesh;
  private oceanSubdivisions: number;

  private readonly skyMaterial: THREE.ShaderMaterial;
  private readonly skyMesh: THREE.Mesh;

  private readonly cloudsGroup = new THREE.Group();
  private readonly cloudGeometry: THREE.IcosahedronGeometry;
  private readonly cloudMaterial: THREE.MeshStandardMaterial;
  private readonly clouds: DriftingCloudEntry[] = [];

  private envRenderTarget: THREE.WebGLRenderTarget | null = null;
  private currentBoardRadius = 12;

  constructor(scene: THREE.Scene, renderer: THREE.WebGLRenderer, quality: QualityProfile) {
    this.scene = scene;
    this.oceanSubdivisions = quality.oceanSubdivisions;
    this.root.name = "OceanAndSkyRoot";
    this.scene.add(this.root);

    // Subtle Wada Light Glaucous Blue horizon fog matching docs/color-ci.md
    this.scene.fog = new THREE.FogExp2(WADA.lightGlaucousBlue.num, 0.0036);

    // Rich physical environment reflections via PMREM + RoomEnvironment
    this.rebuildEnvironment(renderer);

    // Warm sunlit Wada Sulpher Yellow key light
    this.sunLight = new THREE.DirectionalLight(WADA.sulpherYellow.num, 2.45);
    this.sunLight.castShadow = quality.shadowsEnabled;
    this.sunLight.shadow.mapSize.set(quality.shadowMapSize, quality.shadowMapSize);
    this.sunLight.shadow.bias = -0.00045;
    this.sunLight.shadow.normalBias = 0.028;
    this.sunLight.shadow.radius = 2.5;
    this.root.add(this.sunLight);
    this.root.add(this.sunLight.target);

    // Cool maritime sky-to-water bounce hemisphere light (Pale King's Blue / Dark Medici Blue)
    this.hemiLight = new THREE.HemisphereLight(
      WADA.paleKingsBlue.num,
      WADA.darkMediciBlue.num,
      0.98
    );
    this.root.add(this.hemiLight);

    // Warm Naples Yellow opposite rim fill so architecture & pines stay luminous
    this.rimLight = new THREE.DirectionalLight(WADA.naplesYellow.num, 0.56);
    this.rimLight.position.set(-22, 16, -20);
    this.root.add(this.rimLight);

    // Custom GLSL Ocean plane (Sanzo Wada Ukiyo-e Plates #182, #208, #343)
    this.oceanMaterial = new THREE.ShaderMaterial({
      vertexShader: OCEAN_VERTEX_SHADER,
      fragmentShader: OCEAN_FRAGMENT_SHADER,
      uniforms: {
        uTime: this.uTime,
        uSunDir: this.uSunDir,
        uLandCenters: this.uLandCenters,
        uLandCount: this.uLandCount,
        uBoardRadius: this.uBoardRadius,
        uHexRadius: this.uHexRadius,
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
    this.oceanMesh.renderOrder = 0;
    this.root.add(this.oceanMesh);

    // Sunlit Sky Dome (Sulpher Yellow horizon -> Pale King's Blue -> Olympic Blue zenith)
    this.skyMaterial = new THREE.ShaderMaterial({
      vertexShader: SKY_VERTEX_SHADER,
      fragmentShader: SKY_FRAGMENT_SHADER,
      uniforms: {
        uTime: this.uTime,
        uSunDir: this.uSunDir,
        uHorizonColor: { value: new THREE.Color(WADA.sulpherYellow.num) },
        uMidSkyColor: { value: new THREE.Color(WADA.paleKingsBlue.num) },
        uZenithColor: { value: new THREE.Color(WADA.olympicBlue.num) },
        uSunGlowColor: { value: new THREE.Color(WADA.naplesYellow.num) },
        uCloudColor: { value: new THREE.Color(WADA.white.num) }
      },
      side: THREE.BackSide,
      depthWrite: false
    });
    const skyGeo = new THREE.SphereGeometry(SKY_RADIUS, 32, 20);
    this.skyMesh = new THREE.Mesh(skyGeo, this.skyMaterial);
    this.skyMesh.renderOrder = -10;
    this.root.add(this.skyMesh);

    // Soft sculptural high-altitude drifting 3D clouds
    this.cloudGeometry = new THREE.IcosahedronGeometry(1, 1);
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
    const pmrem = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    this.envRenderTarget = pmrem.fromScene(roomEnv, 0.04);
    this.scene.environment = this.envRenderTarget.texture;
    this.scene.environmentIntensity = 0.62;
    roomEnv.dispose();
    pmrem.dispose();
  }

  private createOceanGeometry(subdivisions: number): THREE.PlaneGeometry {
    const geo = new THREE.PlaneGeometry(OCEAN_EXTENT, OCEAN_EXTENT, subdivisions, subdivisions);
    geo.rotateX(-Math.PI / 2);
    return geo;
  }

  private buildDriftingClouds(): void {
    const cloudCount = 12;
    for (let i = 0; i < cloudCount; i += 1) {
      const cluster = new THREE.Group();
      const puffCount = 3 + (i % 3);
      for (let p = 0; p < puffCount; p += 1) {
        const puff = new THREE.Mesh(this.cloudGeometry, this.cloudMaterial);
        const angle = (p / puffCount) * Math.PI * 2;
        const spread = p === 0 ? 0 : 1.7 + (p % 2) * 0.9;
        puff.position.set(
          Math.cos(angle) * spread,
          p === 0 ? 0.35 : -0.1,
          Math.sin(angle) * spread * 0.65
        );
        const sx = p === 0 ? 3.2 : 2.1 + ((i + p) % 3) * 0.45;
        const sy = p === 0 ? 1.05 : 0.72 + ((i + p) % 2) * 0.25;
        const sz = p === 0 ? 2.1 : 1.55 + (p % 2) * 0.35;
        puff.scale.set(sx, sy, sz);
        cluster.add(puff);
      }

      const orbitRadius = 56 + (i % 4) * 14;
      const baseAngle = (i / cloudCount) * Math.PI * 2 + (i % 2) * 0.22;
      const baseY = 23 + (i % 3) * 4.5;
      const angularSpeed = 0.0045 + (i % 4) * 0.0014;

      cluster.position.set(
        Math.cos(baseAngle) * orbitRadius,
        baseY,
        Math.sin(baseAngle) * orbitRadius
      );
      cluster.rotation.y = -baseAngle;
      this.cloudsGroup.add(cluster);

      this.clouds.push({
        group: cluster,
        orbitRadius,
        baseAngle,
        angularSpeed,
        baseY,
        bobPhase: i * 1.37
      });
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

    const centers = this.uLandCenters.value;
    const count = Math.min(points.length, MAX_LAND_CENTERS);
    this.uLandCount.value = count;

    for (let i = 0; i < MAX_LAND_CENTERS; i += 1) {
      const target = centers[i];
      if (!target) {
        continue;
      }
      if (i < count) {
        const pt = points[i];
        if (pt) {
          target.set(pt.x, pt.z);
        }
      } else {
        target.set(9999, 9999);
      }
    }

    this.updateShadowFrustum(this.currentBoardRadius);
  }

  public setQuality(quality: QualityProfile): void {
    this.sunLight.castShadow = quality.shadowsEnabled;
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

    if (this.oceanSubdivisions !== quality.oceanSubdivisions) {
      this.oceanSubdivisions = quality.oceanSubdivisions;
      const oldGeo = this.oceanMesh.geometry;
      this.oceanMesh.geometry = this.createOceanGeometry(this.oceanSubdivisions);
      oldGeo.dispose();
    }

    this.cloudsGroup.visible = quality.ambientParticles;
  }

  public update(elapsedSec: number): void {
    this.uTime.value = elapsedSec;

    if (this.cloudsGroup.visible) {
      for (const cloud of this.clouds) {
        const angle = cloud.baseAngle + elapsedSec * cloud.angularSpeed;
        cloud.group.position.set(
          Math.cos(angle) * cloud.orbitRadius,
          cloud.baseY + Math.sin(elapsedSec * 0.28 + cloud.bobPhase) * 0.45,
          Math.sin(angle) * cloud.orbitRadius
        );
        cloud.group.rotation.y = -angle;
      }
    }
  }

  public dispose(): void {
    this.oceanMesh.geometry.dispose();
    this.oceanMaterial.dispose();
    this.skyMesh.geometry.dispose();
    this.skyMaterial.dispose();
    this.cloudGeometry.dispose();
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
