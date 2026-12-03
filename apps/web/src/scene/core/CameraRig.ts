import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type { BoardOrigin } from "../artSpec";
import type { CameraPreset } from "../../state/settingsStore";

interface PresetAngles {
  polarAngle: number;
  azimuthAngle: number;
  distanceMultiplier: number;
  targetZOffsetRatio: number;
}

const PRESET_CONFIGS: Record<CameraPreset, PresetAngles> = {
  // ~44° pitch from vertical, classic sunlit Catan tabletop hero framing
  isometric: {
    polarAngle: (44 * Math.PI) / 180,
    azimuthAngle: 0.16,
    distanceMultiplier: 1.54,
    targetZOffsetRatio: 0.04
  },
  // ~18° pitch from vertical, crisp strategic top-down overview
  tactical: {
    polarAngle: (18 * Math.PI) / 180,
    azimuthAngle: 0.0,
    distanceMultiplier: 1.66,
    targetZOffsetRatio: 0.02
  },
  // ~60° pitch from vertical, sweeping cinematic archipelago horizon angle
  dramatic: {
    polarAngle: (60 * Math.PI) / 180,
    azimuthAngle: -0.24,
    distanceMultiplier: 1.36,
    targetZOffsetRatio: 0.06
  }
};

const TARGET_PLANE_Y = 0.16;
const USER_IDLE_RESUME_SEC = 4.5;

export class CameraRig {
  private readonly camera: THREE.PerspectiveCamera;
  private readonly controls: OrbitControls;

  private origin: BoardOrigin = {
    centerX: 0,
    centerZ: 0,
    radius: 12,
    minX: -12,
    maxX: 12,
    minZ: -12,
    maxZ: 12
  };

  private currentPreset: CameraPreset = "isometric";
  private autoOrbitEnabled = false;
  private autoOrbitSpeed = 0.42;
  private reducedMotion = false;
  private userDragging = false;
  private idleResumeTimer = 0;

  private transitionActive = false;
  private readonly goalPosition = new THREE.Vector3();
  private readonly goalTarget = new THREE.Vector3(0, TARGET_PLANE_Y, 0);
  private readonly tempDelta = new THREE.Vector3();
  private readonly tempOffset = new THREE.Vector3();

  private readonly onControlStart = (): void => {
    this.userDragging = true;
    this.transitionActive = false;
    this.idleResumeTimer = USER_IDLE_RESUME_SEC;
    this.controls.autoRotate = false;
  };

  private readonly onControlEnd = (): void => {
    this.userDragging = false;
    this.idleResumeTimer = USER_IDLE_RESUME_SEC;
  };

  constructor(camera: THREE.PerspectiveCamera, domElement: HTMLElement) {
    this.camera = camera;
    this.controls = new OrbitControls(camera, domElement);

    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.075;
    this.controls.rotateSpeed = 0.72;
    this.controls.zoomSpeed = 0.94;
    this.controls.panSpeed = 0.78;
    this.controls.enablePan = true;
    this.controls.screenSpacePanning = false;
    this.controls.minPolarAngle = 0.28;
    this.controls.maxPolarAngle = 1.18;
    this.controls.autoRotate = false;
    this.controls.autoRotateSpeed = this.autoOrbitSpeed;

    this.controls.addEventListener("start", this.onControlStart);
    this.controls.addEventListener("end", this.onControlEnd);

    this.applyOriginBounds(this.origin);
    this.frameBoard(this.origin, "isometric", true);
  }

  private applyOriginBounds(origin: BoardOrigin): void {
    this.origin = origin;
    const aspectScale = this.computeAspectDistanceScale();
    this.controls.minDistance = Math.max(3.6, origin.radius * 0.48);
    this.controls.maxDistance = Math.max(18, origin.radius * 2.45 * aspectScale);
  }

  private computeAspectDistanceScale(): number {
    const aspect = this.camera.aspect || 1.6;
    if (aspect >= 1.15) {
      return 1.0;
    }
    return Math.min(1.58, 1.15 / Math.max(0.55, aspect));
  }

  public getPreset(): CameraPreset {
    return this.currentPreset;
  }

  public isDragging(): boolean {
    return this.userDragging;
  }

  public setReducedMotion(enabled: boolean): void {
    this.reducedMotion = enabled;
    if (enabled) {
      this.controls.autoRotate = false;
      this.controls.enableDamping = false;
      if (this.transitionActive) {
        this.transitionActive = false;
        this.controls.target.copy(this.goalTarget);
        this.camera.position.copy(this.goalPosition);
        this.controls.update();
      }
    } else {
      this.controls.enableDamping = true;
    }
  }

  public setAutoOrbit(enabled: boolean, speed = 0.42): void {
    this.autoOrbitEnabled = enabled;
    this.autoOrbitSpeed = speed;
    this.controls.autoRotateSpeed = speed;
    if (!enabled || this.reducedMotion) {
      this.controls.autoRotate = false;
    } else if (!this.userDragging && this.idleResumeTimer <= 0 && !this.transitionActive) {
      this.controls.autoRotate = true;
    }
  }

  public setAspect(aspect: number): void {
    if (!Number.isFinite(aspect) || aspect <= 0) {
      return;
    }
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
    this.applyOriginBounds(this.origin);
  }

  public frameBoard(origin: BoardOrigin, preset: CameraPreset, instant = false): void {
    this.currentPreset = preset;
    this.applyOriginBounds(origin);

    const cfg = PRESET_CONFIGS[preset];
    const aspectScale = this.computeAspectDistanceScale();
    const rawDistance = origin.radius * cfg.distanceMultiplier * aspectScale;
    const clampedDistance = Math.min(
      this.controls.maxDistance * 0.94,
      Math.max(this.controls.minDistance * 1.1, rawDistance)
    );

    const targetZ = origin.radius * cfg.targetZOffsetRatio;
    this.goalTarget.set(0, TARGET_PLANE_Y, targetZ);

    const sinPhi = Math.sin(cfg.polarAngle);
    const cosPhi = Math.cos(cfg.polarAngle);
    const sinTheta = Math.sin(cfg.azimuthAngle);
    const cosTheta = Math.cos(cfg.azimuthAngle);

    this.goalPosition.set(
      this.goalTarget.x + clampedDistance * sinPhi * sinTheta,
      this.goalTarget.y + clampedDistance * cosPhi,
      this.goalTarget.z + clampedDistance * sinPhi * cosTheta
    );

    if (instant || this.reducedMotion) {
      this.transitionActive = false;
      this.controls.target.copy(this.goalTarget);
      this.camera.position.copy(this.goalPosition);
      this.controls.update();
    } else {
      this.transitionActive = true;
      this.controls.autoRotate = false;
    }
  }

  public focusPoint(x: number, z: number): void {
    const clampRadius = this.origin.radius * 1.15;
    const distFromCenter = Math.hypot(x, z);
    const scale = distFromCenter > clampRadius && distFromCenter > 0.0001
      ? clampRadius / distFromCenter
      : 1;

    const clampedX = x * scale;
    const clampedZ = z * scale;

    this.tempOffset.subVectors(this.camera.position, this.controls.target);
    const currentDist = this.tempOffset.length();
    const desiredDist = Math.min(currentDist, Math.max(this.controls.minDistance * 1.25, this.origin.radius * 0.92));
    if (currentDist > 0.001) {
      this.tempOffset.multiplyScalar(desiredDist / currentDist);
    }

    this.goalTarget.set(clampedX, TARGET_PLANE_Y, clampedZ);
    this.goalPosition.copy(this.goalTarget).add(this.tempOffset);
    this.controls.autoRotate = false;
    if (this.reducedMotion) {
      this.transitionActive = false;
      this.controls.target.copy(this.goalTarget);
      this.camera.position.copy(this.goalPosition);
      this.controls.update();
    } else {
      this.transitionActive = true;
    }
  }

  public update(deltaSec: number): void {
    const dt = Math.min(0.05, Math.max(0.0001, deltaSec));

    if (this.transitionActive && !this.userDragging) {
      const alpha = 1 - Math.exp(-5.8 * dt);
      this.camera.position.lerp(this.goalPosition, alpha);
      this.controls.target.lerp(this.goalTarget, alpha);

      if (
        this.camera.position.distanceToSquared(this.goalPosition) < 0.0008 &&
        this.controls.target.distanceToSquared(this.goalTarget) < 0.0008
      ) {
        this.camera.position.copy(this.goalPosition);
        this.controls.target.copy(this.goalTarget);
        this.transitionActive = false;
      }
    }

    if (this.autoOrbitEnabled && !this.reducedMotion && !this.userDragging && !this.transitionActive) {
      if (this.idleResumeTimer > 0) {
        this.idleResumeTimer = Math.max(0, this.idleResumeTimer - dt);
        this.controls.autoRotate = false;
      } else {
        this.controls.autoRotate = true;
      }
    } else {
      this.controls.autoRotate = false;
    }

    this.controls.update();

    // Clamp pan cleanly to board water perimeter while preserving camera offset
    const maxPanRadius = this.origin.radius * 1.15;
    const tx = this.controls.target.x;
    const tz = this.controls.target.z;
    const radialDist = Math.hypot(tx, tz);

    let clampedX = tx;
    let clampedZ = tz;
    if (radialDist > maxPanRadius && radialDist > 0.0001) {
      const factor = maxPanRadius / radialDist;
      clampedX = tx * factor;
      clampedZ = tz * factor;
    }

    const clampedY = TARGET_PLANE_Y;
    if (
      Math.abs(clampedX - tx) > 0.0001 ||
      Math.abs(clampedZ - tz) > 0.0001 ||
      Math.abs(clampedY - this.controls.target.y) > 0.0001
    ) {
      this.tempDelta.set(
        clampedX - tx,
        clampedY - this.controls.target.y,
        clampedZ - tz
      );
      this.controls.target.set(clampedX, clampedY, clampedZ);
      this.camera.position.add(this.tempDelta);
    }
  }

  public dispose(): void {
    this.controls.removeEventListener("start", this.onControlStart);
    this.controls.removeEventListener("end", this.onControlEnd);
    this.controls.dispose();
  }
}
