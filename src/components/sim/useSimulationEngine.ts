import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SEABED_GUARD_CLEARANCE_M } from '../../lib/crackAnalysis';
import {
  GUIDED_DEMO_DURATION_SEC,
  SolidSurfaceProbe,
  buildScenePartDetails,
  computeLaserCalibration,
  computeQuadraticTetherPath,
  computeSceneAcousticScore,
  evaluateSceneGuidedDemo,
  findAlignedSceneTarget,
  stepVelocityPhysics,
} from '../../lib/sim/engineMath';
import {
  LaserCalibrationResult,
  RovPhysicsPose,
  SceneConfig,
  SceneInspectableId,
  ScenePartDetails,
  SceneTarget,
} from '../../lib/sim/engineTypes';

export type GuidedDemoPlaybackState = 'idle' | 'playing' | 'paused' | 'completed';

export interface CustomPoseStepperContext {
  inputX: number;
  inputY: number;
  dtSec: number;
  timeSec: number;
  config: SceneConfig;
  altitudeGuardEnabled: boolean;
  seabedDepthAtX?: (xM: number) => number;
}

export interface UseSimulationEngineOptions {
  config: SceneConfig;
  surfaceXM?: number;
  surfaceHitCheck?: (pose: RovPhysicsPose, config: SceneConfig) => { hit: boolean; standoffM: number };
  solidSurfaceAtDepth?: (depthM: number) => SolidSurfaceProbe;
  seabedDepthAtX?: (xM: number) => number;
  obstacleRects?: readonly { minXM: number; maxXM: number; minDepthM: number; maxDepthM: number }[];
  currentPushX?: number;
  snagged?: boolean;
  stepCustomPose?: (prev: RovPhysicsPose, ctx: CustomPoseStepperContext) => RovPhysicsPose;
  mapPoseToSvg?: (pose: RovPhysicsPose) => { x: number; y: number };
  shoreTetherAnchor?: { x: number; y: number };
  onDemoPoseFrame?: (pose: RovPhysicsPose) => void;
}

export const DEFAULT_CANVAS_BOUNDS = {
  waterLeft: 86,
  waterRight: 840,
  surfaceY: 148,
  floorY: 492,
};

export function defaultMapPoseToSvg(
  pose: RovPhysicsPose,
  config: SceneConfig,
  waterRight = DEFAULT_CANVAS_BOUNDS.waterRight,
): { x: number; y: number } {
  const { waterLeft, surfaceY, floorY } = DEFAULT_CANVAS_BOUNDS;
  const x = waterLeft + pose.xM * (waterRight - waterLeft);
  const [minD, maxD] = config.depthRangeM;
  const span = Math.max(0.1, maxD - minD);
  const depthRatio = Math.min(1, Math.max(0, (pose.depthM - minD) / span));
  const y = surfaceY + depthRatio * (floorY - surfaceY);
  return { x, y };
}

export function useSimulationEngine(options: UseSimulationEngineOptions) {
  const {
    config,
    surfaceXM = 0.84,
    surfaceHitCheck,
    solidSurfaceAtDepth,
    seabedDepthAtX,
    obstacleRects = [],
    currentPushX = 0,
    snagged = false,
    stepCustomPose,
    mapPoseToSvg,
    shoreTetherAnchor = { x: 184, y: 110 },
    onDemoPoseFrame,
  } = options;

  const initialPose: RovPhysicsPose = useMemo(
    () => ({
      xM: config.initialPose.xM,
      depthM: config.initialPose.depthM,
      vx: 0,
      vy: 0,
      headingDeg: config.initialPose.headingDeg ?? 0,
      altitudeM: config.initialPose.altitudeM ?? 1.5,
    }),
    [config],
  );

  const [pose, setPose] = useState<RovPhysicsPose>(initialPose);
  const [timeSec, setTimeSec] = useState(0);
  const [inputVec, setInputVec] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [demoState, setDemoState] = useState<GuidedDemoPlaybackState>('idle');
  const [demoElapsedSec, setDemoElapsedSec] = useState(0);
  const [pinnedPartId, setPinnedPartId] = useState<SceneInspectableId | null>(null);
  const [hoveredPartId, setHoveredPartId] = useState<SceneInspectableId | null>(null);
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(false);
  const [altitudeGuardEnabled, setAltitudeGuardEnabled] = useState(true);

  // Sync pose when config changes
  useEffect(() => {
    setPose(initialPose);
    setDemoState('idle');
    setDemoElapsedSec(0);
    setPinnedPartId(null);
    setHoveredPartId(null);
  }, [initialPose]);

  // Respect prefers-reduced-motion
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setPrefersReducedMotion(mq.matches);
    const onChange = (e: MediaQueryListEvent) => setPrefersReducedMotion(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const keyboardHeldRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const dpadHeldRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const currentPushRef = useRef(currentPushX);
  const snaggedRef = useRef(snagged);
  const stepCustomRef = useRef(stepCustomPose);
  const solidSurfaceRef = useRef(solidSurfaceAtDepth);
  const seabedDepthAtXRef = useRef(seabedDepthAtX);
  const obstacleRectsRef = useRef(obstacleRects);
  const demoStateRef = useRef(demoState);
  const onDemoPoseFrameRef = useRef(onDemoPoseFrame);
  const altitudeGuardRef = useRef(altitudeGuardEnabled);

  currentPushRef.current = currentPushX;
  snaggedRef.current = snagged;
  stepCustomRef.current = stepCustomPose;
  solidSurfaceRef.current = solidSurfaceAtDepth;
  seabedDepthAtXRef.current = seabedDepthAtX;
  obstacleRectsRef.current = obstacleRects;
  demoStateRef.current = demoState;
  onDemoPoseFrameRef.current = onDemoPoseFrame;
  altitudeGuardRef.current = altitudeGuardEnabled;

  const cancelDemoOnUserInput = useCallback(() => {
    setDemoState((prev) => (prev === 'playing' ? 'paused' : prev));
  }, []);

  // Keyboard listener (Arrow keys / WASD + Esc)
  useEffect(() => {
    const pressed = new Set<string>();

    const syncKeys = () => {
      let x = 0;
      let y = 0;
      if (pressed.has('ArrowLeft') || pressed.has('a') || pressed.has('A')) x -= 1;
      if (pressed.has('ArrowRight') || pressed.has('d') || pressed.has('D')) x += 1;
      if (pressed.has('ArrowUp') || pressed.has('w') || pressed.has('W')) y -= 1;
      if (pressed.has('ArrowDown') || pressed.has('s') || pressed.has('S')) y += 1;
      keyboardHeldRef.current = { x, y };
      if (x !== 0 || y !== 0) {
        cancelDemoOnUserInput();
      }
      setInputVec({
        x: Math.max(-1, Math.min(1, x + dpadHeldRef.current.x)),
        y: Math.max(-1, Math.min(1, y + dpadHeldRef.current.y)),
      });
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPinnedPartId(null);
        return;
      }
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')
      ) {
        return;
      }
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
        e.preventDefault();
        pressed.add(e.key);
        syncKeys();
      } else if (['w', 'a', 's', 'd', 'W', 'A', 'S', 'D'].includes(e.key)) {
        pressed.add(e.key);
        syncKeys();
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (pressed.delete(e.key)) {
        syncKeys();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [cancelDemoOnUserInput]);

  // Unified ~30fps simulation & animation loop
  useEffect(() => {
    let rafId = 0;
    let lastMs = performance.now();
    let accTime = 0;

    const tick = (nowMs: number) => {
      const dtSec = Math.min(0.08, Math.max(0.008, (nowMs - lastMs) / 1000));
      lastMs = nowMs;
      accTime += dtSec;

      if (accTime >= 0.032) {
        const stepDt = accTime;
        accTime = 0;
        setTimeSec((t) => t + stepDt);

        if (demoStateRef.current === 'playing') {
          setDemoElapsedSec((prev) => {
            const next = Math.min(GUIDED_DEMO_DURATION_SEC, prev + stepDt);
            const frame = evaluateSceneGuidedDemo(config.guidedDemoBeats, next);
            setPose((prevPose) => {
              const nextPose: RovPhysicsPose = {
                ...prevPose,
                xM: frame.xM,
                depthM: frame.depthM,
                headingDeg: frame.headingDeg,
                vx: frame.completed ? 0 : (frame.xM - prevPose.xM) / stepDt,
                vy: frame.completed ? 0 : (frame.depthM - prevPose.depthM) / stepDt,
              };
              onDemoPoseFrameRef.current?.(nextPose);
              return nextPose;
            });
            if (frame.completed) {
              setDemoState('completed');
            }
            return next;
          });
        } else {
          const ix = Math.max(-1, Math.min(1, keyboardHeldRef.current.x + dpadHeldRef.current.x));
          const iy = Math.max(-1, Math.min(1, keyboardHeldRef.current.y + dpadHeldRef.current.y));

          setPose((prevPose) => {
            if (stepCustomRef.current) {
              return stepCustomRef.current(prevPose, {
                inputX: ix,
                inputY: iy,
                dtSec: stepDt,
                timeSec: nowMs / 1000,
                config,
                altitudeGuardEnabled: altitudeGuardRef.current,
                seabedDepthAtX: seabedDepthAtXRef.current,
              });
            }
            return stepVelocityPhysics(prevPose, {
              inputX: ix,
              inputY: iy,
              dtSec: stepDt,
              config,
              currentPushX: currentPushRef.current,
              snagged: snaggedRef.current,
              altitudeGuardEnabled: altitudeGuardRef.current,
              seabedDepthAtX: seabedDepthAtXRef.current,
              solidSurfaceAtDepth: solidSurfaceRef.current,
              obstacleRects: obstacleRectsRef.current,
            });
          });
        }
      }
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [config]);

  const setDpadHold = useCallback(
    (x: number, y: number) => {
      dpadHeldRef.current = { x, y };
      if (x !== 0 || y !== 0) {
        cancelDemoOnUserInput();
      }
      setInputVec({
        x: Math.max(-1, Math.min(1, keyboardHeldRef.current.x + x)),
        y: Math.max(-1, Math.min(1, keyboardHeldRef.current.y + y)),
      });
    },
    [cancelDemoOnUserInput],
  );

  const nudgePose = useCallback(
    (dxM: number, dDepthM: number) => {
      cancelDemoOnUserInput();
      setPose((prev) =>
        stepVelocityPhysics(prev, {
          inputX: dxM === 0 ? 0 : Math.sign(dxM) * 0.8,
          inputY: dDepthM === 0 ? 0 : Math.sign(dDepthM) * 0.8,
          dtSec: 0.06,
          config,
          currentPushX: currentPushRef.current,
          snagged: snaggedRef.current,
          altitudeGuardEnabled: altitudeGuardRef.current,
          seabedDepthAtX: seabedDepthAtXRef.current,
          solidSurfaceAtDepth: solidSurfaceRef.current,
          obstacleRects: obstacleRectsRef.current,
        }),
      );
    },
    [cancelDemoOnUserInput, config],
  );

  const resetRov = useCallback(() => {
    setDemoState('idle');
    setDemoElapsedSec(0);
    setPose(initialPose);
    dpadHeldRef.current = { x: 0, y: 0 };
    keyboardHeldRef.current = { x: 0, y: 0 };
    setInputVec({ x: 0, y: 0 });
  }, [initialPose]);

  const startGuidedDemo = useCallback(() => {
    if (demoState === 'completed') {
      setDemoElapsedSec(0);
    }
    setDemoState('playing');
  }, [demoState]);

  const pauseResumeGuidedDemo = useCallback(() => {
    setDemoState((prev) => (prev === 'playing' ? 'paused' : 'playing'));
  }, []);

  const restartGuidedDemo = useCallback(() => {
    setDemoElapsedSec(0);
    const frame = evaluateSceneGuidedDemo(config.guidedDemoBeats, 0);
    setPose((prev) => ({
      ...prev,
      xM: frame.xM,
      depthM: frame.depthM,
      headingDeg: frame.headingDeg,
      vx: 0,
      vy: 0,
    }));
    setDemoState('playing');
  }, [config]);

  const skipToNextBeat = useCallback(() => {
    const beats = config.guidedDemoBeats;
    const nextBeat = beats.find((b) => b.timeSec > demoElapsedSec + 0.5);
    if (!nextBeat) {
      setDemoElapsedSec(GUIDED_DEMO_DURATION_SEC);
      setDemoState('completed');
      setPose(initialPose);
      return;
    }
    setDemoElapsedSec(nextBeat.timeSec);
    setPose((prev) => ({
      ...prev,
      xM: nextBeat.xM,
      depthM: nextBeat.depthM,
      headingDeg: nextBeat.headingDeg ?? prev.headingDeg,
      vx: 0,
      vy: 0,
    }));
  }, [config.guidedDemoBeats, demoElapsedSec, initialPose]);

  // Derived metrics
  const demoFrame = useMemo(
    () => (demoState !== 'idle' ? evaluateSceneGuidedDemo(config.guidedDemoBeats, demoElapsedSec) : null),
    [config.guidedDemoBeats, demoElapsedSec, demoState],
  );

  const laser: LaserCalibrationResult = useMemo(() => {
    if (surfaceHitCheck) {
      const check = surfaceHitCheck(pose, config);
      return computeLaserCalibration(check.standoffM, check.hit, config);
    }
    const probe = solidSurfaceAtDepth?.(pose.depthM);
    const targetSurfaceX = probe ? (probe.hasSurface ? probe.surfaceXM : 1.5) : surfaceXM;
    const standoff = Math.max(0.04, targetSurfaceX - pose.xM);
    const hit = probe ? probe.hasSurface : pose.xM < surfaceXM;
    return computeLaserCalibration(standoff, hit, config);
  }, [config, pose, solidSurfaceAtDepth, surfaceHitCheck, surfaceXM]);

  const alignedTarget: SceneTarget | null = useMemo(
    () => findAlignedSceneTarget(pose, config, laser),
    [config, laser, pose],
  );

  const acoustic = useMemo(() => computeSceneAcousticScore(pose, config), [config, pose]);

  const rovSvgPos = useMemo(
    () => (mapPoseToSvg ? mapPoseToSvg(pose) : defaultMapPoseToSvg(pose, config)),
    [config, mapPoseToSvg, pose],
  );

  const depthRatio = useMemo(() => {
    const [minD, maxD] = config.depthRangeM;
    return Math.min(1, Math.max(0, (pose.depthM - minD) / Math.max(0.1, maxD - minD)));
  }, [config.depthRangeM, pose.depthM]);

  const tether = useMemo(
    () =>
      computeQuadraticTetherPath(
        shoreTetherAnchor.x,
        shoreTetherAnchor.y,
        rovSvgPos.x - 34,
        rovSvgPos.y - 4,
        depthRatio,
        timeSec,
        snagged,
        prefersReducedMotion,
      ),
    [depthRatio, prefersReducedMotion, rovSvgPos.x, rovSvgPos.y, shoreTetherAnchor.x, shoreTetherAnchor.y, snagged, timeSec],
  );

  const isMoving =
    demoState === 'playing' ||
    Math.abs(inputVec.x) > 0.05 ||
    Math.abs(inputVec.y) > 0.05 ||
    Math.abs(pose.vx) > 0.03 ||
    Math.abs(pose.vy) > 0.03;

  const guardEngaged =
    altitudeGuardEnabled &&
    pose.altitudeM <= SEABED_GUARD_CLEARANCE_M + 0.02 &&
    (inputVec.y > 0 || pose.vy < -0.05);
  const siltRisk = pose.altitudeM < SEABED_GUARD_CLEARANCE_M - 0.02;

  const pinnedDetails: ScenePartDetails | null = useMemo(
    () =>
      pinnedPartId
        ? buildScenePartDetails(
            pinnedPartId,
            config,
            pose,
            laser,
            { vx: inputVec.x || pose.vx, vy: inputVec.y || pose.vy },
            tether.tensionPct,
            snagged,
            altitudeGuardEnabled,
          )
        : null,
    [altitudeGuardEnabled, config, inputVec.x, inputVec.y, laser, pinnedPartId, pose, snagged, tether.tensionPct],
  );

  const hoveredDetails: ScenePartDetails | null = useMemo(
    () =>
      hoveredPartId
        ? buildScenePartDetails(
            hoveredPartId,
            config,
            pose,
            laser,
            { vx: inputVec.x || pose.vx, vy: inputVec.y || pose.vy },
            tether.tensionPct,
            snagged,
            altitudeGuardEnabled,
          )
        : null,
    [altitudeGuardEnabled, config, hoveredPartId, inputVec.x, inputVec.y, laser, pose, snagged, tether.tensionPct],
  );

  return {
    pose,
    setPose,
    timeSec,
    inputVec,
    isMoving,
    prefersReducedMotion,
    altitudeGuardEnabled,
    setAltitudeGuardEnabled,
    guardEngaged,
    siltRisk,
    demoState,
    demoElapsedSec,
    demoFrame,
    startGuidedDemo,
    pauseResumeGuidedDemo,
    skipToNextBeat,
    restartGuidedDemo,
    resetRov,
    setDpadHold,
    nudgePose,
    laser,
    alignedTarget,
    acoustic,
    rovSvgPos,
    tether,
    pinnedPartId,
    setPinnedPartId,
    hoveredPartId,
    setHoveredPartId,
    pinnedDetails,
    hoveredDetails,
  };
}
