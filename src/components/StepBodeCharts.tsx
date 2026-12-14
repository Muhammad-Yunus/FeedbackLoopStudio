import React, { useState } from 'react';
import type { BodePoint, StepPoint } from '../types/control';

interface StepPlotProps {
  stepData: StepPoint[];
  overshootPct: number;
  peakTime: number;
  peakValue: number;
  settlingTime: number;
  maxTime?: number;
  showRef?: boolean;
  showControl?: boolean;
  showError?: boolean;
  large?: boolean;
}

export const StepResponseChart: React.FC<StepPlotProps> = ({
  stepData,
  overshootPct,
  peakTime,
  peakValue,
  settlingTime,
  maxTime = 2.5,
  showRef = false,
  showControl = false,
  showError = false,
  large = false,
}) => {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const W = large ? 540 : 272;
  const H = large ? 260 : 146;
  const padL = 36;
  const padR = 12;
  const padT = 18;
  const padB = 26;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const visiblePts = stepData.filter((p) => p.t <= maxTime + 0.02);
  const allVals = visiblePts.map((p) => p.y);
  if (showRef) allVals.push(...visiblePts.map((p) => p.r));
  if (showError) allVals.push(...visiblePts.map((p) => p.e));
  if (showControl) allVals.push(...visiblePts.map((p) => p.u));

  const rawMin = Math.min(0, ...allVals);
  const rawMax = Math.max(1.2, peakValue + 0.08, ...allVals);
  const yMin = rawMin < -0.05 ? Math.floor(rawMin * 10) / 10 : 0;
  const yMax = Math.max(1.25, Math.ceil(rawMax * 10) / 10);

  const mapX = (t: number) => padL + (Math.min(maxTime, Math.max(0, t)) / maxTime) * plotW;
  const mapY = (y: number) =>
    padT + plotH - ((Math.min(yMax, Math.max(yMin, y)) - yMin) / (yMax - yMin)) * plotH;

  const pathY = visiblePts
    .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${mapX(p.t).toFixed(1)} ${mapY(p.y).toFixed(1)}`)
    .join(' ');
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

  const refY = mapY(1.0);
  const peakX = mapX(peakTime);
  const peakYPos = mapY(peakValue);
  const settleX = mapX(Math.min(maxTime, settlingTime));

  const yTicks = [yMin, yMin + (yMax - yMin) * 0.25, yMin + (yMax - yMin) * 0.5, 1.0, yMax]
    .filter((v, idx, arr) => v >= yMin - 0.01 && v <= yMax + 0.01 && arr.indexOf(v) === idx)
    .sort((a, b) => a - b);
  const xTicks = [0, 0.2, 0.4, 0.6, 0.8, 1.0].map((f) => Number((f * maxTime).toFixed(2)));

  const handleMouseMove = (e: React.MouseEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = ((e.clientX - rect.left) / rect.width) * W;
    const tHover = ((relX - padL) / plotW) * maxTime;
    if (tHover < 0 || tHover > maxTime) {
      setHoverIdx(null);
      return;
    }
    let best = 0;
    let bestDist = Infinity;
    for (let i = 0; i < visiblePts.length; i++) {
      const d = Math.abs(visiblePts[i].t - tHover);
      if (d < bestDist) {
        bestDist = d;
        best = i;
      }
    }
    setHoverIdx(best);
  };

  const hovered = hoverIdx !== null ? visiblePts[hoverIdx] : null;

  return (
    <div className="w-full">
      <div className="text-center text-[10.5px] font-semibold text-[#242424] mb-0.5">
        Step Response
      </div>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="w-full h-auto block cursor-crosshair"
        onMouseMove={handleMouseMove}
        onMouseLeave={() => setHoverIdx(null)}
      >
        {yTicks.map((tick) => {
          const py = mapY(tick);
          return (
            <g key={tick}>
              <line
                x1={padL}
                y1={py}
                x2={W - padR}
                y2={py}
                stroke={Math.abs(tick - 1.0) < 0.02 ? '#8C8C8C' : '#EDEDED'}
                strokeWidth={Math.abs(tick - 1.0) < 0.02 ? '0.9' : '0.8'}
                strokeDasharray={Math.abs(tick - 1.0) < 0.02 ? '3 3' : undefined}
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

        {overshootPct > 1.0 && peakTime <= maxTime && !showControl && (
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
              y={Math.max(padT + 8, (peakYPos + refY) / 2 + 2)}
              className="fill-[#242424] text-[7.8px] font-medium"
            >
              Overshoot ({overshootPct.toFixed(1)}%)
            </text>
          </g>
        )}

        {settlingTime > 0.15 && settlingTime <= maxTime && !showControl && (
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
  const phMin = -300;
  const phMax = 300;

  const mapX = (omega: number) => {
    const lw = Math.log10(Math.max(0.1, Math.min(1000, omega)));
    return padL + ((lw - logMin) / (logMax - logMin)) * plotW;
  };
  const mapMagY = (db: number) =>
    padT + plotH - ((Math.max(magMin, Math.min(magMax, db)) - magMin) / (magMax - magMin)) * plotH;
  const mapPhY = (deg: number) =>
    padT + plotH - ((Math.max(phMin, Math.min(phMax, deg)) - phMin) / (phMax - phMin)) * plotH;

  const magPath = bodeData
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${mapX(p.omega).toFixed(1)} ${mapMagY(p.magDb).toFixed(1)}`)
    .join(' ');

  const phasePath = bodeData
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${mapX(p.omega).toFixed(1)} ${mapPhY(p.phaseDeg).toFixed(1)}`)
    .join(' ');

  const magTicks = [-100, -50, 0, 50, 100];
  const phTicks = [-300, -150, 0, 150, 300];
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
  const gcX = gainCrossoverFreq > 0 ? mapX(gainCrossoverFreq) : padL + plotW * 0.45;
  const gcPhY = mapPhY(-180 + phaseMarginDeg);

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
                {phTicks[idx]}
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

        <path d={magPath} fill="none" stroke="#0078D4" strokeWidth="1.7" />
        <path d={phasePath} fill="none" stroke="#008272" strokeWidth="1.5" />

        <g>
          <line
            x1={gcX}
            y1={mapMagY(0)}
            x2={gcX}
            y2={mapPhY(-180)}
            stroke="#0078D4"
            strokeWidth="0.85"
            strokeDasharray="2.5 2.5"
          />
          <circle cx={gcX} cy={gcPhY} r="2.6" fill="#008272" stroke="#FFFFFF" strokeWidth="0.8" />
          <text
            x={Math.min(W - padR - 38, gcX + 6)}
            y={Math.min(padT + plotH - 6, gcPhY + 15)}
            stroke="#FFFFFF"
            strokeWidth="3"
            paintOrder="stroke"
            className="fill-[#0078D4] text-[8.5px] font-semibold tabular-nums"
          >
            {phaseMarginDeg >= 0 ? '+' : ''}
            {Math.round(phaseMarginDeg)}°
          </text>
        </g>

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
