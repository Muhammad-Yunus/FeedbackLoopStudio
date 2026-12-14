import React from 'react';
import { Dismiss16Regular } from '@fluentui/react-icons';
import type { StabilityAnalysis } from '../types/control';

interface NyquistModalProps {
  open: boolean;
  onClose: () => void;
  analysis: StabilityAnalysis;
  kp: number;
  ki: number;
  kd: number;
}

export const NyquistModal: React.FC<NyquistModalProps> = ({
  open,
  onClose,
  analysis,
  kp,
  ki,
  kd,
}) => {
  if (!open) return null;

  // Nyquist Contour Plot bounds
  const W = 340;
  const H = 290;
  const pad = 34;
  const plotW = W - 2 * pad;
  const plotH = H - 2 * pad;
  const range = 2.6; // [-2.6, 2.6]

  const mapNx = (re: number) => pad + ((Math.max(-range, Math.min(range, re)) + range) / (2 * range)) * plotW;
  const mapNy = (im: number) => pad + plotH - ((Math.max(-range, Math.min(range, im)) + range) / (2 * range)) * plotH;

  const nyquistPts = analysis.bodeData.filter(
    (p) => Math.abs(p.re) <= range * 1.4 && Math.abs(p.im) <= range * 1.4
  );
  const posPath = nyquistPts
    .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${mapNx(p.re).toFixed(1)} ${mapNy(p.im).toFixed(1)}`)
    .join(' ');
  const negPath = nyquistPts
    .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${mapNx(p.re).toFixed(1)} ${mapNy(-p.im).toFixed(1)}`)
    .join(' ');

  // S-plane Pole-Zero bounds
  const poleRange = 6.5;
  const mapSx = (re: number) => pad + ((Math.max(-poleRange, Math.min(poleRange, re)) + poleRange) / (2 * poleRange)) * plotW;
  const mapSy = (im: number) => pad + plotH - ((Math.max(-poleRange, Math.min(poleRange, im)) + poleRange) / (2 * poleRange)) * plotH;

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 bg-black/25 flex items-center justify-center z-50 p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[780px] bg-white border border-[#E0E0E0] rounded-[8px] fluent-elevation-8 overflow-hidden"
      >
        <div className="h-[42px] px-4 bg-[#F3F3F3] border-b border-[#E0E0E0] flex items-center justify-between">
          <div>
            <span className="text-[13.5px] font-semibold text-[#242424]">
              Nyquist &amp; S-Plane Pole-Zero Stability Analysis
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

        <div className="p-4 grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* Nyquist Contour */}
          <div className="border border-[#E0E0E0] rounded-[6px] p-3 bg-[#FAFAFA]">
            <div className="text-[12px] font-semibold text-[#242424] mb-1">
              Nyquist Diagram L(jω)
            </div>
            <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto bg-white border border-[#E5E5E5] rounded">
              <line x1={pad} y1={mapNy(0)} x2={W - pad} y2={mapNy(0)} stroke="#D1D1D1" strokeWidth="1" />
              <line x1={mapNx(0)} y1={pad} x2={mapNx(0)} y2={H - pad} stroke="#D1D1D1" strokeWidth="1" />

              {/* Unit Circle */}
              <circle
                cx={mapNx(0)}
                cy={mapNy(0)}
                r={(1 / (2 * range)) * plotW}
                fill="none"
                stroke="#C8C8C8"
                strokeWidth="1"
                strokeDasharray="3 3"
              />

              {/* Critical Point (-1, 0) */}
              <g transform={`translate(${mapNx(-1)}, ${mapNy(0)})`}>
                <line x1="-4" y1="-4" x2="4" y2="4" stroke="#C42B1C" strokeWidth="1.8" />
                <line x1="4" y1="-4" x2="-4" y2="4" stroke="#C42B1C" strokeWidth="1.8" />
                <text x="6" y="-6" className="fill-[#C42B1C] text-[9px] font-semibold">
                  (-1, 0)
                </text>
              </g>

              <path d={posPath} fill="none" stroke="#0078D4" strokeWidth="1.8" />
              <path d={negPath} fill="none" stroke="#008272" strokeWidth="1.2" strokeDasharray="3 3" />

              <text x={W / 2} y={H - 8} textAnchor="middle" className="fill-[#616161] text-[9px]">
                Real Axis Re(L(jω))
              </text>
              <text
                x={12}
                y={H / 2}
                transform={`rotate(-90 12 ${H / 2})`}
                textAnchor="middle"
                className="fill-[#616161] text-[9px]"
              >
                Imaginary Axis Im(L(jω))
              </text>
            </svg>
          </div>

          {/* S-Plane Pole-Zero Map */}
          <div className="border border-[#E0E0E0] rounded-[6px] p-3 bg-[#FAFAFA]">
            <div className="text-[12px] font-semibold text-[#242424] mb-1">
              Closed-Loop Pole-Zero Map (s-plane)
            </div>
            <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto bg-white border border-[#E5E5E5] rounded">
              {/* RHP Instability Region shading */}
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

              {/* Closed-Loop Zeros (O) */}
              {analysis.closedLoopZeros.map((z, idx) => (
                <circle
                  key={`z-${idx}`}
                  cx={mapSx(z.re)}
                  cy={mapSy(z.im)}
                  r="4.5"
                  fill="none"
                  stroke="#008272"
                  strokeWidth="1.8"
                />
              ))}

              {/* Closed-Loop Poles (X) */}
              {analysis.closedLoopPoles.map((p, idx) => (
                <g key={`p-${idx}`} transform={`translate(${mapSx(p.re)}, ${mapSy(p.im)})`}>
                  <line x1="-4.5" y1="-4.5" x2="4.5" y2="4.5" stroke="#0078D4" strokeWidth="2" />
                  <line x1="4.5" y1="-4.5" x2="-4.5" y2="4.5" stroke="#0078D4" strokeWidth="2" />
                </g>
              ))}

              <text x={W / 2} y={H - 8} textAnchor="middle" className="fill-[#616161] text-[9px]">
                Real Axis σ (s⁻¹)
              </text>
              <text
                x={12}
                y={H / 2}
                transform={`rotate(-90 12 ${H / 2})`}
                textAnchor="middle"
                className="fill-[#616161] text-[9px]"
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
              <strong>Phase Margin:</strong> +{analysis.phaseMarginDeg.toFixed(1)}°
            </span>
            <span>
              <strong>Damping (ζ):</strong> {analysis.dampingRatio.toFixed(3)}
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
