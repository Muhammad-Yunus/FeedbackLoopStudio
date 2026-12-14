import React, { useMemo, useState } from 'react';
import { Dismiss16Regular } from '@fluentui/react-icons';
import { computeRootLocus } from '../engine/controlMath';
import type { StabilityAnalysis } from '../types/control';

interface NyquistModalProps {
  open: boolean;
  onClose: () => void;
  analysis: StabilityAnalysis;
  kp: number;
  ki: number;
  kd: number;
}

const BRANCH_COLORS = ['#0078D4', '#008272', '#8764B8', '#CA5010', '#107C10', '#D13438'];

export const NyquistModal: React.FC<NyquistModalProps> = ({
  open,
  onClose,
  analysis,
  kp,
  ki,
  kd,
}) => {
  const [hoveredBranchIdx, setHoveredBranchIdx] = useState<number | null>(null);
  const [hoveredStepIdx, setHoveredStepIdx] = useState<number | null>(null);

  const rootLocus = useMemo(
    () => computeRootLocus(analysis.openLoopNum, analysis.openLoopDen),
    [analysis.openLoopNum, analysis.openLoopDen]
  );

  if (!open) return null;

  // Shared plot dimensions
  const W = 310;
  const H = 264;
  const pad = 32;
  const plotW = W - 2 * pad;
  const plotH = H - 2 * pad;
  const range = 2.6;

  const mapNx = (re: number) =>
    pad + ((Math.max(-range, Math.min(range, re)) + range) / (2 * range)) * plotW;
  const mapNy = (im: number) =>
    pad + plotH - ((Math.max(-range, Math.min(range, im)) + range) / (2 * range)) * plotH;

  const nyquistPts = analysis.bodeData.filter(
    (p) => Math.abs(p.re) <= range * 1.4 && Math.abs(p.im) <= range * 1.4
  );
  const posPath = nyquistPts
    .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${mapNx(p.re).toFixed(1)} ${mapNy(p.im).toFixed(1)}`)
    .join(' ');
  const negPath = nyquistPts
    .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${mapNx(p.re).toFixed(1)} ${mapNy(-p.im).toFixed(1)}`)
    .join(' ');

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
  const poleRange = Math.min(18, Math.ceil(maxAbsCoord));

  const mapSx = (re: number) =>
    pad + ((Math.max(-poleRange, Math.min(poleRange, re)) + poleRange) / (2 * poleRange)) * plotW;
  const mapSy = (im: number) =>
    pad + plotH - ((Math.max(-poleRange, Math.min(poleRange, im)) + poleRange) / (2 * poleRange)) * plotH;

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
        <div className="h-[42px] px-4 bg-[#F3F3F3] border-b border-[#E0E0E0] flex items-center justify-between">
          <div>
            <span className="text-[13.5px] font-semibold text-[#242424]">
              Nyquist, S-Plane Pole-Zero &amp; Root Locus Analyzer
            </span>
            <span className="ml-2 text-[11px] font-mono-code text-[#616161]">
              Kp={kp.toFixed(2)}, Ki={ki.toFixed(2)}, Kd={kd.toFixed(2)}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-7 h-7 rounded-[4px] flex items-center justify-center text-[#616161] hover:bg-[#E5E5E5] cursor-pointer"
          >
            <Dismiss16Regular className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 grid grid-cols-1 lg:grid-cols-3 gap-3.5">
          {/* 1. Nyquist Contour */}
          <div className="border border-[#E0E0E0] rounded-[6px] p-2.5 bg-[#FAFAFA]">
            <div className="text-[12px] font-semibold text-[#242424] mb-1">
              Nyquist Diagram L(jω)
            </div>
            <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto bg-white border border-[#E5E5E5] rounded">
              <line x1={pad} y1={mapNy(0)} x2={W - pad} y2={mapNy(0)} stroke="#D1D1D1" strokeWidth="1" />
              <line x1={mapNx(0)} y1={pad} x2={mapNx(0)} y2={H - pad} stroke="#D1D1D1" strokeWidth="1" />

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

              <text x={W / 2} y={H - 8} textAnchor="middle" className="fill-[#616161] text-[8.5px]">
                Real Axis Re(L(jω))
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

          {/* 3. Evans Root Locus (Gain Sweep K ∈ [0.02, 25]) */}
          <div className="border border-[#E0E0E0] rounded-[6px] p-2.5 bg-[#FAFAFA]">
            <div className="flex items-center justify-between mb-1">
              <span className="text-[12px] font-semibold text-[#242424]">
                Root Locus (1 + K·L(s) = 0)
              </span>
              <span className="text-[10px] font-mono-code text-[#616161]">
                K ∈ [0.02..25]
              </span>
            </div>
            <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto bg-white border border-[#E5E5E5] rounded">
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

        {/* Summary Strip */}
        <div className="px-4 pb-4 flex flex-wrap items-center justify-between gap-3 text-[12px] tabular-nums">
          <div className="flex flex-wrap items-center gap-4">
            <span>
              <strong>Gain Margin:</strong> {analysis.gainMarginDb.toFixed(1)} dB
            </span>
            <span>
              <strong>Phase Margin:</strong> {analysis.phaseMarginDeg >= 0 ? '+' : ''}
              {analysis.phaseMarginDeg.toFixed(1)}°
            </span>
            <span>
              <strong>Damping (ζ):</strong> {analysis.dampingRatio.toFixed(3)}
            </span>
            <span>
              <strong>Dominant Poles:</strong> {analysis.closedLoopPoles.length}
            </span>
            <span
              className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                analysis.isStable
                  ? 'bg-[#DFF6DD] text-[#107C10]'
                  : 'bg-[#FDE7E9] text-[#C42B1C]'
              }`}
            >
              {analysis.isStable ? 'BIBO Stable (All Poles LHP)' : 'Unstable (RHP Poles)'}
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
