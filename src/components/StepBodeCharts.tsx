import React, { useId, useState } from 'react';
import type { BodePoint, RobustnessEnvelopePoint, StepPoint } from '../types/control';

interface StepPlotProps {
  stepData: StepPoint[];
  overshootPct: number;
  peakTime: number;
  peakValue: number;
  settlingTime: number;
  maxTime?: number;
  isStepLike?: boolean;
  showRef?: boolean;
  showControl?: boolean;
  showError?: boolean;
  large?: boolean;
  baselineStepData?: StepPoint[] | null;
  robustnessEnvelope?: RobustnessEnvelopePoint[] | null;
  hardwareStepData?: StepPoint[] | null;
}

export const StepResponseChart: React.FC<StepPlotProps> = ({
  stepData,
  overshootPct,
  peakTime,
  peakValue,
  settlingTime,
  maxTime = 2.5,
  isStepLike = true,
  showRef = false,
  showControl = false,
  showError = false,
  large = false,
  baselineStepData = null,
  robustnessEnvelope = null,
  hardwareStepData = null,
}) => {
  const clipId = useId();
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [cursorAIdx, setCursorAIdx] = useState<number | null>(null);
  const [cursorBIdx, setCursorBIdx] = useState<number | null>(null);

  const W = large ? 540 : 272;
  const H = large ? 260 : 146;
  const padL = 36;
  const padR = 12;
  const padT = 18;
  const padB = 26;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const visiblePts = stepData.filter((p) => p.t <= maxTime + 0.02);
  const visibleBaseline = baselineStepData
    ? baselineStepData.filter((p) => p.t <= maxTime + 0.02)
    : null;
  const visibleEnv = robustnessEnvelope
    ? robustnessEnvelope.filter((p) => p.t <= maxTime + 0.02)
    : null;
  const visibleHw = hardwareStepData
    ? hardwareStepData.filter((p) => p.t <= maxTime + 0.02)
    : null;

  const allVals = visiblePts.map((p) => p.y);
  if (visibleBaseline) allVals.push(...visibleBaseline.map((p) => p.y));
  if (visibleHw) allVals.push(...visibleHw.map((p) => p.y));
  if (visibleEnv) {
    allVals.push(...visibleEnv.map((p) => p.minY), ...visibleEnv.map((p) => p.maxY));
  }
  if (showRef) allVals.push(...visiblePts.map((p) => p.r));
  if (showError) allVals.push(...visiblePts.map((p) => p.e));
  if (showControl) allVals.push(...visiblePts.map((p) => p.u));

  const targetRef = stepData.length > 0 ? stepData[stepData.length - 1].r : 1.0;
  const rawMin = Math.min(0, ...allVals);
  const rawMax = Math.max(0.25, targetRef * 1.15, isStepLike ? peakValue + 0.05 : 0.25, ...allVals);
  const yMin = rawMin < -0.02 ? Math.floor(rawMin * 10) / 10 : 0;
  const yMax = Math.max(yMin + 0.5, Math.ceil(rawMax * 10) / 10);

  const mapX = (t: number) => padL + (Math.min(maxTime, Math.max(0, t)) / maxTime) * plotW;
  const mapY = (y: number) => padT + plotH - ((y - yMin) / Math.max(1e-6, yMax - yMin)) * plotH;

  const pathY = visiblePts
    .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${mapX(p.t).toFixed(1)} ${mapY(p.y).toFixed(1)}`)
    .join(' ');
  const pathBaseline =
    visibleBaseline && visibleBaseline.length > 1
      ? visibleBaseline
          .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${mapX(p.t).toFixed(1)} ${mapY(p.y).toFixed(1)}`)
          .join(' ')
      : '';
  const pathEnvelope =
    visibleEnv && visibleEnv.length > 1
      ? [
          ...visibleEnv.map(
            (p, idx) => `${idx === 0 ? 'M' : 'L'} ${mapX(p.t).toFixed(1)} ${mapY(p.maxY).toFixed(1)}`
          ),
          ...[...visibleEnv]
            .reverse()
            .map((p) => `L ${mapX(p.t).toFixed(1)} ${mapY(p.minY).toFixed(1)}`),
          'Z',
        ].join(' ')
      : '';

  const pathRef = showRef
    ? visiblePts
        .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${mapX(p.t).toFixed(1)} ${mapY(p.r).toFixed(1)}`)
        .join(' ')
    : '';
  const pathErr = showError
    ? visiblePts
        .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${mapX(p.t).toFixed(1)} ${mapY(p.e).toFixed(1)}`)
        .join(' ')
    : '';
  const pathCtrl = showControl
    ? visiblePts
        .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${mapX(p.t).toFixed(1)} ${mapY(p.u).toFixed(1)}`)
        .join(' ')
    : '';
  const pathHw =
    visibleHw && visibleHw.length > 1
      ? visibleHw
          .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${mapX(p.t).toFixed(1)} ${mapY(p.y).toFixed(1)}`)
          .join(' ')
      : '';

  const refY = mapY(targetRef);
  const peakX = mapX(peakTime);
  const peakYPos = mapY(peakValue);
  const settleX = mapX(Math.min(maxTime, settlingTime));

  const yTicks = [
    yMin,
    yMin + (yMax - yMin) * 0.25,
    yMin + (yMax - yMin) * 0.5,
    yMin + (yMax - yMin) * 0.75,
    targetRef,
    yMax,
  ]
    .filter(
      (v, idx, arr) =>
        v >= yMin - 0.01 &&
        v <= yMax + 0.01 &&
        arr.findIndex((x) => Math.abs(x - v) < Math.max(0.03, (yMax - yMin) * 0.06)) === idx
    )
    .sort((a, b) => a - b);
  const xTicks = [0, 0.2, 0.4, 0.6, 0.8, 1.0].map((f) => Number((f * maxTime).toFixed(2)));

  const findNearestIndex = (e: React.MouseEvent<SVGSVGElement>): number | null => {
    if (visiblePts.length === 0) return null;
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = ((e.clientX - rect.left) / rect.width) * W;
    const tHover = ((relX - padL) / plotW) * maxTime;
    if (tHover < 0 || tHover > maxTime) return null;
    let best = 0;
    let bestDist = Infinity;
    for (let i = 0; i < visiblePts.length; i++) {
      const d = Math.abs(visiblePts[i].t - tHover);
      if (d < bestDist) {
        bestDist = d;
        best = i;
      }
    }
    return best;
  };

  const handleMouseMove = (e: React.MouseEvent<SVGSVGElement>) => {
    setHoverIdx(findNearestIndex(e));
  };

  const handleClickPlot = (e: React.MouseEvent<SVGSVGElement>) => {
    const idx = findNearestIndex(e);
    if (idx === null) return;
    if (cursorAIdx === null) {
      setCursorAIdx(idx);
    } else if (cursorBIdx === null) {
      setCursorBIdx(idx);
    } else {
      setCursorAIdx(idx);
      setCursorBIdx(null);
    }
  };

  const hovered = hoverIdx !== null ? visiblePts[hoverIdx] : null;
  const cursorA = cursorAIdx !== null && cursorAIdx < visiblePts.length ? visiblePts[cursorAIdx] : null;
  const cursorB = cursorBIdx !== null && cursorBIdx < visiblePts.length ? visiblePts[cursorBIdx] : null;

  return (
    <div className="w-full">
      <div className="flex items-center justify-between mb-0.5 gap-2">
        <span className="text-[10.5px] font-semibold text-[#242424] mx-auto">
          {isStepLike ? 'Step Response' : 'Time Response'}
        </span>
        {visibleHw && visibleHw.length > 1 && (
          <span className="text-[9.5px] font-semibold text-[#107C10] whitespace-nowrap">
            ● STM32 RX
          </span>
        )}
        {(cursorA || cursorB) && (
          <button
            type="button"
            onClick={() => {
              setCursorAIdx(null);
              setCursorBIdx(null);
            }}
            className="text-[9.5px] text-[#0078D4] hover:underline cursor-pointer"
          >
            Clear Cursors
          </button>
        )}
      </div>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="w-full h-auto block cursor-crosshair"
        onMouseMove={handleMouseMove}
        onClick={handleClickPlot}
        onMouseLeave={() => setHoverIdx(null)}
      >
        <defs>
          <clipPath id={clipId}>
            <rect x={padL} y={padT} width={plotW} height={plotH} />
          </clipPath>
        </defs>
        {yTicks.map((tick) => {
          const py = mapY(tick);
          return (
            <g key={tick}>
              <line
                x1={padL}
                y1={py}
                x2={W - padR}
                y2={py}
                stroke={Math.abs(tick - targetRef) < 0.02 ? '#8C8C8C' : '#EDEDED'}
                strokeWidth={Math.abs(tick - targetRef) < 0.02 ? '0.9' : '0.8'}
                strokeDasharray={Math.abs(tick - targetRef) < 0.02 ? '3 3' : undefined}
              />
              <text
                x={padL - 4}
                y={py + 3}
                textAnchor="end"
                className="fill-[#616161] text-[8px] tabular-nums"
              >
                {Math.abs(tick) < 1e-3 ? '0' : tick.toFixed(1)}
              </text>
            </g>
          );
        })}

        {xTicks.map((tick) => {
          const px = mapX(tick);
          return (
            <g key={tick}>
              <line
                x1={px}
                y1={padT}
                x2={px}
                y2={padT + plotH}
                stroke="#EDEDED"
                strokeWidth="0.8"
              />
              <text
                x={px}
                y={padT + plotH + 10}
                textAnchor="middle"
                className="fill-[#616161] text-[8px] tabular-nums"
              >
                {tick === 0 ? '0' : tick.toFixed(1)}
              </text>
            </g>
          );
        })}

        <rect
          x={padL}
          y={padT}
          width={plotW}
          height={plotH}
          fill="none"
          stroke="#BDBDBD"
          strokeWidth="0.9"
        />

        <text
          x={9}
          y={padT + plotH / 2}
          transform={`rotate(-90 9 ${padT + plotH / 2})`}
          textAnchor="middle"
          className="fill-[#242424] text-[8.5px] font-medium"
        >
          Amplitude
        </text>
        <text
          x={padL + plotW / 2}
          y={H - 3}
          textAnchor="middle"
          className="fill-[#242424] text-[8.5px] font-medium"
        >
          Time (s)
        </text>

        <g clipPath={`url(#${clipId})`}>
          {/* Robustness ±20% Uncertainty Envelope */}
          {pathEnvelope && (
            <path d={pathEnvelope} fill="#0078D4" fillOpacity="0.14" stroke="none" />
          )}

          {/* Pinned Baseline Ghost Curve */}
          {pathBaseline && (
            <path
              d={pathBaseline}
              fill="none"
              stroke="#8C8C8C"
              strokeWidth="1.35"
              strokeDasharray="4 3"
            />
          )}

          {isStepLike && overshootPct > 1.0 && peakTime <= maxTime && !showControl && (
            <g>
              <line
                x1={peakX}
                y1={peakYPos}
                x2={peakX}
                y2={refY}
                stroke="#616161"
                strokeWidth="0.8"
                strokeDasharray="2 2"
              />
              <line
                x1={Math.min(W - padR - 45, peakX + 12)}
                y1={peakYPos}
                x2={Math.min(W - padR - 45, peakX + 12)}
                y2={refY}
                stroke="#424242"
                strokeWidth="0.9"
              />
              <text
                x={Math.min(W - padR - 42, peakX + 16)}
                y={Math.max(padT + 8, Math.min(padT + plotH - 6, (peakYPos + refY) / 2 + 2))}
                className="fill-[#242424] text-[7.8px] font-medium"
              >
                Overshoot ({overshootPct.toFixed(1)}%)
              </text>
            </g>
          )}

          {isStepLike && settlingTime > 0.15 && settlingTime <= maxTime && !showControl && (
            <g>
              <line
                x1={settleX}
                y1={padT + 6}
                x2={settleX}
                y2={padT + plotH}
                stroke="#616161"
                strokeWidth="0.8"
                strokeDasharray="2.5 2.5"
              />
              <line
                x1={padL + 2}
                y1={padT + plotH - 13}
                x2={settleX - 2}
                y2={padT + plotH - 13}
                stroke="#424242"
                strokeWidth="0.85"
              />
              <text
                x={(padL + settleX) / 2}
                y={padT + plotH - 4}
                textAnchor="middle"
                className="fill-[#242424] text-[7.8px] font-medium"
              >
                Settling time ({settlingTime.toFixed(2)}s)
              </text>
            </g>
          )}

          {showRef && <path d={pathRef} fill="none" stroke="#9E9E9E" strokeWidth="1.2" strokeDasharray="4 3" />}
          {showControl && <path d={pathCtrl} fill="none" stroke="#C42B1C" strokeWidth="1.3" />}
          {showError && <path d={pathErr} fill="none" stroke="#008272" strokeWidth="1.3" />}
          <path d={pathY} fill="none" stroke="#0078D4" strokeWidth="1.75" strokeLinejoin="round" />
          {pathHw && (
            <path d={pathHw} fill="none" stroke="#107C10" strokeWidth="1.6" strokeLinejoin="round" />
          )}
        </g>

        {/* Dual Scope Cursors A & B */}
        {cursorA && (
          <g>
            <line
              x1={mapX(cursorA.t)}
              y1={padT}
              x2={mapX(cursorA.t)}
              y2={padT + plotH}
              stroke="#008272"
              strokeWidth="1.1"
              strokeDasharray="3 2"
            />
            <circle
              cx={mapX(cursorA.t)}
              cy={mapY(cursorA.y)}
              r="3.2"
              fill="#008272"
              stroke="#FFFFFF"
              strokeWidth="1"
            />
            <text
              x={mapX(cursorA.t) + 3}
              y={padT + 9}
              className="fill-[#008272] text-[8px] font-bold"
            >
              A
            </text>
          </g>
        )}
        {cursorB && (
          <g>
            <line
              x1={mapX(cursorB.t)}
              y1={padT}
              x2={mapX(cursorB.t)}
              y2={padT + plotH}
              stroke="#8764B8"
              strokeWidth="1.1"
              strokeDasharray="3 2"
            />
            <circle
              cx={mapX(cursorB.t)}
              cy={mapY(cursorB.y)}
              r="3.2"
              fill="#8764B8"
              stroke="#FFFFFF"
              strokeWidth="1"
            />
            <text
              x={mapX(cursorB.t) + 3}
              y={padT + 9}
              className="fill-[#8764B8] text-[8px] font-bold"
            >
              B
            </text>
          </g>
        )}

        {hovered && (
          <g>
            <line
              x1={mapX(hovered.t)}
              y1={padT}
              x2={mapX(hovered.t)}
              y2={padT + plotH}
              stroke="#0078D4"
              strokeWidth="0.8"
              strokeDasharray="2 2"
            />
            <circle
              cx={mapX(hovered.t)}
              cy={mapY(hovered.y)}
              r="3"
              fill="#0078D4"
              stroke="#FFFFFF"
              strokeWidth="1"
            />
            <rect
              x={Math.min(W - padR - 68, mapX(hovered.t) + 5)}
              y={padT + 3}
              width="65"
              height="16"
              rx="3"
              fill="#FFFFFF"
              stroke="#D1D1D1"
              strokeWidth="0.8"
            />
            <text
              x={Math.min(W - padR - 64, mapX(hovered.t) + 9)}
              y={padT + 13.5}
              className="fill-[#242424] text-[7.5px] font-mono-code"
            >
              t={hovered.t.toFixed(2)} y={hovered.y.toFixed(2)}
            </text>
          </g>
        )}
      </svg>

      {/* Dual Cursor Delta Telemetry Readout */}
      {(cursorA || cursorB) && (
        <div className="mt-1 px-2 py-1 rounded-[4px] bg-[#F8F8F8] border border-[#E5E5E5] font-mono-code text-[9.5px] text-[#242424] flex flex-wrap items-center justify-between gap-x-2 tabular-nums">
          {cursorA && (
            <span className="text-[#008272]">
              A({cursorA.t.toFixed(2)}s, {cursorA.y.toFixed(3)})
            </span>
          )}
          {cursorB && (
            <span className="text-[#8764B8]">
              B({cursorB.t.toFixed(2)}s, {cursorB.y.toFixed(3)})
            </span>
          )}
          {cursorA && cursorB && (
            <span className="font-semibold text-[#242424]">
              Δt={(cursorB.t - cursorA.t).toFixed(2)}s | Δy={(cursorB.y - cursorA.y).toFixed(3)}
              {Math.abs(cursorB.t - cursorA.t) > 1e-4 &&
                ` | m=${((cursorB.y - cursorA.y) / (cursorB.t - cursorA.t)).toFixed(2)}/s`}
            </span>
          )}
        </div>
      )}
    </div>
  );
};

interface BodePlotProps {
  bodeData: BodePoint[];
  phaseMarginDeg: number;
  gainCrossoverFreq: number;
  large?: boolean;
}

export const BodePlotChart: React.FC<BodePlotProps> = ({
  bodeData,
  phaseMarginDeg,
  gainCrossoverFreq,
  large = false,
}) => {
  const clipId = useId();
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const W = large ? 540 : 272;
  const H = large ? 260 : 148;
  const padL = 36;
  const padR = 32;
  const padT = 14;
  const padB = 26;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const logMin = -1;
  const logMax = 3;
  const magMin = -100;
  const magMax = 100;

  const maxAbsPhase = Math.max(
    180,
    ...bodeData.map((p) => (Number.isFinite(p.phaseDeg) ? Math.abs(p.phaseDeg) : 0))
  );
  const phSpan = Math.max(300, Math.ceil(maxAbsPhase / 150) * 150);
  const phMin = -phSpan;
  const phMax = phSpan;

  const mapX = (omega: number) => {
    const lw = Math.log10(Math.max(0.1, Math.min(1000, omega)));
    return padL + ((lw - logMin) / (logMax - logMin)) * plotW;
  };
  const mapMagY = (db: number) =>
    padT + plotH - ((db - magMin) / (magMax - magMin)) * plotH;
  const mapPhY = (deg: number) =>
    padT + plotH - ((deg - phMin) / (phMax - phMin)) * plotH;

  const magPath = bodeData
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${mapX(p.omega).toFixed(1)} ${mapMagY(p.magDb).toFixed(1)}`)
    .join(' ');

  const phasePath = bodeData
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${mapX(p.omega).toFixed(1)} ${mapPhY(p.phaseDeg).toFixed(1)}`)
    .join(' ');

  const magTicks = [-100, -50, 0, 50, 100];
  const phTicks = [-phSpan, -phSpan / 2, 0, phSpan / 2, phSpan];
  const freqTicks = [0.1, 1, 10, 100, 1000];

  const handleMouseMove = (e: React.MouseEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = ((e.clientX - rect.left) / rect.width) * W;
    const norm = (relX - padL) / plotW;
    if (norm < 0 || norm > 1) {
      setHoverIdx(null);
      return;
    }
    const idx = Math.min(bodeData.length - 1, Math.max(0, Math.round(norm * (bodeData.length - 1))));
    setHoverIdx(idx);
  };

  const hovered = hoverIdx !== null ? bodeData[hoverIdx] : null;
  const hasRealGainCrossover = gainCrossoverFreq > 0 && Number.isFinite(phaseMarginDeg);
  const gcX = hasRealGainCrossover ? mapX(gainCrossoverFreq) : 0;
  let gcActualPhaseDeg = hasRealGainCrossover ? -180 + phaseMarginDeg : 0;
  if (hasRealGainCrossover && bodeData.length >= 2) {
    for (let i = 1; i < bodeData.length; i++) {
      const a = bodeData[i - 1];
      const b = bodeData[i];
      if (
        (a.omega <= gainCrossoverFreq && b.omega >= gainCrossoverFreq) ||
        (a.omega >= gainCrossoverFreq && b.omega <= gainCrossoverFreq)
      ) {
        const span = Math.max(1e-9, Math.abs(b.omega - a.omega));
        const frac = Math.abs(gainCrossoverFreq - a.omega) / span;
        gcActualPhaseDeg = a.phaseDeg + frac * (b.phaseDeg - a.phaseDeg);
        break;
      }
    }
  }
  const gcWrapCycles = hasRealGainCrossover
    ? Math.round((-180 - (gcActualPhaseDeg - phaseMarginDeg)) / 360)
    : 0;
  const gcRef180Deg = -180 - 360 * gcWrapCycles;
  const gcPhY = hasRealGainCrossover ? mapPhY(gcActualPhaseDeg) : 0;
  const gcRefY = hasRealGainCrossover ? mapPhY(gcRef180Deg) : 0;

  return (
    <div className="w-full">
      <div className="text-center text-[10.5px] font-semibold text-[#242424] mb-0.5">
        Bode Magnitude &amp; Phase
      </div>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="w-full h-auto block cursor-crosshair"
        onMouseMove={handleMouseMove}
        onMouseLeave={() => setHoverIdx(null)}
      >
        <defs>
          <clipPath id={clipId}>
            <rect x={padL} y={padT} width={plotW} height={plotH} />
          </clipPath>
        </defs>
        {magTicks.map((tick, idx) => {
          const py = mapMagY(tick);
          return (
            <g key={tick}>
              <line
                x1={padL}
                y1={py}
                x2={W - padR}
                y2={py}
                stroke={tick === 0 ? '#BDBDBD' : '#EDEDED'}
                strokeWidth="0.8"
                strokeDasharray={tick === 0 ? '3 3' : undefined}
              />
              <text
                x={padL - 4}
                y={py + 3}
                textAnchor="end"
                className="fill-[#616161] text-[7.8px] tabular-nums"
              >
                {tick}
              </text>
              <text
                x={W - padR + 4}
                y={py + 3}
                textAnchor="start"
                className="fill-[#616161] text-[7.8px] tabular-nums"
              >
                {Math.round(phTicks[idx])}
              </text>
            </g>
          );
        })}

        {freqTicks.map((w) => {
          const px = mapX(w);
          return (
            <g key={w}>
              <line x1={px} y1={padT} x2={px} y2={padT + plotH} stroke="#EDEDED" strokeWidth="0.8" />
              <text
                x={px}
                y={padT + plotH + 10}
                textAnchor="middle"
                className="fill-[#616161] text-[7.8px] tabular-nums"
              >
                {w}
              </text>
            </g>
          );
        })}

        <rect
          x={padL}
          y={padT}
          width={plotW}
          height={plotH}
          fill="none"
          stroke="#BDBDBD"
          strokeWidth="0.9"
        />

        <text
          x={8}
          y={padT + plotH / 2}
          transform={`rotate(-90 8 ${padT + plotH / 2})`}
          textAnchor="middle"
          className="fill-[#242424] text-[8px] font-medium"
        >
          Magnitude (dB)
        </text>
        <text
          x={W - 7}
          y={padT + plotH / 2}
          transform={`rotate(90 ${W - 7} ${padT + plotH / 2})`}
          textAnchor="middle"
          className="fill-[#242424] text-[8px] font-medium"
        >
          Phase (deg)
        </text>
        <text
          x={padL + plotW / 2}
          y={H - 3}
          textAnchor="middle"
          className="fill-[#242424] text-[8px] font-medium"
        >
          Frequency (rad/s)
        </text>

        <g clipPath={`url(#${clipId})`}>
          {phMin <= -180 && phMax >= -180 && (
            <g>
              <line
                x1={padL}
                y1={mapPhY(-180)}
                x2={W - padR}
                y2={mapPhY(-180)}
                stroke="#008272"
                strokeOpacity="0.45"
                strokeWidth="0.85"
                strokeDasharray="3 3"
              />
              <text
                x={W - padR - 4}
                y={mapPhY(-180) - 3}
                textAnchor="end"
                className="fill-[#008272] text-[7px] font-mono-code opacity-80"
              >
                -180°
              </text>
            </g>
          )}
          <path d={magPath} fill="none" stroke="#0078D4" strokeWidth="1.7" />
          <path d={phasePath} fill="none" stroke="#008272" strokeWidth="1.5" />

          {hasRealGainCrossover && (
            <g>
              <line
                x1={gcX}
                y1={mapMagY(0)}
                x2={gcX}
                y2={Math.max(padT, Math.min(padT + plotH, gcRefY))}
                stroke="#0078D4"
                strokeWidth="0.85"
                strokeDasharray="2.5 2.5"
              />
              <circle cx={gcX} cy={gcPhY} r="2.6" fill="#008272" stroke="#FFFFFF" strokeWidth="0.8" />
              <text
                x={Math.min(W - padR - 38, gcX + 6)}
                y={Math.min(padT + plotH - 6, Math.max(padT + 10, gcPhY + 15))}
                stroke="#FFFFFF"
                strokeWidth="3"
                paintOrder="stroke"
                className="fill-[#0078D4] text-[8.5px] font-semibold tabular-nums"
              >
                {phaseMarginDeg >= 0 ? '+' : ''}
                {Math.round(phaseMarginDeg)}°
              </text>
            </g>
          )}
        </g>

        {!hasRealGainCrossover && (
          <text
            x={W - padR - 4}
            y={padT + 11}
            textAnchor="end"
            className="fill-[#616161] text-[7.8px] font-mono-code"
          >
            No 0dB crossing (PM=∞°)
          </text>
        )}

        {hovered && (
          <g>
            <line
              x1={mapX(hovered.omega)}
              y1={padT}
              x2={mapX(hovered.omega)}
              y2={padT + plotH}
              stroke="#616161"
              strokeWidth="0.75"
              strokeDasharray="2 2"
            />
            <rect
              x={padL + 4}
              y={padT + 3}
              width="126"
              height="15"
              rx="3"
              fill="#FFFFFF"
              stroke="#D1D1D1"
              strokeWidth="0.8"
            />
            <text x={padL + 8} y={padT + 13} className="fill-[#242424] text-[7.3px] font-mono-code">
              ω={hovered.omega.toFixed(1)} | {hovered.magDb.toFixed(1)}dB | {hovered.phaseDeg.toFixed(0)}°
            </text>
          </g>
        )}
      </svg>
    </div>
  );
};
