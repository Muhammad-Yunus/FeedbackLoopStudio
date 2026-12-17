import { formatPoly, getBlockTransferFunction } from './controlMath';
import type { DiagramBlock, DiagramWire } from '../types/control';

const SVG_STYLE_PROPS: Array<keyof CSSStyleDeclaration> = [
  'fill',
  'fillOpacity',
  'stroke',
  'strokeWidth',
  'strokeDasharray',
  'strokeLinecap',
  'strokeLinejoin',
  'strokeOpacity',
  'opacity',
  'fontFamily',
  'fontSize',
  'fontWeight',
  'textAnchor',
  'paintOrder',
  'visibility',
];

function inlineComputedSvgStyles(src: Element, dst: Element) {
  const computed = window.getComputedStyle(src);
  const dstEl = dst as SVGElement;
  for (const prop of SVG_STYLE_PROPS) {
    const val = computed[prop];
    if (typeof val === 'string' && val.length > 0) {
      try {
        (dstEl.style as unknown as Record<string, string>)[prop as string] = val;
      } catch {
        // Ignore read-only properties
      }
    }
  }
  const srcChildren = src.children;
  const dstChildren = dst.children;
  for (let i = 0; i < srcChildren.length && i < dstChildren.length; i += 1) {
    inlineComputedSvgStyles(srcChildren[i], dstChildren[i]);
  }
}

function parseSvgViewBox(svgEl: SVGSVGElement): { width: number; height: number } {
  const vb = svgEl.viewBox?.baseVal;
  if (vb && vb.width > 0 && vb.height > 0) {
    return { width: vb.width, height: vb.height };
  }
  const rect = svgEl.getBoundingClientRect();
  return {
    width: Math.max(240, rect.width || 300),
    height: Math.max(140, rect.height || 175),
  };
}

async function svgElementToImage(
  svgEl: SVGSVGElement
): Promise<{ img: HTMLImageElement; vbW: number; vbH: number }> {
  const { width: vbW, height: vbH } = parseSvgViewBox(svgEl);
  const cloned = svgEl.cloneNode(true) as SVGSVGElement;
  inlineComputedSvgStyles(svgEl, cloned);

  cloned.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  cloned.setAttribute('width', String(vbW));
  cloned.setAttribute('height', String(vbH));
  cloned.setAttribute('viewBox', `0 0 ${vbW} ${vbH}`);

  const serialized = new XMLSerializer().serializeToString(cloned);
  const blob = new Blob([serialized], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = (err) => reject(err);
      image.src = url;
    });
    return { img, vbW, vbH };
  } finally {
    URL.revokeObjectURL(url);
  }
}

function triggerCanvasPngDownload(canvas: HTMLCanvasElement, filename: string) {
  const safeName = filename.endsWith('.png') ? filename : `${filename}.png`;
  if (canvas.toBlob) {
    canvas.toBlob((blob) => {
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = safeName;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }, 'image/png');
    return;
  }
  const a = document.createElement('a');
  a.href = canvas.toDataURL('image/png');
  a.download = safeName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}

export function sanitizeFileStem(name: string): string {
  return name.replace(/\.[a-z0-9]+$/i, '').replace(/[^a-z0-9_-]+/gi, '_') || 'control_system';
}

export async function downloadSvgElementAsPng(options: {
  containerOrSvg: HTMLElement | SVGSVGElement | null;
  filename: string;
  title: string;
  subtitle?: string;
  scale?: number;
}): Promise<boolean> {
  const { containerOrSvg, filename, title, subtitle, scale = 3 } = options;
  if (!containerOrSvg) return false;

  const svgEl =
    containerOrSvg instanceof SVGSVGElement
      ? containerOrSvg
      : containerOrSvg.querySelector('svg');
  if (!svgEl) return false;

  const { img, vbW, vbH } = await svgElementToImage(svgEl);

  const targetPlotW = Math.max(640, vbW * 2);
  const targetPlotH = Math.round((vbH / vbW) * targetPlotW);
  const padX = 28;
  const headerH = subtitle ? 58 : 42;
  const padBottom = 22;

  const totalW = targetPlotW + padX * 2;
  const totalH = headerH + targetPlotH + padBottom;

  const canvas = document.createElement('canvas');
  canvas.width = Math.round(totalW * scale);
  canvas.height = Math.round(totalH * scale);
  const ctx = canvas.getContext('2d');
  if (!ctx) return false;

  ctx.scale(scale, scale);

  // Crisp white card background
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, totalW, totalH);

  // Outer hairline border
  ctx.strokeStyle = '#E0E0E0';
  ctx.lineWidth = 1;
  ctx.strokeRect(0.5, 0.5, totalW - 1, totalH - 1);

  // Header strip
  ctx.fillStyle = '#F8F8F8';
  ctx.fillRect(1, 1, totalW - 2, headerH - 6);
  ctx.beginPath();
  ctx.moveTo(0, headerH - 6);
  ctx.lineTo(totalW, headerH - 6);
  ctx.strokeStyle = '#EAEAEA';
  ctx.stroke();

  ctx.fillStyle = '#242424';
  ctx.font = '600 15px "Segoe UI", system-ui, sans-serif';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(title, padX, 24);

  if (subtitle) {
    ctx.fillStyle = '#616161';
    ctx.font = '500 11.5px "Segoe UI", system-ui, sans-serif';
    ctx.fillText(subtitle, padX, 42);
  }

  ctx.drawImage(img, padX, headerH, targetPlotW, targetPlotH);
  triggerCanvasPngDownload(canvas, filename);
  return true;
}

export async function downloadCombinedChartsPng(options: {
  stepContainer: HTMLElement | null;
  bodeContainer: HTMLElement | null;
  filename: string;
  projectTitle: string;
  metricsSubtitle?: string;
}): Promise<boolean> {
  const { stepContainer, bodeContainer, filename, projectTitle, metricsSubtitle } = options;
  const stepSvg = stepContainer?.querySelector('svg') ?? null;
  const bodeSvg = bodeContainer?.querySelector('svg') ?? null;
  if (!stepSvg && !bodeSvg) return false;

  if (stepSvg && !bodeSvg) {
    return downloadSvgElementAsPng({
      containerOrSvg: stepSvg,
      filename,
      title: `${projectTitle} — Time / Step Response`,
      subtitle: metricsSubtitle,
    });
  }
  if (!stepSvg && bodeSvg) {
    return downloadSvgElementAsPng({
      containerOrSvg: bodeSvg,
      filename,
      title: `${projectTitle} — Bode Magnitude & Phase`,
      subtitle: metricsSubtitle,
    });
  }

  const [stepImg, bodeImg] = await Promise.all([
    svgElementToImage(stepSvg!),
    svgElementToImage(bodeSvg!),
  ]);

  const cardW = 620;
  const cardPad = 14;
  const innerPlotW = cardW - cardPad * 2;
  const stepH = Math.round((stepImg.vbH / stepImg.vbW) * innerPlotW);
  const bodeH = Math.round((bodeImg.vbH / bodeImg.vbW) * innerPlotW);
  const plotAreaH = Math.max(stepH, bodeH);

  const pad = 24;
  const gap = 22;
  const headerH = metricsSubtitle ? 62 : 46;
  const cardTitleH = 24;

  const totalW = pad * 2 + cardW * 2 + gap;
  const totalH = headerH + pad + cardTitleH + plotAreaH + cardPad * 2 + pad;
  const scale = 2;

  const canvas = document.createElement('canvas');
  canvas.width = totalW * scale;
  canvas.height = totalH * scale;
  const ctx = canvas.getContext('2d');
  if (!ctx) return false;

  ctx.scale(scale, scale);
  ctx.fillStyle = '#FAFAFA';
  ctx.fillRect(0, 0, totalW, totalH);

  // Top Header Bar
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, totalW, headerH);
  ctx.strokeStyle = '#E0E0E0';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, headerH);
  ctx.lineTo(totalW, headerH);
  ctx.stroke();

  ctx.fillStyle = '#0078D4';
  ctx.fillRect(pad, 16, 4, metricsSubtitle ? 30 : 18);

  ctx.fillStyle = '#242424';
  ctx.font = '600 16px "Segoe UI", system-ui, sans-serif';
  ctx.fillText(`${projectTitle} — Response & Frequency Analysis`, pad + 14, 30);

  if (metricsSubtitle) {
    ctx.fillStyle = '#616161';
    ctx.font = '500 12px "Cascadia Mono", Consolas, monospace';
    ctx.fillText(metricsSubtitle, pad + 14, 49);
  }

  const drawChartCard = (
    x: number,
    y: number,
    label: string,
    imgObj: { img: HTMLImageElement; vbW: number; vbH: number },
    imgH: number
  ) => {
    const innerW = cardW;
    const outerW = innerW + cardPad * 2;
    const outerH = cardTitleH + plotAreaH + cardPad * 2;
    drawRoundedRect(ctx, x, y, outerW - cardPad * 2, outerH, 8);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();
    ctx.strokeStyle = '#E0E0E0';
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.fillStyle = '#242424';
    ctx.font = '600 13px "Segoe UI", system-ui, sans-serif';
    ctx.fillText(label, x + cardPad, y + 22);

    const drawY = y + cardTitleH + cardPad + (plotAreaH - imgH) / 2;
    ctx.drawImage(imgObj.img, x + cardPad, drawY, innerW - cardPad * 2, imgH);
  };

  drawChartCard(pad, headerH + pad, 'Step / Time Response', stepImg, stepH);
  drawChartCard(pad + cardW + gap, headerH + pad, 'Bode Magnitude & Phase', bodeImg, bodeH);

  triggerCanvasPngDownload(canvas, filename);
  return true;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function getBlockPortPos(block: DiagramBlock, port: 'out' | 'in' | 'minus') {
  if (port === 'out') {
    return { x: block.x + block.width, y: block.y + block.height / 2 };
  }
  if (port === 'minus') {
    return { x: block.x + block.width / 2, y: block.y + block.height };
  }
  return { x: block.x, y: block.y + block.height / 2 };
}

function computeWirePoints(
  wire: DiagramWire,
  blocks: DiagramBlock[],
  wires: DiagramWire[]
): {
  pts: Array<{ x: number; y: number }>;
  branchDot: { x: number; y: number } | null;
  labelPos: { x: number; y: number } | null;
} | null {
  const fromBlock = blocks.find((b) => b.id === wire.fromBlockId);
  const toBlock = blocks.find((b) => b.id === wire.toBlockId);
  if (!fromBlock || !toBlock) return null;

  const start = getBlockPortPos(fromBlock, 'out');
  const end = getBlockPortPos(toBlock, wire.toPort);

  if (toBlock.kind === 'scope') {
    const hasFeedbackTakeoff = wires.some(
      (w) =>
        w.fromBlockId === fromBlock.id &&
        blocks.find((b) => b.id === w.toBlockId)?.kind === 'sensor'
    );
    const branchX =
      wire.branchPoint?.x ??
      (hasFeedbackTakeoff ? start.x + 28 : (start.x + end.x) / 2);
    return {
      pts: [
        start,
        { x: branchX, y: start.y },
        { x: branchX, y: end.y },
        end,
      ],
      branchDot: hasFeedbackTakeoff ? { x: branchX, y: start.y } : null,
      labelPos: { x: (start.x + branchX) / 2, y: start.y - 10 },
    };
  }

  if (toBlock.kind === 'sensor') {
    const siblingScopeWire = wires.find(
      (w) =>
        w.fromBlockId === fromBlock.id &&
        blocks.find((b) => b.id === w.toBlockId)?.kind !== 'sensor'
    );
    const branchX =
      wire.branchPoint?.x ?? siblingScopeWire?.branchPoint?.x ?? start.x + 28;
    const sensorRight = {
      x: toBlock.x + toBlock.width,
      y: toBlock.y + toBlock.height / 2,
    };
    return {
      pts: [
        start,
        { x: branchX, y: start.y },
        { x: branchX, y: sensorRight.y },
        sensorRight,
      ],
      branchDot: siblingScopeWire ? { x: branchX, y: start.y } : null,
      labelPos: null,
    };
  }

  if (fromBlock.kind === 'sensor' && wire.toPort === 'minus') {
    const sensorLeft = { x: fromBlock.x, y: fromBlock.y + fromBlock.height / 2 };
    return {
      pts: [sensorLeft, { x: end.x, y: sensorLeft.y }, end],
      branchDot: null,
      labelPos: null,
    };
  }

  if (wire.toPort === 'minus') {
    const midY = Math.max(start.y, end.y + 32);
    return {
      pts: [
        start,
        { x: start.x + 18, y: start.y },
        { x: start.x + 18, y: midY },
        { x: end.x, y: midY },
        end,
      ],
      branchDot: null,
      labelPos: { x: (start.x + end.x) / 2, y: start.y - 10 },
    };
  }

  const midX = (start.x + end.x) / 2;
  const pts =
    Math.abs(start.y - end.y) < 3
      ? [start, end]
      : [start, { x: midX, y: start.y }, { x: midX, y: end.y }, end];
  return {
    pts,
    branchDot: null,
    labelPos: { x: midX, y: Math.min(start.y, end.y) - 10 },
  };
}

const TF_KINDS = new Set([
  'plant_tf',
  'transfer_function',
  'dc_motor',
  'rlc_circuit',
  'mass_spring_damper',
  'inverted_pendulum',
  'first_order',
  'first_order_delay',
  'double_integrator',
  'second_order',
  'lead_lag',
  'lowpass_filter',
  'highpass_filter',
  'bandpass_filter',
  'notch_filter',
  'allpass_filter',
  'state_space',
  'derivative',
]);

export interface CanvasDesignExportInput {
  blocks: DiagramBlock[];
  wires: DiagramWire[];
  projectFilename: string;
  closedLoopExpr?: string;
  solver?: string;
  liveErrorVal?: number;
  phaseMarginDeg?: number;
  gainMarginDb?: number;
  settlingTime?: number;
  overshootPct?: number;
  stepData?: Array<{ t: number; y: number }>;
}

export function downloadCanvasDesignAsPng(input: CanvasDesignExportInput): boolean {
  const {
    blocks,
    wires,
    projectFilename,
    closedLoopExpr,
    solver,
    liveErrorVal,
    phaseMarginDeg,
    gainMarginDb,
    settlingTime,
    overshootPct,
    stepData,
  } = input;

  if (blocks.length === 0) return false;

  const computedWires = wires
    .map((wire) => ({ wire, geom: computeWirePoints(wire, blocks, wires) }))
    .filter(
      (item): item is { wire: DiagramWire; geom: NonNullable<ReturnType<typeof computeWirePoints>> } =>
        item.geom !== null
    );

  // Compute exact bounding box over blocks, titles, and routed wires
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const b of blocks) {
    minX = Math.min(minX, b.x - 16);
    minY = Math.min(minY, b.y - 12);
    maxX = Math.max(maxX, b.x + b.width + 16);
    const labelMargin = b.kind === 'summing_point' ? 12 : 44;
    maxY = Math.max(maxY, b.y + b.height + labelMargin);
  }
  for (const { geom } of computedWires) {
    for (const p of geom.pts) {
      minX = Math.min(minX, p.x - 14);
      minY = Math.min(minY, p.y - 14);
      maxX = Math.max(maxX, p.x + 14);
      maxY = Math.max(maxY, p.y + 14);
    }
  }

  const contentW = Math.max(640, maxX - minX);
  const contentH = Math.max(300, maxY - minY);
  const padX = 52;
  const headerH = 66;
  const padTop = 36;
  const padBottom = 40;

  const totalW = Math.ceil(contentW + padX * 2);
  const totalH = Math.ceil(headerH + padTop + contentH + padBottom);
  const offsetX = padX - minX;
  const offsetY = headerH + padTop - minY;
  const scale = 2;

  const canvas = document.createElement('canvas');
  canvas.width = totalW * scale;
  canvas.height = totalH * scale;
  const ctx = canvas.getContext('2d');
  if (!ctx) return false;

  ctx.scale(scale, scale);

  // Canvas dot-grid background matching DiagramCanvas
  ctx.fillStyle = '#FAFAFA';
  ctx.fillRect(0, 0, totalW, totalH);

  ctx.fillStyle = '#E0E0E0';
  for (let gx = 16; gx < totalW; gx += 16) {
    for (let gy = headerH + 16; gy < totalH; gy += 16) {
      ctx.beginPath();
      ctx.arc(gx, gy, 0.9, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Schematic Header Banner
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, totalW, headerH);
  ctx.strokeStyle = '#E0E0E0';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, headerH);
  ctx.lineTo(totalW, headerH);
  ctx.stroke();

  ctx.fillStyle = '#0078D4';
  ctx.fillRect(20, 14, 4, 38);

  const cleanTitle = projectFilename || 'Control_System_Design.csd';
  ctx.fillStyle = '#242424';
  ctx.font = '600 15px "Segoe UI", system-ui, sans-serif';
  ctx.fillText(`Feedback Loop Studio — ${cleanTitle}`, 34, 30);

  const metricsParts: string[] = [];
  if (solver) metricsParts.push(`Solver: ${solver}`);
  if (typeof overshootPct === 'number' && Number.isFinite(overshootPct)) {
    metricsParts.push(`OS: ${overshootPct.toFixed(1)}%`);
  }
  if (typeof settlingTime === 'number' && Number.isFinite(settlingTime)) {
    metricsParts.push(`Ts: ${settlingTime.toFixed(2)}s`);
  }
  if (typeof phaseMarginDeg === 'number') {
    metricsParts.push(
      `PM: ${Number.isFinite(phaseMarginDeg) ? `${phaseMarginDeg.toFixed(1)}°` : '∞°'}`
    );
  }
  if (typeof gainMarginDb === 'number') {
    metricsParts.push(
      `GM: ${Number.isFinite(gainMarginDb) ? `${gainMarginDb.toFixed(1)} dB` : '∞ dB'}`
    );
  }
  const subText = [
    closedLoopExpr ? `T(s) = ${closedLoopExpr}` : null,
    metricsParts.length > 0 ? metricsParts.join(' | ') : null,
  ]
    .filter(Boolean)
    .join('   •   ');

  if (subText) {
    ctx.fillStyle = '#616161';
    ctx.font = '500 11px "Cascadia Mono", Consolas, monospace';
    ctx.fillText(subText.slice(0, 125), 34, 49);
  }

  // Draw wires
  for (const { wire, geom } of computedWires) {
    const pts = geom.pts.map((p) => ({ x: p.x + offsetX, y: p.y + offsetY }));
    if (pts.length < 2) continue;

    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i += 1) {
      ctx.lineTo(pts[i].x, pts[i].y);
    }
    ctx.strokeStyle = '#0078D4';
    ctx.lineWidth = 1.75;
    ctx.lineJoin = 'round';
    ctx.stroke();

    // Arrowhead on final segment
    const prev = pts[pts.length - 2];
    const last = pts[pts.length - 1];
    const angle = Math.atan2(last.y - prev.y, last.x - prev.x);
    const arrowLen = 7.5;
    ctx.beginPath();
    ctx.moveTo(last.x, last.y);
    ctx.lineTo(
      last.x - arrowLen * Math.cos(angle - Math.PI / 7),
      last.y - arrowLen * Math.sin(angle - Math.PI / 7)
    );
    ctx.lineTo(
      last.x - arrowLen * Math.cos(angle + Math.PI / 7),
      last.y - arrowLen * Math.sin(angle + Math.PI / 7)
    );
    ctx.closePath();
    ctx.fillStyle = '#0078D4';
    ctx.fill();

    if (geom.branchDot) {
      ctx.beginPath();
      ctx.arc(geom.branchDot.x + offsetX, geom.branchDot.y + offsetY, 3.8, 0, Math.PI * 2);
      ctx.fillStyle = '#0078D4';
      ctx.fill();
    }

    if (wire.label && geom.labelPos) {
      ctx.fillStyle = '#242424';
      ctx.font = '500 11.5px "Segoe UI", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(wire.label, geom.labelPos.x + offsetX, geom.labelPos.y + offsetY);
      ctx.textAlign = 'left';
    }
  }

  // Live telemetry error pill on feedback return leg if applicable
  const sumBlk = blocks.find((b) => b.kind === 'summing_point');
  const sensorBlk = sumBlk
    ? wires
        .filter((w) => w.toBlockId === sumBlk.id)
        .map((w) => blocks.find((b) => b.id === w.fromBlockId))
        .find((b) => b?.kind === 'sensor') ?? blocks.find((b) => b.kind === 'sensor')
    : blocks.find((b) => b.kind === 'sensor');
  if (sumBlk && sensorBlk && typeof liveErrorVal === 'number') {
    const sumBottom = getBlockPortPos(sumBlk, 'minus');
    const sensorLeft = { x: sensorBlk.x, y: sensorBlk.y + sensorBlk.height / 2 };
    const pillX = sumBottom.x + offsetX;
    const pillY = (sumBottom.y + sensorLeft.y) / 2 + offsetY;
    const pillText = `e(s) = ${liveErrorVal.toFixed(3)}`;
    ctx.font = '500 11px "Cascadia Mono", Consolas, monospace';
    const textW = ctx.measureText(pillText).width;
    const pw = textW + 16;
    const ph = 20;
    drawRoundedRect(ctx, pillX - pw / 2, pillY - ph / 2, pw, ph, 5);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();
    ctx.strokeStyle = '#D1D1D1';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = '#242424';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(pillText, pillX, pillY + 0.5);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
  }

  // Draw Blocks
  for (const block of blocks) {
    const bx = block.x + offsetX;
    const by = block.y + offsetY;

    if (block.kind === 'summing_point') {
      const cx = bx + block.width / 2;
      const cy = by + block.height / 2;
      const r = block.width / 2;
      const signs = block.params.signs ?? '+-';

      ctx.save();
      ctx.shadowColor = 'rgba(0,0,0,0.08)';
      ctx.shadowBlur = 4;
      ctx.shadowOffsetY = 1;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fillStyle = '#FFFFFF';
      ctx.fill();
      ctx.restore();

      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.strokeStyle = '#8C8C8C';
      ctx.lineWidth = 1.25;
      ctx.stroke();

      // Crosshair
      ctx.beginPath();
      ctx.moveTo(cx - r * 0.62, cy - r * 0.62);
      ctx.lineTo(cx + r * 0.62, cy + r * 0.62);
      ctx.moveTo(cx + r * 0.62, cy - r * 0.62);
      ctx.lineTo(cx - r * 0.62, cy + r * 0.62);
      ctx.strokeStyle = '#D1D1D1';
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.fillStyle = '#242424';
      ctx.font = '600 11px "Segoe UI", system-ui, sans-serif';
      ctx.fillText(signs[0] === '-' ? '−' : '+', cx - r + 4, cy + 3.5);
      ctx.textAlign = 'center';
      ctx.fillText(signs[1] === '+' ? '+' : '−', cx, cy + r - 3.5);
      ctx.textAlign = 'left';
      continue;
    }

    // Standard rectangular block card
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.07)';
    ctx.shadowBlur = 6;
    ctx.shadowOffsetY = 2;
    drawRoundedRect(ctx, bx, by, block.width, block.height, 8);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();
    ctx.restore();

    drawRoundedRect(ctx, bx, by, block.width, block.height, 8);
    ctx.strokeStyle = '#DCDCDC';
    ctx.lineWidth = 1.1;
    ctx.stroke();

    // In / Out port labels
    ctx.fillStyle = '#616161';
    ctx.font = '500 10px "Segoe UI", system-ui, sans-serif';
    ctx.textBaseline = 'middle';
    if (block.hasInPort) {
      ctx.textAlign = 'left';
      ctx.fillText('In', bx + 7, by + block.height / 2);
    }
    if (block.hasOutPort) {
      ctx.textAlign = 'right';
      ctx.fillText('Out', bx + block.width - 7, by + block.height / 2);
    }

    const cx = bx + block.width / 2;
    const cy = by + block.height / 2;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    // Inner visual content matching DiagramCanvas
    if (TF_KINDS.has(block.kind)) {
      const tf = getBlockTransferFunction(block);
      const numStr = formatPoly(tf.num);
      const denStr = formatPoly(tf.den);
      ctx.fillStyle = '#242424';
      ctx.font = '500 11px "Segoe UI", system-ui, sans-serif';
      ctx.fillText(numStr, cx, cy - 8);
      const lineW = Math.max(52, Math.min(block.width - 42, Math.max(numStr.length, denStr.length) * 6.5));
      ctx.beginPath();
      ctx.moveTo(cx - lineW / 2, cy);
      ctx.lineTo(cx + lineW / 2, cy);
      ctx.strokeStyle = '#242424';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillText(denStr, cx, cy + 9.5);
    } else if (
      block.kind === 'pid_controller' ||
      block.kind === 'pi_controller' ||
      block.kind === 'pd_controller' ||
      block.kind === 'pid_2dof' ||
      block.kind === 'digital_pid' ||
      block.kind === 'smith_predictor' ||
      block.kind === 'lqr'
    ) {
      const gw = 56;
      const gh = 28;
      const gx = cx - gw / 2;
      const gy = cy - gh / 2;
      ctx.strokeStyle = '#C6C6C6';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(gx, gy);
      ctx.lineTo(gx, gy + gh);
      ctx.lineTo(gx + gw, gy + gh);
      ctx.stroke();

      ctx.save();
      ctx.setLineDash([2, 2]);
      ctx.strokeStyle = '#E0E0E0';
      ctx.beginPath();
      ctx.moveTo(gx, gy + 10);
      ctx.lineTo(gx + gw, gy + 10);
      ctx.stroke();
      ctx.restore();

      const pts = (stepData ?? []).slice(0, 140);
      ctx.beginPath();
      if (pts.length >= 2) {
        const minY = Math.min(0, ...pts.map((p) => p.y));
        const maxY = Math.max(1.25, ...pts.map((p) => p.y));
        const spanY = Math.max(1e-6, maxY - minY);
        const maxT = pts[pts.length - 1].t || 2.5;
        let first = true;
        for (let idx = 0; idx < pts.length; idx += 3) {
          const p = pts[idx];
          const px = gx + 2 + (p.t / maxT) * (gw - 4);
          const py = gy + 24 - ((p.y - minY) / spanY) * 20;
          if (first) {
            ctx.moveTo(px, py);
            first = false;
          } else {
            ctx.lineTo(px, py);
          }
        }
      } else {
        ctx.moveTo(gx + 2, gy + 22);
        ctx.bezierCurveTo(gx + 14, gy + 4, gx + 24, gy + 13, gx + 54, gy + 10);
      }
      ctx.strokeStyle = '#0078D4';
      ctx.lineWidth = 1.8;
      ctx.stroke();
    } else if (block.kind === 'step_input') {
      const ax = cx - 26;
      const ay = cy - 15;
      ctx.strokeStyle = '#BDBDBD';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(ax, ay + 30);
      ctx.lineTo(ax + 40, ay + 30);
      ctx.stroke();

      ctx.strokeStyle = '#0078D4';
      ctx.lineWidth = 2.1;
      ctx.beginPath();
      ctx.moveTo(ax + 4, ay + 24);
      ctx.lineTo(ax + 16, ay + 24);
      ctx.lineTo(ax + 16, ay + 7);
      ctx.lineTo(ax + 34, ay + 7);
      ctx.stroke();
    } else if (block.kind === 'ramp_input') {
      const ax = cx - 26;
      const ay = cy - 15;
      ctx.strokeStyle = '#BDBDBD';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(ax, ay + 30);
      ctx.lineTo(ax + 40, ay + 30);
      ctx.stroke();

      ctx.strokeStyle = '#0078D4';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(ax + 4, ay + 24);
      ctx.lineTo(ax + 12, ay + 24);
      ctx.lineTo(ax + 34, ay + 7);
      ctx.stroke();
    } else if (block.kind === 'sine_wave') {
      ctx.strokeStyle = '#0078D4';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(cx - 17, cy);
      ctx.bezierCurveTo(cx - 12, cy - 11, cx - 6, cy - 11, cx, cy);
      ctx.bezierCurveTo(cx + 6, cy + 11, cx + 12, cy + 11, cx + 17, cy);
      ctx.stroke();
    } else if (block.kind === 'pulse_generator') {
      ctx.strokeStyle = '#0078D4';
      ctx.lineWidth = 1.9;
      ctx.beginPath();
      ctx.moveTo(cx - 17, cy + 7);
      ctx.lineTo(cx - 9, cy + 7);
      ctx.lineTo(cx - 9, cy - 7);
      ctx.lineTo(cx + 1, cy - 7);
      ctx.lineTo(cx + 1, cy + 7);
      ctx.lineTo(cx + 9, cy + 7);
      ctx.lineTo(cx + 9, cy - 7);
      ctx.lineTo(cx + 17, cy - 7);
      ctx.stroke();
    } else if (block.kind === 'scope' || block.kind === 'xy_phase_sink') {
      drawRoundedRect(ctx, cx - 10, cy - 16, 36, 32, 4);
      ctx.fillStyle = '#F3F3F3';
      ctx.fill();
      ctx.strokeStyle = '#9E9E9E';
      ctx.lineWidth = 1;
      ctx.stroke();

      drawRoundedRect(ctx, cx - 4, cy - 10, 24, 20, 2);
      ctx.fillStyle = '#FFFFFF';
      ctx.fill();
      ctx.strokeStyle = '#BDBDBD';
      ctx.stroke();
    } else if (block.kind === 'integrator' || block.kind === 'integrator_antiwindup') {
      ctx.fillStyle = '#242424';
      ctx.font = '500 11.5px "Segoe UI", system-ui, sans-serif';
      ctx.fillText((block.params.gain ?? 1).toFixed(1), cx, cy - 7);
      ctx.beginPath();
      ctx.moveTo(cx - 12, cy);
      ctx.lineTo(cx + 12, cy);
      ctx.strokeStyle = '#242424';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillText('s', cx, cy + 8.5);
    } else {
      let labelText = '';
      if (block.kind === 'gain' || block.kind === 'feedforward_gain') {
        labelText = `${block.kind === 'feedforward_gain' ? 'FF=' : 'K='}${(block.params.gain ?? 1).toFixed(1)}`;
      } else if (block.kind === 'constant_source') {
        labelText = `C=${(block.params.dcOffset ?? 1).toFixed(1)}`;
      } else if (block.kind === 'sliding_mode') {
        labelText = `SMC K=${(block.params.gain ?? 6.5).toFixed(1)}`;
      } else if (block.kind === 'transport_delay') {
        labelText = `e^(-${(block.params.tau ?? 0.06).toFixed(2)}s)`;
      } else if (block.kind === 'saturation') {
        labelText = `[${block.params.satMin ?? -6}, ${block.params.satMax ?? 6}]`;
      } else if (block.kind === 'rate_limiter') {
        labelText = `±${(block.params.slewRate ?? 12).toFixed(0)}/s`;
      } else if (block.kind === 'dead_zone' || block.kind === 'backlash') {
        labelText = `±${(block.params.deadband ?? 0.15).toFixed(2)}`;
      } else if (block.kind === 'hysteresis_relay') {
        labelText = `±${(block.params.deadband ?? 0.2).toFixed(2)}V`;
      } else if (block.kind === 'quantizer') {
        labelText = `Δ=${(block.params.quantStep ?? 0.05).toFixed(2)}`;
      } else if (block.kind === 'zoh') {
        labelText = `Ts=${(block.params.sampleTime ?? 0.04).toFixed(2)}s`;
      } else if (block.kind === 'sensor' && (block.params.gain ?? 1) !== 1) {
        labelText = `H=${(block.params.gain ?? 1).toFixed(2)}`;
      } else if (block.kind === 'bode_probe') {
        labelText = 'H(jω)';
      } else if (block.kind === 'pwm_dac_out') {
        labelText = `PWM${block.params.hilChannel ?? 1}`;
      } else if (block.kind === 'webserial_out' || block.kind === 'webserial_in') {
        labelText = `CH${block.params.hilChannel ?? 1}`;
      } else if (block.kind === 'abs_block') {
        labelText = '|u|';
      } else if (block.kind === 'bias_block') {
        const dc = block.params.dcOffset ?? 0.2;
        labelText = `u${dc >= 0 ? '+' : ''}${dc.toFixed(2)}`;
      }

      if (labelText) {
        ctx.fillStyle = block.kind.startsWith('webserial') || block.kind === 'bode_probe' || block.kind === 'pwm_dac_out' ? '#0078D4' : '#242424';
        ctx.font = '600 11px "Cascadia Mono", Consolas, monospace';
        ctx.fillText(labelText, cx, cy);
      }
    }

    // Block Title & Parameters Below Card
    ctx.textBaseline = 'top';
    ctx.textAlign = 'center';
    ctx.fillStyle = '#242424';
    ctx.font = '500 12px "Segoe UI", system-ui, sans-serif';
    ctx.fillText(block.title, cx, by + block.height + 6);

    let subParam = '';
    if (block.kind === 'pid_controller' || block.kind === 'digital_pid') {
      const prefix =
        block.kind === 'digital_pid'
          ? `PID(z) Ts=${(block.params.sampleTime ?? 0.02).toFixed(2)}s`
          : 'PID(s)';
      subParam = `${prefix} | Kp=${(block.params.kp ?? 4.5).toFixed(1)}, Ki=${(block.params.ki ?? 2.1).toFixed(1)}, Kd=${(block.params.kd ?? 0.8).toFixed(1)}`;
    } else if (block.kind === 'pi_controller') {
      subParam = `PI(s) | Kp=${(block.params.kp ?? 2.5).toFixed(1)}, Ki=${(block.params.ki ?? 1.8).toFixed(1)}`;
    } else if (block.kind === 'pd_controller') {
      subParam = `PD(s) | Kp=${(block.params.kp ?? 4.0).toFixed(1)}, Kd=${(block.params.kd ?? 1.2).toFixed(1)}`;
    }
    if (subParam) {
      ctx.fillStyle = '#616161';
      ctx.font = '400 10.5px "Segoe UI", system-ui, sans-serif';
      ctx.fillText(subParam, cx, by + block.height + 22);
    }

    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
  }

  const stem = sanitizeFileStem(cleanTitle);
  triggerCanvasPngDownload(canvas, `${stem}_design_system.png`);
  return true;
}
