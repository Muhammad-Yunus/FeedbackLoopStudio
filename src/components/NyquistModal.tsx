import React, { useEffect, useId, useMemo, useState } from 'react';
import { Dismiss16Regular } from '@fluentui/react-icons';
import {
  computeNyquistCriteria,
  computePhaseTrajectory,
  computeRootLocus,
  formatMarginDb,
  formatPhaseMargin,
} from '../engine/controlMath';
import type { DiagramBlock, StabilityAnalysis } from '../types/control';

interface NyquistModalProps {
  open: boolean;
  onClose: () => void;
  analysis: StabilityAnalysis;
  blocks?: DiagramBlock[];
  kp: number;
  ki: number;
  kd: number;
}

const BRANCH_COLORS = ['#0078D4', '#008272', '#8764B8', '#CA5010', '#107C10', '#D13438'];

export const NyquistModal: React.FC<NyquistModalProps> = ({
  open,
  onClose,
  analysis,
  blocks = [],
  kp,
  ki,
  kd,
}) => {
  const nyqClipId = useId();
  const spClipId = useId();
  const rlClipId = useId();
  const phaseClipId = useId();
  const [hoveredBranchIdx, setHoveredBranchIdx] = useState<number | null>(null);
  const [hoveredStepIdx, setHoveredStepIdx] = useState<number | null>(null);
  const [nyqZoomCrit, setNyqZoomCrit] = useState<boolean>(true);
  const xySinkBlock = useMemo(() => blocks.find((b) => b.kind === 'xy_phase_sink') ?? null, [blocks]);
  const [showPhasePortrait, setShowPhasePortrait] = useState<boolean>(false);

  useEffect(() => {
    if (xySinkBlock) {
      setShowPhasePortrait(true);
    }
  }, [xySinkBlock]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const rootLocus = useMemo(
    () => computeRootLocus(analysis.openLoopNum, analysis.openLoopDen),
    [analysis.openLoopNum, analysis.openLoopDen]
  );

  const nyquistCriterion = useMemo(
    () => computeNyquistCriteria(analysis.openLoopDen, analysis.closedLoopPoles),
    [analysis.openLoopDen, analysis.closedLoopPoles]
  );

  const phaseTrajectory = useMemo(() => {
    const rawSig = xySinkBlock
      ? analysis.nodeSignals[xySinkBlock.id]
      : analysis.stepData.map((pt) => pt.y);
    return computePhaseTrajectory(rawSig ?? [], analysis.stepData);
  }, [xySinkBlock, analysis.nodeSignals, analysis.stepData]);

  if (!open) return null;

  // Shared plot dimensions
  const W = 310;
  const H = 264;
  const pad = 32;
  const plotW = W - 2 * pad;
  const plotH = H - 2 * pad;

  const autoNyqExtent = Math.min(
    25,
    Math.max(
      2.6,
      ...analysis.bodeData
        .filter((p) => Number.isFinite(p.re) && Number.isFinite(p.im) && Math.hypot(p.re, p.im) < 25)
        .map((p) => Math.max(Math.abs(p.re), Math.abs(p.im)) * 1.15)
    )
  );
  const range = nyqZoomCrit ? 2.6 : autoNyqExtent;

  const mapNx = (re: number) => pad + ((re + range) / (2 * range)) * plotW;
  const mapNy = (im: number) => pad + plotH - ((im + range) / (2 * range)) * plotH;

  const finitePts = analysis.bodeData.filter(
    (p) => Number.isFinite(p.re) && Number.isFinite(p.im)
  );
  const posPath = finitePts
    .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${mapNx(p.re).toFixed(1)} ${mapNy(p.im).toFixed(1)}`)
    .join(' ');
  const negPath = finitePts
    .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${mapNx(p.re).toFixed(1)} ${mapNy(-p.im).toFixed(1)}`)
    .join(' ');

  // Sample frequency-increasing arrowheads inside visible Nyquist window
  const nyqArrows: { x: number; y: number; angleDeg: number }[] = [];
  for (let i = 10; i < finitePts.length - 2; i += 28) {
    const p0 = finitePts[i - 1];
    const p1 = finitePts[i + 1];
    if (Math.abs(p0.re) <= range * 0.92 && Math.abs(p0.im) <= range * 0.92) {
      const dx = mapNx(p1.re) - mapNx(p0.re);
      const dy = mapNy(p1.im) - mapNy(p0.im);
      if (Math.hypot(dx, dy) > 1.5) {
        nyqArrows.push({
          x: mapNx(finitePts[i].re),
          y: mapNy(finitePts[i].im),
          angleDeg: (Math.atan2(dy, dx) * 180) / Math.PI,
        });
      }
    }
  }

  // Dynamic s-plane & Root Locus bounds covering all open/closed poles cleanly
  const allReal = [
    ...analysis.closedLoopPoles.map((p) => p.re),
    ...rootLocus.openLoopPoles.map((p) => p.re),
    ...rootLocus.openLoopZeros.map((z) => z.re),
  ];
  const allImag = [
    ...analysis.closedLoopPoles.map((p) => Math.abs(p.im)),
    ...rootLocus.openLoopPoles.map((p) => Math.abs(p.im)),
  ];
  const maxAbsCoord = Math.max(6.5, ...allReal.map((v) => Math.abs(v) + 1.2), ...allImag.map((v) => v + 1.2));
  const poleRange = Math.min(24, Math.ceil(maxAbsCoord));

  const mapSx = (re: number) => pad + ((re + poleRange) / (2 * poleRange)) * plotW;
  const mapSy = (im: number) => pad + plotH - ((im + poleRange) / (2 * poleRange)) * plotH;

  const hoverK =
    hoveredBranchIdx !== null && hoveredStepIdx !== null
      ? rootLocus.branches[hoveredBranchIdx]?.kValues[hoveredStepIdx]
      : null;
  const hoverPole =
    hoveredBranchIdx !== null && hoveredStepIdx !== null
      ? rootLocus.branches[hoveredBranchIdx]?.points[hoveredStepIdx]
      : null;

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 bg-black/25 flex items-center justify-center z-50 p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[1060px] bg-white border border-[#E0E0E0] rounded-[8px] fluent-elevation-8 overflow-hidden"
      >
        <div className="h-[42px] px-4 bg-[#F3F3F3] border-b border-[#E0E0E0] flex items-center justify-between gap-2">
          <div className="min-w-0 truncate">
            <span className="text-[13.5px] font-semibold text-[#242424]">
              Nyquist, S-Plane Pole-Zero &amp; Root Locus Analyzer
            </span>
            <span className="ml-2 text-[11px] font-mono-code text-[#616161]">
              Kp={kp.toFixed(2)}, Ki={ki.toFixed(2)}, Kd={kd.toFixed(2)}
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setShowPhasePortrait((v) => !v)}
              className={`h-[24px] px-2.5 rounded-[4px] border text-[11px] font-medium cursor-pointer transition-colors ${
                showPhasePortrait
                  ? 'bg-[#EBF3FC] border-[#0078D4] text-[#0078D4]'
                  : 'bg-white border-[#D1D1D1] text-[#242424] hover:bg-[#F5F5F5]'
              }`}
            >
              {showPhasePortrait ? 'Hide Phase Portrait' : 'XY Phase Portrait (x, dx/dt)'}
            </button>
            <button
              type="button"
              aria-label="Close Nyquist Modal"
              onClick={onClose}
              className="w-7 h-7 rounded-[4px] flex items-center justify-center text-[#616161] hover:bg-[#E5E5E5] cursor-pointer"
            >
              <Dismiss16Regular className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="p-4 grid grid-cols-1 lg:grid-cols-3 gap-3.5">
          {/* 1. Nyquist Contour */}
          <div className="border border-[#E0E0E0] rounded-[6px] p-2.5 bg-[#FAFAFA]">
            <div className="flex items-center justify-between mb-1">
              <span className="text-[12px] font-semibold text-[#242424]">
                Nyquist Diagram L(jω)
              </span>
              <button
                type="button"
                onClick={() => setNyqZoomCrit((z) => !z)}
                className="text-[10px] px-1.5 py-0.5 rounded-[4px] border border-[#D1D1D1] bg-white hover:bg-[#F3F3F3] text-[#242424] cursor-pointer"
              >
                {nyqZoomCrit ? 'Auto-Fit' : 'Zoom (-1, 0)'}
              </button>
            </div>
            <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto bg-white border border-[#E5E5E5] rounded">
              <defs>
                <clipPath id={nyqClipId}>
                  <rect x={pad} y={pad} width={plotW} height={plotH} />
                </clipPath>
              </defs>
              <line x1={pad} y1={mapNy(0)} x2={W - pad} y2={mapNy(0)} stroke="#D1D1D1" strokeWidth="1" />
              <line x1={mapNx(0)} y1={pad} x2={mapNx(0)} y2={H - pad} stroke="#D1D1D1" strokeWidth="1" />

              <g clipPath={`url(#${nyqClipId})`}>
                <circle
                  cx={mapNx(0)}
                  cy={mapNy(0)}
                  r={(1 / (2 * range)) * plotW}
                  fill="none"
                  stroke="#C8C8C8"
                  strokeWidth="1"
                  strokeDasharray="3 3"
                />

                <g transform={`translate(${mapNx(-1)}, ${mapNy(0)})`}>
                  <line x1="-4" y1="-4" x2="4" y2="4" stroke="#C42B1C" strokeWidth="1.8" />
                  <line x1="4" y1="-4" x2="-4" y2="4" stroke="#C42B1C" strokeWidth="1.8" />
                  <text x="6" y="-6" className="fill-[#C42B1C] text-[8.5px] font-semibold">
                    (-1, 0)
                  </text>
                </g>

                <path d={posPath} fill="none" stroke="#0078D4" strokeWidth="1.8" />
                <path d={negPath} fill="none" stroke="#008272" strokeWidth="1.2" strokeDasharray="3 3" />
                {nyqArrows.map((arr, i) => (
                  <polygon
                    key={`nyq-arr-${i}`}
                    points="-3.5,-2.5 4,0 -3.5,2.5"
                    fill="#0078D4"
                    transform={`translate(${arr.x.toFixed(1)}, ${arr.y.toFixed(1)}) rotate(${arr.angleDeg.toFixed(1)})`}
                  />
                ))}
              </g>

              <text x={W / 2} y={H - 8} textAnchor="middle" className="fill-[#616161] text-[8.5px]">
                Real Axis Re(L(jω)) (±{range.toFixed(1)})
              </text>
              <text
                x={11}
                y={H / 2}
                transform={`rotate(-90 11 ${H / 2})`}
                textAnchor="middle"
                className="fill-[#616161] text-[8.5px]"
              >
                Imaginary Axis Im(L(jω))
              </text>
            </svg>
          </div>

          {/* 2. Closed-Loop S-Plane Pole-Zero Map */}
          <div className="border border-[#E0E0E0] rounded-[6px] p-2.5 bg-[#FAFAFA]">
            <div className="text-[12px] font-semibold text-[#242424] mb-1">
              Closed-Loop Pole-Zero Map (s-plane)
            </div>
            <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto bg-white border border-[#E5E5E5] rounded">
              <defs>
                <clipPath id={spClipId}>
                  <rect x={pad} y={pad} width={plotW} height={plotH} />
                </clipPath>
              </defs>
              <rect
                x={mapSx(0)}
                y={pad}
                width={W - pad - mapSx(0)}
                height={plotH}
                fill="#FDE7E9"
                fillOpacity="0.45"
              />
              <line x1={pad} y1={mapSy(0)} x2={W - pad} y2={mapSy(0)} stroke="#D1D1D1" strokeWidth="1" />
              <line x1={mapSx(0)} y1={pad} x2={mapSx(0)} y2={H - pad} stroke="#9E9E9E" strokeWidth="1" strokeDasharray="3 3" />

              <g clipPath={`url(#${spClipId})`}>
                {analysis.closedLoopZeros.map((z, idx) => (
                  <circle
                    key={`z-${idx}`}
                    cx={mapSx(z.re)}
                    cy={mapSy(z.im)}
                    r="4.2"
                    fill="none"
                    stroke="#008272"
                    strokeWidth="1.8"
                  />
                ))}

                {analysis.closedLoopPoles.map((p, idx) => (
                  <g key={`p-${idx}`} transform={`translate(${mapSx(p.re)}, ${mapSy(p.im)})`}>
                    <line x1="-4.2" y1="-4.2" x2="4.2" y2="4.2" stroke="#0078D4" strokeWidth="2" />
                    <line x1="4.2" y1="-4.2" x2="-4.2" y2="4.2" stroke="#0078D4" strokeWidth="2" />
                  </g>
                ))}
              </g>

              <text x={W / 2} y={H - 8} textAnchor="middle" className="fill-[#616161] text-[8.5px]">
                Real Axis σ (s⁻¹)
              </text>
              <text
                x={11}
                y={H / 2}
                transform={`rotate(-90 11 ${H / 2})`}
                textAnchor="middle"
                className="fill-[#616161] text-[8.5px]"
              >
                Imaginary Axis jω (rad/s)
              </text>
            </svg>
          </div>

          {/* 3. Evans Root Locus (Gain Sweep K ∈ [0.01, 50]) */}
          <div className="border border-[#E0E0E0] rounded-[6px] p-2.5 bg-[#FAFAFA]">
            <div className="flex items-center justify-between mb-1">
              <span className="text-[12px] font-semibold text-[#242424]">
                Root Locus (1 + K·L(s) = 0)
              </span>
              <span className="text-[10px] font-mono-code text-[#616161]">
                K ∈ [0.01..50]
              </span>
            </div>
            <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto bg-white border border-[#E5E5E5] rounded">
              <defs>
                <clipPath id={rlClipId}>
                  <rect x={pad} y={pad} width={plotW} height={plotH} />
                </clipPath>
              </defs>
              <rect
                x={mapSx(0)}
                y={pad}
                width={W - pad - mapSx(0)}
                height={plotH}
                fill="#FDE7E9"
                fillOpacity="0.4"
              />
              <line x1={pad} y1={mapSy(0)} x2={W - pad} y2={mapSy(0)} stroke="#D1D1D1" strokeWidth="1" />
              <line x1={mapSx(0)} y1={pad} x2={mapSx(0)} y2={H - pad} stroke="#9E9E9E" strokeWidth="1" strokeDasharray="3 3" />

              <g clipPath={`url(#${rlClipId})`}>

              {/* Root locus branch trajectories */}
              {rootLocus.branches.map((br, bIdx) => {
                if (br.points.length < 2) return null;
                const d = br.points
                  .map((pt, idx) => `${idx === 0 ? 'M' : 'L'} ${mapSx(pt.re).toFixed(1)} ${mapSy(pt.im).toFixed(1)}`)
                  .join(' ');
                const color = BRANCH_COLORS[bIdx % BRANCH_COLORS.length];
                return (
                  <g key={`rl-br-${bIdx}`}>
                    <path d={d} fill="none" stroke={color} strokeWidth="1.6" strokeOpacity="0.85" />
                    {br.points.map((pt, sIdx) =>
                      sIdx % 4 === 0 ? (
                        <circle
                          key={`rl-pt-${bIdx}-${sIdx}`}
                          cx={mapSx(pt.re)}
                          cy={mapSy(pt.im)}
                          r="3.2"
                          fill="transparent"
                          className="cursor-pointer"
                          onMouseEnter={() => {
                            setHoveredBranchIdx(bIdx);
                            setHoveredStepIdx(sIdx);
                          }}
                          onMouseLeave={() => {
                            setHoveredBranchIdx(null);
                            setHoveredStepIdx(null);
                          }}
                        />
                      ) : null
                    )}
                  </g>
                );
              })}

              {/* Open-Loop Zeros (O) */}
              {rootLocus.openLoopZeros.map((z, idx) => (
                <circle
                  key={`ol-z-${idx}`}
                  cx={mapSx(z.re)}
                  cy={mapSy(z.im)}
                  r="4"
                  fill="none"
                  stroke="#008272"
                  strokeWidth="1.6"
                />
              ))}

              {/* Open-Loop Poles (X) */}
              {rootLocus.openLoopPoles.map((p, idx) => (
                <g key={`ol-p-${idx}`} transform={`translate(${mapSx(p.re)}, ${mapSy(p.im)})`}>
                  <line x1="-3.5" y1="-3.5" x2="3.5" y2="3.5" stroke="#616161" strokeWidth="1.6" />
                  <line x1="3.5" y1="-3.5" x2="-3.5" y2="3.5" stroke="#616161" strokeWidth="1.6" />
                </g>
              ))}

              {/* Active Closed-Loop Poles at K=1 (Filled Blue Diamonds) */}
              {rootLocus.currentPoles.map((p, idx) => (
                <polygon
                  key={`cl-d-${idx}`}
                  points="0,-4.5 4.5,0 0,4.5 -4.5,0"
                  transform={`translate(${mapSx(p.re)}, ${mapSy(p.im)})`}
                  fill="#0078D4"
                  stroke="#FFFFFF"
                  strokeWidth="0.9"
                />
              ))}

              {hoverPole && hoverK !== null && (
                <g>
                  <circle
                    cx={mapSx(hoverPole.re)}
                    cy={mapSy(hoverPole.im)}
                    r="4"
                    fill="#CA5010"
                    stroke="#FFFFFF"
                    strokeWidth="1"
                  />
                  <rect
                    x={pad + 4}
                    y={pad + 4}
                    width="150"
                    height="16"
                    rx="3"
                    fill="#FFFFFF"
                    stroke="#D1D1D1"
                    strokeWidth="0.8"
                  />
                  <text x={pad + 8} y={pad + 14.5} className="fill-[#242424] text-[7.5px] font-mono-code">
                    K={hoverK.toFixed(2)} | s={hoverPole.re.toFixed(2)}{hoverPole.im >= 0 ? '+' : ''}{hoverPole.im.toFixed(2)}j
                  </text>
                </g>
              )}
              </g>

              <text x={W / 2} y={H - 8} textAnchor="middle" className="fill-[#616161] text-[8.5px]">
                Real Axis σ (× OL Pole, ○ OL Zero, ◆ K=1)
              </text>
              <text
                x={11}
                y={H / 2}
                transform={`rotate(-90 11 ${H / 2})`}
                textAnchor="middle"
                className="fill-[#616161] text-[8.5px]"
              >
                Imaginary Axis jω (rad/s)
              </text>
            </svg>
          </div>
        </div>

        {showPhasePortrait && phaseTrajectory.points.length >= 2 && (() => {
          const pw = 640;
          const ph = 180;
          const ppadL = 44;
          const ppadR = 18;
          const ppadT = 16;
          const ppadB = 26;
          const xSpan = Math.max(0.2, phaseTrajectory.xMax - phaseTrajectory.xMin);
          const dxSpan = Math.max(0.2, phaseTrajectory.dxMax - phaseTrajectory.dxMin);
          const xLo = phaseTrajectory.xMin - 0.08 * xSpan;
          const xHi = phaseTrajectory.xMax + 0.08 * xSpan;
          const dxLo = phaseTrajectory.dxMin - 0.1 * dxSpan;
          const dxHi = phaseTrajectory.dxMax + 0.1 * dxSpan;
          const mapPx = (x: number) => ppadL + ((x - xLo) / (xHi - xLo)) * (pw - ppadL - ppadR);
          const mapPy = (dx: number) => ppadT + (ph - ppadT - ppadB) - ((dx - dxLo) / (dxHi - dxLo)) * (ph - ppadT - ppadB);
          const trajD = phaseTrajectory.points
            .map((pt, i) => `${i === 0 ? 'M' : 'L'} ${mapPx(pt.x).toFixed(1)} ${mapPy(pt.dx).toFixed(1)}`)
            .join(' ');
          const startPt = phaseTrajectory.points[0];
          const endPt = phaseTrajectory.points[phaseTrajectory.points.length - 1];
          return (
            <div className="px-4 pb-3">
              <div className="border border-[#E0E0E0] rounded-[6px] p-2.5 bg-[#FAFAFA]">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                  <span className="text-[12px] font-semibold text-[#242424]">
                    XY Phase Portrait (x vs dx/dt) — {xySinkBlock ? `${xySinkBlock.title} (${xySinkBlock.id})` : 'System Output y(t)'}
                  </span>
                  <span className="text-[10.5px] font-mono-code text-[#616161] tabular-nums">
                    x∈[{phaseTrajectory.xMin.toFixed(2)}, {phaseTrajectory.xMax.toFixed(2)}] · dx/dt∈[{phaseTrajectory.dxMin.toFixed(2)}, {phaseTrajectory.dxMax.toFixed(2)}] · Final ‖(x,ẋ)‖={phaseTrajectory.finalRadius.toFixed(3)}
                  </span>
                </div>
                <svg viewBox={`0 0 ${pw} ${ph}`} className="w-full h-[155px] bg-white border border-[#E5E5E5] rounded">
                  <defs>
                    <clipPath id={phaseClipId}>
                      <rect x={ppadL} y={ppadT} width={pw - ppadL - ppadR} height={ph - ppadT - ppadB} />
                    </clipPath>
                  </defs>
                  {xLo <= 0 && xHi >= 0 && (
                    <line x1={mapPx(0)} y1={ppadT} x2={mapPx(0)} y2={ph - ppadB} stroke="#D1D1D1" strokeWidth="1" strokeDasharray="3 3" />
                  )}
                  {dxLo <= 0 && dxHi >= 0 && (
                    <line x1={ppadL} y1={mapPy(0)} x2={pw - ppadR} y2={mapPy(0)} stroke="#D1D1D1" strokeWidth="1" strokeDasharray="3 3" />
                  )}
                  <rect x={ppadL} y={ppadT} width={pw - ppadL - ppadR} height={ph - ppadT - ppadB} fill="none" stroke="#CCCCCC" strokeWidth="0.9" />
                  <g clipPath={`url(#${phaseClipId})`}>
                    <path d={trajD} fill="none" stroke="#0078D4" strokeWidth="1.8" />
                    <circle cx={mapPx(startPt.x)} cy={mapPy(startPt.dx)} r="3.8" fill="#107C10" stroke="#FFFFFF" strokeWidth="1" />
                    <circle cx={mapPx(endPt.x)} cy={mapPy(endPt.dx)} r="3.8" fill="#C42B1C" stroke="#FFFFFF" strokeWidth="1" />
                  </g>
                  <text x={(ppadL + pw - ppadR) / 2} y={ph - 6} textAnchor="middle" className="fill-[#616161] text-[9px]">
                    State x(t) (Green: t=0, Red: t=Tsim)
                  </text>
                  <text
                    x={13}
                    y={ph / 2}
                    transform={`rotate(-90 13 ${ph / 2})`}
                    textAnchor="middle"
                    className="fill-[#616161] text-[9px]"
                  >
                    dx/dt
                  </text>
                </svg>
              </div>
            </div>
          );
        })()}

        {/* Summary Strip */}
        <div className="px-4 pb-4 flex flex-wrap items-center justify-between gap-3 text-[12px] tabular-nums">
          <div className="flex flex-wrap items-center gap-4">
            <span>
              <strong>Gain Margin:</strong> {formatMarginDb(analysis.gainMarginDb)}
            </span>
            <span>
              <strong>Phase Margin:</strong> {formatPhaseMargin(analysis.phaseMarginDeg)}
            </span>
            <span>
              <strong>Damping (ζ):</strong> {analysis.dampingRatio.toFixed(3)}
            </span>
            <span>
              <strong>Nyquist (Z=N+P):</strong> Z={nyquistCriterion.Z}, N={nyquistCriterion.N}, P={nyquistCriterion.P}
            </span>
            <span
              className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                analysis.isStable
                  ? 'bg-[#DFF6DD] text-[#107C10]'
                  : 'bg-[#FDE7E9] text-[#C42B1C]'
              }`}
            >
              {analysis.isStable ? 'BIBO Stable (All Poles LHP)' : 'Unstable'}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="h-[28px] px-4 rounded-[4px] bg-[#0078D4] hover:bg-[#106EBE] text-white text-[12px] font-semibold cursor-pointer"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
};
