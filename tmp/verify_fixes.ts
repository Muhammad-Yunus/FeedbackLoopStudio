import assert from 'node:assert/strict';
import {
  computePhaseTrajectory,
  computeSignalProbeStats,
  parsePolyInput,
} from '/app/applet/src/engine/controlMath';
import { analyzeDiagramGraph, tuneWithRule } from '/app/applet/src/engine/graphSolver';
import { DEFAULT_BLOCKS, DEFAULT_WIRES } from '/app/applet/src/data/defaultDiagram';
import { buildAllPresets } from '/app/applet/src/data/presets';

const PRESETS = buildAllPresets(DEFAULT_BLOCKS, DEFAULT_WIRES);

// 1. parsePolyInput
assert.deepEqual(parsePolyInput('1, 2,', [9]), [1, 2]);
assert.deepEqual(parsePolyInput('  , 0, 1, 3 , ', [9]), [1, 3]);
console.log('[OK] parsePolyInput edge cases fixed');

// 2. Non-PID & Smith Predictor effectiveKp/Ki/Kd check
for (const id of ['chirp-leadlag', 'smc-backlash', 'bangbang-hysteresis', 'fopdt-smith']) {
  const p = PRESETS.find((pr) => pr.id === id)!;
  const res = analyzeDiagramGraph(p.blocks, p.wires, 5.0, 'RK4');
  if (id !== 'fopdt-smith') {
    assert(
      !(res.compiled.effectiveKp === 4.5 && res.compiled.effectiveKi === 2.1 && res.compiled.effectiveKd === 0.8)
    );
  } else {
    assert.equal(res.compiled.effectiveKd, 0);
  }
}
console.log('[OK] Non-PID & Smith Predictor effective gains verified');

// 3. tuneWithRule speed & correctness benchmark
const tuneTargets = [
  'quad-motor',
  'pendulum-lqr',
  'chirp-leadlag',
  'delayed-process',
  'spacecraft-attitude',
  'smc-backlash',
  'allpass-highpass',
];
for (const id of tuneTargets) {
  const p = PRESETS.find((pr) => pr.id === id);
  assert(p, `Missing preset ${id}`);
  const t0 = performance.now();
  const tuned = tuneWithRule(p.blocks, p.wires, 'RK4', 'optimizer');
  const elapsed = performance.now() - t0;
  console.log(
    `[TUNE] ${id.padEnd(20)} ${elapsed.toFixed(1)}ms | target=${tuned.targetBlockId} | gains=(${tuned.kp}, ${tuned.ki}, ${tuned.kd}) | OS=${tuned.metrics.overshootPct.toFixed(1)}% | stable=${tuned.metrics.isStable} | ${tuned.summary}`
  );
  assert(elapsed < 2500, `tuneWithRule on ${id} took too long: ${elapsed.toFixed(1)}ms`);
  if (id === 'delayed-process') assert.equal(tuned.kd, 0, 'PI controller must keep kd=0');
  if (id === 'spacecraft-attitude') assert.equal(tuned.ki, 0, 'PD controller must keep ki=0');
  if (id === 'smc-backlash') assert.equal(tuned.targetBlockId, null, 'SMC has no PID/LQR/Lead-Lag target');
}
console.log('ALL VERIFICATION CHECKS PASSED!');
