import JSZip from 'jszip';
import { BLOCK_CATALOG, SINK_KINDS, SOURCE_KINDS } from '../data/defaultDiagram';
import { polyAdd, polyMul, polyScale, trimLeadingZeros } from './controlMath';
import type {
  BlockKind,
  BlockParams,
  DiagramBlock,
  DiagramWire,
  SolverMethod,
} from '../types/control';

export interface SimulinkVariableEntry {
  name: string;
  rawExpr: string;
  value: number | number[] | number[][] | null;
  source: 'model_workspace' | 'm_script' | 'mask' | 'override' | 'unresolved';
  usedByBlocks: string[];
}

export interface SimulinkBlockAuditItem {
  simSid: string;
  simName: string;
  simBlockType: string;
  simMaskType?: string;
  mappedKind: BlockKind | null;
  mappedBlockId: string | null;
  status: 'exact' | 'approximated' | 'fallback' | 'unsupported' | 'flattened';
  rawPosition?: [number, number, number, number];
  canvasPosition?: { x: number; y: number };
  rawParams: Record<string, string>;
  resolvedParams: BlockParams;
  note: string;
}

export interface SimulinkWireAuditItem {
  fromLabel: string;
  toLabel: string;
  toPort: 'in' | 'minus';
  status: 'connected' | 'branched' | 'dropped';
  note?: string;
}

export interface SimulinkDataAuditNote {
  category:
    | 'solver'
    | 'sample_rate'
    | 'matrix_order'
    | 'workspace_data'
    | 'layout'
    | 'unit_conversion'
    | 'signal_bus';
  severity: 'info' | 'warning';
  title: string;
  detail: string;
}

export interface SimulinkImportAudit {
  sourceFormat: 'slx' | 'mdl' | 'xml';
  filename: string;
  modelName: string;
  simulinkVersion: string;
  config: {
    solverRaw: string;
    mappedSolver: SolverMethod;
    stopTimeRaw: string;
    simTime: number;
    sampleTimesDetected: number[];
  };
  blocksParsedTotal: number;
  subsystemsFlattened: number;
  blockMappings: SimulinkBlockAuditItem[];
  wireMappings: SimulinkWireAuditItem[];
  variables: SimulinkVariableEntry[];
  dataAudit: SimulinkDataAuditNote[];
  layoutStats: {
    boundingBox: [number, number, number, number];
    scaleApplied: number;
    overlapResolvedCount: number;
    layoutMode: 'preserve' | 'auto_lr';
  };
}

export interface SimulinkParsedPackage {
  ok: boolean;
  error?: string;
  sourceFormat: 'slx' | 'mdl' | 'xml';
  filename: string;
  modelName: string;
  simulinkVersion: string;
  rawConfig: {
    solverRaw: string;
    stopTimeRaw: string;
  };
  rootSystem: ParsedSimSystem | null;
  embeddedVars: { name: string; rawExpr: string; source: 'model_workspace' | 'm_script' }[];
  externalVarNames: string[];
  matBinaryFiles: string[];
  dataFilesDetected: string[];
}

export interface SimulinkImportResult {
  ok: boolean;
  error?: string;
  blocks: DiagramBlock[];
  wires: DiagramWire[];
  projectFilename: string;
  solver: SolverMethod;
  simTime: number;
  audit: SimulinkImportAudit;
  parsedPackage?: SimulinkParsedPackage;
}

export interface ParsedSimBlock {
  sid: string;
  name: string;
  blockType: string;
  maskType?: string;
  position?: [number, number, number, number];
  params: Record<string, string>;
  subSystem?: ParsedSimSystem;
}

export interface ParsedSimBranch {
  points?: number[][];
  dstSid?: string;
  dstBlock?: string;
  dstInPort: number;
  branches: ParsedSimBranch[];
}

export interface ParsedSimLine {
  name?: string;
  srcSid?: string;
  srcBlock?: string;
  srcOutPort: number;
  dstSid?: string;
  dstBlock?: string;
  dstInPort: number;
  points?: number[][];
  branches: ParsedSimBranch[];
}

export interface ParsedSimSystem {
  blocks: ParsedSimBlock[];
  lines: ParsedSimLine[];
}

interface XmlNode {
  tag: string;
  attrs: Record<string, string>;
  text: string;
  children: XmlNode[];
}

const CATALOG_MAP = new Map(BLOCK_CATALOG.map((c) => [c.kind, c]));

// ============================================================================
// 1. PURE XML TREE PARSER (works identically in Browser and Node/tsx)
// ============================================================================

function decodeXmlEntities(str: string): string {
  return str
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
}

function parseXmlTree(xml: string): XmlNode | null {
  const cleaned = xml
    .replace(/<\?[\s\S]*?\?>/g, '')
    .replace(/<!DOCTYPE[\s\S]*?>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, (_, body: string) =>
      body.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    );

  const root: XmlNode = { tag: '__root__', attrs: {}, text: '', children: [] };
  const stack: XmlNode[] = [root];
  const tagRegex = /<\/?([a-zA-Z0-9_:-]+)([^>]*?)(\/?)>/g;

  let lastIdx = 0;
  let match: RegExpExecArray | null;
  while ((match = tagRegex.exec(cleaned)) !== null) {
    const textChunk = cleaned.slice(lastIdx, match.index);
    if (textChunk && stack.length > 0) {
      stack[stack.length - 1].text += decodeXmlEntities(textChunk);
    }
    lastIdx = tagRegex.lastIndex;

    const full = match[0];
    const tag = match[1];
    const attrStr = match[2] || '';
    const selfClose = match[3] === '/';
    const isClose = full.startsWith('</');

    if (isClose) {
      for (let i = stack.length - 1; i >= 1; i--) {
        if (stack[i].tag === tag) {
          stack.length = i;
          break;
        }
      }
      continue;
    }

    const attrs: Record<string, string> = {};
    const attrRe = /([a-zA-Z0-9_:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
    let am: RegExpExecArray | null;
    while ((am = attrRe.exec(attrStr)) !== null) {
      attrs[am[1]] = decodeXmlEntities(am[2] ?? am[3] ?? '');
    }

    const node: XmlNode = { tag, attrs, text: '', children: [] };
    stack[stack.length - 1].children.push(node);
    if (!selfClose) {
      stack.push(node);
    }
  }

  return root.children[0] ?? null;
}

function findChildren(node: XmlNode, tag: string): XmlNode[] {
  return node.children.filter((c) => c.tag === tag);
}

function findFirstDescendant(node: XmlNode, tag: string): XmlNode | null {
  for (const c of node.children) {
    if (c.tag === tag) return c;
    const found = findFirstDescendant(c, tag);
    if (found) return found;
  }
  return null;
}

function findAllDescendants(node: XmlNode, tag: string): XmlNode[] {
  const out: XmlNode[] = [];
  for (const c of node.children) {
    if (c.tag === tag) out.push(c);
    out.push(...findAllDescendants(c, tag));
  }
  return out;
}

function extractNodeParams(node: XmlNode): Record<string, string> {
  const params: Record<string, string> = {};
  for (const c of node.children) {
    if (c.tag === 'P' && c.attrs.Name) {
      params[c.attrs.Name] = c.text.trim();
    }
    if (c.tag === 'InstanceData') {
      for (const p of findChildren(c, 'P')) {
        if (p.attrs.Name) params[p.attrs.Name] = p.text.trim();
      }
    }
  }
  return params;
}

function parseEndpointSpec(raw: string): { sid?: string; block?: string; port: number; portKind?: string } {
  const trimmed = raw.trim();
  const hashMatch = /^([^#]+)#([a-zA-Z]+):(\d+)/i.exec(trimmed);
  if (hashMatch) {
    return {
      sid: hashMatch[1].trim(),
      portKind: hashMatch[2].toLowerCase(),
      port: Number(hashMatch[3]) || 1,
    };
  }
  return { sid: trimmed || undefined, port: 1 };
}

function parsePointsMatrix(raw: string | undefined): number[][] | undefined {
  if (!raw) return undefined;
  const inner = raw.replace(/^\[|\]$/g, '').trim();
  if (!inner) return undefined;
  return inner
    .split(';')
    .map((row) =>
      row
        .trim()
        .split(/[\s,]+/)
        .map(Number)
        .filter(Number.isFinite)
    )
    .filter((r) => r.length >= 2);
}

function parsePositionRect(raw: string | undefined): [number, number, number, number] | undefined {
  if (!raw) return undefined;
  const nums = raw
    .replace(/[\[\];]/g, ' ')
    .split(/[\s,]+/)
    .map(Number)
    .filter(Number.isFinite);
  if (nums.length >= 4) {
    return [nums[0], nums[1], nums[2], nums[3]];
  }
  return undefined;
}

function parseXmlBranch(node: XmlNode): ParsedSimBranch {
  const p = extractNodeParams(node);
  const dstSpec = p.Dst ? parseEndpointSpec(p.Dst) : { port: Number(p.DstPort || 1) };
  const dstBlock = p.DstBlock ? p.DstBlock.replace(/\s+/g, ' ').trim() : undefined;
  return {
    points: parsePointsMatrix(p.Points),
    dstSid: dstSpec.sid,
    dstBlock,
    dstInPort: dstBlock ? Number(p.DstPort || 1) : dstSpec.port,
    branches: findChildren(node, 'Branch').map(parseXmlBranch),
  };
}

function extractXmlBlockDefaults(root: XmlNode | null): Map<string, Record<string, string>> {
  const map = new Map<string, Record<string, string>>();
  if (!root) return map;
  for (const bpd of findAllDescendants(root, 'BlockParameterDefaults')) {
    for (const blk of findChildren(bpd, 'Block')) {
      const bt = blk.attrs.BlockType;
      if (!bt) continue;
      const prev = map.get(bt) ?? {};
      map.set(bt, { ...prev, ...extractNodeParams(blk) });
    }
  }
  return map;
}

function parseXmlSystem(
  sysNode: XmlNode,
  externalSystemsByRef?: Map<string, XmlNode>,
  blockDefaults?: Map<string, Record<string, string>>
): ParsedSimSystem {
  const blocks: ParsedSimBlock[] = [];
  const lines: ParsedSimLine[] = [];

  for (const bNode of findChildren(sysNode, 'Block')) {
    const rawParams = extractNodeParams(bNode);
    const blockType = bNode.attrs.BlockType || rawParams.BlockType || 'Unknown';
    const defParams = blockDefaults?.get(blockType) ?? {};
    const params: Record<string, string> = { ...defParams, ...rawParams };

    const sid = bNode.attrs.SID || params.SID || bNode.attrs.Name || `blk_${blocks.length + 1}`;
    const name = (bNode.attrs.Name || params.Name || `Block_${sid}`).replace(/\s+/g, ' ').trim();

    let maskType = params.MaskType || params.SourceType || '';
    if (!maskType && params.SourceBlock) {
      const seg = params.SourceBlock.split('/').pop()?.trim();
      if (seg) maskType = seg;
    }

    const maskNode = findChildren(bNode, 'Mask')[0];
    if (maskNode) {
      const maskParams = extractNodeParams(maskNode);
      const childTypeTag = findChildren(maskNode, 'Type')[0]?.text?.trim();
      if (maskParams.Type) maskType = maskParams.Type;
      else if (childTypeTag) maskType = childTypeTag;

      const maskVarNames = findChildren(maskNode, 'MaskParameter')
        .map((mp) => ({
          name: mp.attrs.Name || extractNodeParams(mp).Name,
          val: mp.attrs.Value ?? extractNodeParams(mp).Value ?? '',
        }))
        .filter((mv) => mv.name);
      for (const mv of maskVarNames) {
        if (mv.name && mv.val !== '' && rawParams[mv.name] === undefined) {
          params[mv.name] = mv.val;
        }
      }
      if (!maskType && maskNode.attrs.Type) maskType = maskNode.attrs.Type;
    }

    // Parse R2019b–R2025b+ <Object PropName="MaskObject" ClassName="Simulink.Mask"> serialization
    for (const objNode of findAllDescendants(bNode, 'Object')) {
      const cls = objNode.attrs.ClassName || '';
      if (/Simulink\.Mask$/i.test(cls) || objNode.attrs.PropName === 'MaskObject') {
        const mp = extractNodeParams(objNode);
        if (mp.Type && !maskType) maskType = mp.Type;
        for (const paramObj of findAllDescendants(objNode, 'Object')) {
          if (/MaskParameter/i.test(paramObj.attrs.ClassName || '')) {
            const pObj = extractNodeParams(paramObj);
            if (pObj.Name && pObj.Value !== undefined && pObj.Value !== '' && rawParams[pObj.Name] === undefined) {
              params[pObj.Name] = pObj.Value;
            }
          }
        }
      }
    }

    // Parse modern Simulink MaskVariables / MaskValueString fallback (supporting @1 / &2 indexing)
    if (params.MaskVariables && params.MaskValueString && !params.P && !params.Gain) {
      const varSpecs = params.MaskVariables.split(';').filter(Boolean);
      const valParts = params.MaskValueString.split('|');
      varSpecs.forEach((vs, idx) => {
        const [lhs, rhs] = vs.split('=');
        const cleanKey = lhs?.trim();
        const slotMatch = /[@&](\d+)/.exec(rhs || '');
        const slotIdx = slotMatch ? Number(slotMatch[1]) - 1 : idx;
        if (cleanKey && valParts[slotIdx] !== undefined && rawParams[cleanKey] === undefined) {
          params[cleanKey] = valParts[slotIdx].trim();
        }
      });
    }

    let subSystem: ParsedSimSystem | undefined;
    const inlineSys = findChildren(bNode, 'System')[0];
    if (inlineSys && (inlineSys.children.length > 0 || !inlineSys.attrs.Ref)) {
      subSystem = parseXmlSystem(inlineSys, externalSystemsByRef, blockDefaults);
    } else if (blockType === 'SubSystem' && externalSystemsByRef) {
      const refRaw =
        inlineSys?.attrs.Ref ||
        findChildren(bNode, 'P').find((p) => p.attrs.Name === 'System')?.attrs.Ref ||
        `system_${sid}`;
      const refKey = refRaw.replace(/\.xml$/i, '').toLowerCase();
      const extSys = externalSystemsByRef.get(refKey);
      if (extSys) {
        subSystem = parseXmlSystem(extSys, externalSystemsByRef, blockDefaults);
      }
    }

    blocks.push({
      sid,
      name,
      blockType,
      maskType: maskType || undefined,
      position: parsePositionRect(params.Position),
      params,
      subSystem,
    });
  }

  for (const lNode of findChildren(sysNode, 'Line')) {
    const p = extractNodeParams(lNode);
    const srcSpec = p.Src ? parseEndpointSpec(p.Src) : { port: Number(p.SrcPort || 1) };
    const dstSpec = p.Dst ? parseEndpointSpec(p.Dst) : { port: Number(p.DstPort || 1) };
    const srcBlock = p.SrcBlock ? p.SrcBlock.replace(/\s+/g, ' ').trim() : undefined;
    const dstBlock = p.DstBlock ? p.DstBlock.replace(/\s+/g, ' ').trim() : undefined;
    lines.push({
      name: p.Name,
      srcSid: srcSpec.sid,
      srcBlock,
      srcOutPort: srcBlock ? Number(p.SrcPort || 1) : srcSpec.port,
      dstSid: dstSpec.sid,
      dstBlock,
      dstInPort: dstBlock ? Number(p.DstPort || 1) : dstSpec.port,
      points: parsePointsMatrix(p.Points),
      branches: findChildren(lNode, 'Branch').map(parseXmlBranch),
    });
  }

  return { blocks, lines };
}

// ============================================================================
// 2. LEGACY .MDL (ASCII/UTF-8 SIMULINK TEXT FORMAT) PARSER
// ============================================================================

interface MdlNode {
  type: string;
  props: Record<string, string>;
  children: MdlNode[];
}

function parseMdlDocument(text: string): MdlNode {
  // Normalize backslash line continuations and strip # comments
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const tokens: string[] = [];
  let buf = '';
  let inQuotes = false;

  for (const rawLine of lines) {
    let i = 0;
    while (i < rawLine.length) {
      const ch = rawLine[i];
      if (ch === '"' && rawLine[i - 1] !== '\\') {
        inQuotes = !inQuotes;
        buf += ch;
      } else if (!inQuotes && ch === '#') {
        break;
      } else {
        buf += ch;
      }
      i++;
    }
    if (!inQuotes) {
      tokens.push(buf);
      buf = '';
    } else {
      buf += '\n';
    }
  }
  if (buf) tokens.push(buf);

  const joined = tokens.join('\n');
  const root: MdlNode = { type: 'Root', props: {}, children: [] };
  const stack: MdlNode[] = [root];

  let pos = 0;
  const len = joined.length;
  const skipWs = () => {
    while (pos < len && /\s/.test(joined[pos])) pos++;
  };
  const readWord = (): string => {
    skipWs();
    const start = pos;
    while (pos < len && !/[\s{}]/.test(joined[pos])) pos++;
    return joined.slice(start, pos);
  };
  const readValue = (): string => {
    skipWs();
    if (pos >= len) return '';
    if (joined[pos] === '"') {
      pos++;
      let out = '';
      while (pos < len) {
        if (joined[pos] === '\\' && pos + 1 < len) {
          const esc = joined[pos + 1];
          out += esc === 'n' ? '\n' : esc === 't' ? ' ' : esc;
          pos += 2;
        } else if (joined[pos] === '"') {
          pos++;
          // Simulink wraps long strings across lines with adjacent "..." literals
          skipWs();
          if (joined[pos] === '"') {
            pos++;
            continue;
          }
          break;
        } else {
          out += joined[pos++];
        }
      }
      return out.trim();
    }
    if (joined[pos] === '[') {
      let depth = 0;
      let out = '';
      while (pos < len) {
        const ch = joined[pos++];
        out += ch;
        if (ch === '[') depth++;
        else if (ch === ']') {
          depth--;
          if (depth <= 0) break;
        }
      }
      return out.trim();
    }
    const start = pos;
    while (pos < len && joined[pos] !== '\n' && joined[pos] !== '}') pos++;
    return joined.slice(start, pos).trim();
  };

  while (pos < len) {
    skipWs();
    if (pos >= len) break;
    if (joined[pos] === '}') {
      pos++;
      if (stack.length > 1) stack.pop();
      continue;
    }
    const key = readWord();
    if (!key) break;
    skipWs();
    if (joined[pos] === '{') {
      pos++;
      const child: MdlNode = { type: key, props: {}, children: [] };
      stack[stack.length - 1].children.push(child);
      stack.push(child);
    } else {
      const val = readValue();
      stack[stack.length - 1].props[key] = val;
    }
  }

  return root;
}

function mdlBranchToParsed(node: MdlNode): ParsedSimBranch {
  const dstBlock = node.props.DstBlock
    ? node.props.DstBlock.replace(/\s+/g, ' ').trim()
    : undefined;
  return {
    points: parsePointsMatrix(node.props.Points),
    dstBlock,
    dstInPort: Number(node.props.DstPort || 1),
    branches: node.children.filter((c) => c.type === 'Branch').map(mdlBranchToParsed),
  };
}

function extractMdlBlockDefaults(modelNode: MdlNode): Map<string, Record<string, string>> {
  const map = new Map<string, Record<string, string>>();
  const bpd = modelNode.children.find((c) => c.type === 'BlockParameterDefaults');
  if (!bpd) return map;
  for (const blk of bpd.children) {
    if (blk.type === 'Block' && blk.props.BlockType) {
      map.set(blk.props.BlockType, { ...blk.props });
    }
  }
  return map;
}

function collectMdlMaskParams(node: MdlNode, out: Record<string, string>, maskOut: { type: string }) {
  for (const child of node.children) {
    if (child.type === 'InstanceData') {
      Object.assign(out, child.props);
    } else if (child.type === 'Object') {
      const cls = child.props.ClassName || '';
      if (/Simulink\.Mask$/i.test(cls) || child.props.PropName === 'MaskObject') {
        if (child.props.Type && !maskOut.type) maskOut.type = child.props.Type;
        collectMdlMaskParams(child, out, maskOut);
      } else if (/MaskParameter/i.test(cls)) {
        if (child.props.Name && child.props.Value !== undefined && child.props.Value !== '') {
          out[child.props.Name] = child.props.Value;
        }
      } else {
        collectMdlMaskParams(child, out, maskOut);
      }
    } else if (child.type === 'Array') {
      collectMdlMaskParams(child, out, maskOut);
    }
  }
}

function mdlSystemToParsed(
  sysNode: MdlNode,
  blockDefaults?: Map<string, Record<string, string>>
): ParsedSimSystem {
  const blocks: ParsedSimBlock[] = [];
  const lines: ParsedSimLine[] = [];

  for (const child of sysNode.children) {
    if (child.type === 'Block') {
      const name = (child.props.Name || `Block_${blocks.length + 1}`).replace(/\s+/g, ' ').trim();
      const sid = child.props.SID || name;
      const blockType = child.props.BlockType || 'Unknown';
      const defParams = blockDefaults?.get(blockType) ?? {};
      const nestedParams: Record<string, string> = {};
      const maskHolder = { type: child.props.MaskType || child.props.SourceType || '' };
      collectMdlMaskParams(child, nestedParams, maskHolder);

      const params: Record<string, string> = { ...defParams, ...nestedParams, ...child.props };

      if (params.MaskVariables && params.MaskValueString && !params.P && !params.Gain) {
        const keys = params.MaskVariables.split(';').filter(Boolean);
        const vals = params.MaskValueString.split('|');
        keys.forEach((k, idx) => {
          const [lhs, rhs] = k.split('=');
          const cleanKey = lhs?.trim();
          const slotMatch = /[@&](\d+)/.exec(rhs || '');
          const slotIdx = slotMatch ? Number(slotMatch[1]) - 1 : idx;
          if (cleanKey && vals[slotIdx] !== undefined && child.props[cleanKey] === undefined) {
            params[cleanKey] = vals[slotIdx].trim();
          }
        });
      }

      let maskType = maskHolder.type;
      if (!maskType && child.props.SourceBlock) {
        const seg = child.props.SourceBlock.split('/').pop()?.trim();
        if (seg) maskType = seg;
      }

      const subNode = child.children.find((c) => c.type === 'System');
      blocks.push({
        sid,
        name,
        blockType,
        maskType: maskType || undefined,
        position: parsePositionRect(params.Position),
        params,
        subSystem: subNode ? mdlSystemToParsed(subNode, blockDefaults) : undefined,
      });
    } else if (child.type === 'Line') {
      lines.push({
        name: child.props.Name,
        srcBlock: child.props.SrcBlock ? child.props.SrcBlock.replace(/\s+/g, ' ').trim() : undefined,
        srcOutPort: Number(child.props.SrcPort || 1),
        dstBlock: child.props.DstBlock ? child.props.DstBlock.replace(/\s+/g, ' ').trim() : undefined,
        dstInPort: Number(child.props.DstPort || 1),
        points: parsePointsMatrix(child.props.Points),
        branches: child.children.filter((c) => c.type === 'Branch').map(mdlBranchToParsed),
      });
    }
  }

  return { blocks, lines };
}

// ============================================================================
// 3. SAFE MATLAB EXPRESSION & WORKSPACE VARIABLE PARSER (ZERO eval())
// ============================================================================

export type MatlabValue = number | number[] | number[][];

function isMatlabTransposeQuote(str: string, idx: number, inString: boolean): boolean {
  if (inString) return false;
  if (idx === 0) return false;
  const prev = str[idx - 1];
  return /[a-zA-Z0-9_.)\]]/.test(prev) || prev === '.';
}

export function parseMatlabScriptAssignments(
  scriptText: string
): { name: string; rawExpr: string }[] {
  // Strip block comments %{ ... %} and join line continuations ...
  const withoutBlockComments = scriptText.replace(/%\{[\s\S]*?%\}/g, '');
  const normalized = withoutBlockComments.replace(/\.\.\.[ \t]*\r?\n/g, ' ');
  const out: { name: string; rawExpr: string }[] = [];

  // Strip trailing % comments line-by-line while distinguishing ' transpose from 'text'
  const cleanedLines = normalized.split(/\r?\n/).map((rawLine) => {
    let line = '';
    let inSingle = false;
    for (let i = 0; i < rawLine.length; i++) {
      const ch = rawLine[i];
      if (ch === "'") {
        if (!isMatlabTransposeQuote(rawLine, i, inSingle)) {
          inSingle = !inSingle;
        }
      }
      if (!inSingle && ch === '%') break;
      line += ch;
    }
    return line;
  });

  const joined = cleanedLines.join('\n');
  const statements: string[] = [];
  let cur = '';
  let depth = 0;
  let inQuotes = false;

  for (let i = 0; i < joined.length; i++) {
    const ch = joined[i];
    if (ch === "'" && !isMatlabTransposeQuote(joined, i, inQuotes)) {
      inQuotes = !inQuotes;
    }
    if (!inQuotes) {
      if (ch === '[' || ch === '(' || ch === '{') depth++;
      else if (ch === ']' || ch === ')' || ch === '}') depth = Math.max(0, depth - 1);
      if ((ch === ';' || ch === '\n') && depth === 0) {
        if (cur.trim()) statements.push(cur.trim());
        cur = '';
        continue;
      }
    }
    cur += ch;
  }
  if (cur.trim()) statements.push(cur.trim());

  for (const trimmed of statements) {
    const m = /^([a-zA-Z_][a-zA-Z0-9_]*)\s*=\s*([\s\S]+)$/.exec(trimmed);
    if (m) {
      out.push({ name: m[1], rawExpr: m[2].replace(/\s+/g, ' ').trim() });
    }
  }
  return out;
}

interface ExprEvalResult {
  value: MatlabValue | null;
  referencedVars: string[];
  unresolvedVars: string[];
}

const RESERVED_MATLAB_SYMS = new Set([
  'pi',
  'inf',
  'nan',
  'true',
  'false',
  'sqrt',
  'abs',
  'sin',
  'cos',
  'tan',
  'exp',
  'log',
  'log10',
  'min',
  'max',
  'pow',
  'eye',
  'zeros',
  'ones',
  'conv',
  'poly',
  'tf',
]);

export function evaluateMatlabExpression(
  exprRaw: string,
  env: Map<string, MatlabValue>
): ExprEvalResult {
  const referencedVars = new Set<string>();
  const unresolvedVars = new Set<string>();
  const trimmed = exprRaw.trim();
  if (!trimmed) return { value: null, referencedVars: [], unresolvedVars: [] };

  // Tokenize with source character offsets so matrix whitespace rules work identically to MATLAB
  type Tok =
    | { type: 'num'; v: number; start: number; end: number }
    | { type: 'id'; v: string; start: number; end: number }
    | { type: 'op'; v: string; start: number; end: number }
    | { type: 'punct'; v: string; start: number; end: number };

  const toks: Tok[] = [];
  let i = 0;
  while (i < trimmed.length) {
    const ch = trimmed[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (/[0-9.]/.test(ch)) {
      const numMatch = /^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/.exec(trimmed.slice(i));
      if (numMatch) {
        toks.push({ type: 'num', v: Number(numMatch[0]), start: i, end: i + numMatch[0].length });
        i += numMatch[0].length;
        continue;
      }
    }
    if (/[a-zA-Z_]/.test(ch)) {
      const idMatch = /^[a-zA-Z_][a-zA-Z0-9_]*/.exec(trimmed.slice(i))!;
      toks.push({ type: 'id', v: idMatch[0], start: i, end: i + idMatch[0].length });
      i += idMatch[0].length;
      continue;
    }
    if (ch === '.' && (trimmed[i + 1] === '*' || trimmed[i + 1] === '/' || trimmed[i + 1] === '^' || trimmed[i + 1] === "'")) {
      toks.push({ type: 'op', v: trimmed[i + 1], start: i, end: i + 2 });
      i += 2;
      continue;
    }
    if ('+-*/^'.includes(ch) || ch === "'") {
      toks.push({ type: 'op', v: ch, start: i, end: i + 1 });
      i++;
      continue;
    }
    if ('()[]{},;'.includes(ch)) {
      toks.push({ type: 'punct', v: ch, start: i, end: i + 1 });
      i++;
      continue;
    }
    // Unsupported character (e.g. string literal)
    return { value: null, referencedVars: [], unresolvedVars: [] };
  }

  let cursor = 0;
  const peek = () => toks[cursor];
  const consume = () => toks[cursor++];

  const toScalar = (v: MatlabValue | null): number | null =>
    typeof v === 'number' && Number.isFinite(v) ? v : null;

  const scaleVal = (v: MatlabValue, k: number): MatlabValue => {
    if (typeof v === 'number') return v * k;
    if (Array.isArray(v[0])) return (v as number[][]).map((row) => row.map((x) => x * k));
    return (v as number[]).map((x) => x * k);
  };

  const addVals = (a: MatlabValue, b: MatlabValue, sign = 1): MatlabValue | null => {
    if (typeof a === 'number' && typeof b === 'number') return a + sign * b;
    if (typeof a === 'number' && Array.isArray(b) && !Array.isArray(b[0])) {
      return (b as number[]).map((x) => a + sign * x);
    }
    if (typeof b === 'number' && Array.isArray(a) && !Array.isArray(a[0])) {
      return (a as number[]).map((x) => x + sign * b);
    }
    if (Array.isArray(a) && Array.isArray(b) && !Array.isArray(a[0]) && !Array.isArray(b[0]) && a.length === b.length) {
      return (a as number[]).map((x, idx) => x + sign * (b as number[])[idx]);
    }
    return null;
  };

  const parseAdd = (inMatrix = false): MatlabValue | null => {
    let left = parseMul();
    while (peek()?.type === 'op' && (peek()!.v === '+' || peek()!.v === '-')) {
      if (inMatrix && cursor > 0) {
        const opTok = peek()!;
        const prevTok = toks[cursor - 1];
        const nextTok = toks[cursor + 1];
        // MATLAB rule inside [ ... ]: `a -b` (space before sign, tight after sign) starts the NEXT matrix element
        if (opTok.start > prevTok.end && nextTok && nextTok.start === opTok.end) {
          break;
        }
      }
      const op = (consume() as { type: 'op'; v: string }).v;
      const right = parseMul();
      if (left === null || right === null) return null;
      left = addVals(left, right, op === '+' ? 1 : -1);
    }
    return left;
  };

  const parseMul = (): MatlabValue | null => {
    let left = parseUnary();
    while (peek()?.type === 'op' && (peek()!.v === '*' || peek()!.v === '/')) {
      const op = (consume() as { type: 'op'; v: string }).v;
      const right = parseUnary();
      if (left === null || right === null) return null;
      const rs = toScalar(right);
      const ls = toScalar(left);
      if (op === '*') {
        if (ls !== null) left = scaleVal(right, ls);
        else if (rs !== null) left = scaleVal(left, rs);
        else return null;
      } else {
        if (rs === null || Math.abs(rs) < 1e-18) return null;
        left = scaleVal(left, 1 / rs);
      }
    }
    return left;
  };

  const parseUnary = (): MatlabValue | null => {
    if (peek()?.type === 'op' && (peek()!.v === '+' || peek()!.v === '-')) {
      const op = (consume() as { type: 'op'; v: string }).v;
      const inner = parseUnary();
      if (inner === null) return null;
      return op === '-' ? scaleVal(inner, -1) : inner;
    }
    return parsePow();
  };

  const parsePow = (): MatlabValue | null => {
    let base = parsePrimary();
    if (peek()?.type === 'op' && peek()!.v === "'") {
      consume();
      if (Array.isArray(base) && Array.isArray(base[0])) {
        const mat = base as number[][];
        const rows = mat.length;
        const cols = mat[0].length;
        base = Array.from({ length: cols }, (_, c) =>
          Array.from({ length: rows }, (__, r) => mat[r][c])
        );
      }
    }
    if (peek()?.type === 'op' && peek()!.v === '^') {
      consume();
      const exp = parseUnary();
      const bs = toScalar(base);
      const es = toScalar(exp);
      if (bs === null || es === null) return null;
      return Math.pow(bs, es);
    }
    return base;
  };

  const parseMatrix = (): MatlabValue | null => {
    consume(); // '['
    const rows: number[][] = [[]];
    while (cursor < toks.length) {
      const tk = peek();
      if (!tk) return null;
      if (tk.type === 'punct' && tk.v === ']') {
        consume();
        break;
      }
      if (tk.type === 'punct' && tk.v === ';') {
        consume();
        rows.push([]);
        continue;
      }
      if (tk.type === 'punct' && tk.v === ',') {
        consume();
        continue;
      }
      const val = parseAdd(true);
      if (val === null) return null;
      if (typeof val === 'number') {
        rows[rows.length - 1].push(val);
      } else if (!Array.isArray(val[0])) {
        rows[rows.length - 1].push(...(val as number[]));
      } else {
        return null;
      }
    }
    const cleanRows = rows.filter((r) => r.length > 0);
    if (cleanRows.length === 0) return [];
    if (cleanRows.length === 1) return cleanRows[0];
    return cleanRows;
  };

  const parsePrimary = (): MatlabValue | null => {
    const tk = peek();
    if (!tk) return null;

    if (tk.type === 'num') {
      consume();
      return tk.v;
    }

    if (tk.type === 'punct' && tk.v === '[') {
      return parseMatrix();
    }

    if (tk.type === 'punct' && tk.v === '(') {
      consume();
      const inner = parseAdd();
      if (peek()?.type === 'punct' && peek()!.v === ')') consume();
      return inner;
    }

    if (tk.type === 'id') {
      consume();
      const id = tk.v;
      const lower = id.toLowerCase();

      // Function call
      if (peek()?.type === 'punct' && peek()!.v === '(') {
        consume();
        const args: MatlabValue[] = [];
        while (cursor < toks.length && !(peek()?.type === 'punct' && peek()!.v === ')')) {
          const argVal = parseAdd();
          if (argVal !== null) args.push(argVal);
          if (peek()?.type === 'punct' && peek()!.v === ',') consume();
          else if (peek()?.type === 'punct' && peek()!.v !== ')') break;
        }
        if (peek()?.type === 'punct' && peek()!.v === ')') consume();
        const a0 = toScalar(args[0] ?? null);
        const a1 = toScalar(args[1] ?? null);
        switch (lower) {
          case 'sqrt':
            return a0 !== null && a0 >= 0 ? Math.sqrt(a0) : null;
          case 'abs':
            return a0 !== null ? Math.abs(a0) : null;
          case 'sin':
            return a0 !== null ? Math.sin(a0) : null;
          case 'cos':
            return a0 !== null ? Math.cos(a0) : null;
          case 'tan':
            return a0 !== null ? Math.tan(a0) : null;
          case 'exp':
            return a0 !== null ? Math.exp(a0) : null;
          case 'log':
            return a0 !== null && a0 > 0 ? Math.log(a0) : null;
          case 'log10':
            return a0 !== null && a0 > 0 ? Math.log10(a0) : null;
          case 'min':
            return a0 !== null && a1 !== null ? Math.min(a0, a1) : a0;
          case 'max':
            return a0 !== null && a1 !== null ? Math.max(a0, a1) : a0;
          case 'eye': {
            const n = Math.max(1, Math.min(6, Math.round(a0 ?? 2)));
            return Array.from({ length: n }, (_, r) =>
              Array.from({ length: n }, (__, c) => (r === c ? 1 : 0))
            );
          }
          case 'zeros': {
            const rN = Math.max(1, Math.min(6, Math.round(a0 ?? 1)));
            const cN = Math.max(1, Math.min(6, Math.round(a1 ?? rN)));
            if (rN === 1) return Array.from({ length: cN }, () => 0);
            return Array.from({ length: rN }, () => Array.from({ length: cN }, () => 0));
          }
          case 'ones': {
            const rN = Math.max(1, Math.min(6, Math.round(a0 ?? 1)));
            const cN = Math.max(1, Math.min(6, Math.round(a1 ?? rN)));
            if (rN === 1) return Array.from({ length: cN }, () => 1);
            return Array.from({ length: rN }, () => Array.from({ length: cN }, () => 1));
          }
          case 'conv': {
            const pA = asPolyVector(args[0] ?? null);
            const pB = asPolyVector(args[1] ?? null);
            return pA && pB ? polyMul(pA, pB) : null;
          }
          case 'poly': {
            const roots = asPolyVector(args[0] ?? null);
            return roots ? rootsToMonicPoly(roots) : null;
          }
          default:
            return null;
        }
      }

      if (lower === 'pi') return Math.PI;
      if (lower === 'inf') return Infinity;
      if (lower === 'true') return 1;
      if (lower === 'false') return 0;

      if (!RESERVED_MATLAB_SYMS.has(lower)) {
        referencedVars.add(id);
        if (env.has(id)) {
          return env.get(id)!;
        }
        unresolvedVars.add(id);
      }
      return null;
    }

    return null;
  };

  const val = parseAdd();
  return {
    value: val,
    referencedVars: Array.from(referencedVars),
    unresolvedVars: Array.from(unresolvedVars),
  };
}

function asScalar(v: MatlabValue | null): number | undefined {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (Array.isArray(v) && v.length === 1 && typeof v[0] === 'number' && Number.isFinite(v[0])) {
    return v[0];
  }
  return undefined;
}

function asPolyVector(v: MatlabValue | null): number[] | undefined {
  if (typeof v === 'number' && Number.isFinite(v)) return [v];
  if (Array.isArray(v) && v.length > 0 && !Array.isArray(v[0])) {
    const nums = (v as number[]).filter(Number.isFinite);
    return nums.length > 0 ? nums : undefined;
  }
  if (Array.isArray(v) && v.length === 1 && Array.isArray(v[0])) {
    const nums = (v[0] as number[]).filter(Number.isFinite);
    return nums.length > 0 ? nums : undefined;
  }
  if (Array.isArray(v) && v.length > 1 && Array.isArray(v[0]) && (v[0] as number[]).length === 1) {
    const nums = (v as number[][]).map((r) => r[0]).filter(Number.isFinite);
    return nums.length > 0 ? nums : undefined;
  }
  return undefined;
}

function asMatrix2D(v: MatlabValue | null): number[][] | undefined {
  if (typeof v === 'number' && Number.isFinite(v)) return [[v]];
  if (Array.isArray(v) && v.length > 0) {
    if (!Array.isArray(v[0])) return [v as number[]];
    return v as number[][];
  }
  return undefined;
}

// ============================================================================
// 4. CONTROL THEORY CONVERSIONS FOR SIMULINK BLOCKS
// ============================================================================

function rootsToMonicPoly(roots: number[]): number[] {
  let p = [1];
  for (const r of roots) {
    p = polyMul(p, [1, -r]);
  }
  return p;
}

/**
 * Exact Faddeev-LeVerrier SISO state-space to transfer function G(s) = C(sI - A)^-1 B + D
 */
function stateSpaceSisoToTf(
  A: number[][],
  B: number[][],
  C: number[][],
  Dval: number
): { num: number[]; den: number[] } | null {
  const n = A.length;
  if (n === 0 || A.some((r) => r.length !== n)) return null;

  const bVec = B.map((r) => r[0] ?? 0);
  const cVec = C[0] ?? new Array(n).fill(0);
  if (bVec.length !== n || cVec.length !== n) return null;

  const eye = (): number[][] =>
    Array.from({ length: n }, (_, r) => Array.from({ length: n }, (__, c) => (r === c ? 1 : 0)));
  const matMul = (X: number[][], Y: number[][]): number[][] =>
    Array.from({ length: n }, (_, r) =>
      Array.from({ length: n }, (__, c) => {
        let s = 0;
        for (let k = 0; k < n; k++) s += X[r][k] * Y[k][c];
        return s;
      })
    );
  const trace = (X: number[][]): number => {
    let t = 0;
    for (let i = 0; i < n; i++) t += X[i][i];
    return t;
  };

  // det(sI - A) = s^n + c_1 s^(n-1) + ... + c_n
  // adj(sI - A) = M_0 s^(n-1) + M_1 s^(n-2) + ... + M_{n-1}
  const den = new Array(n + 1).fill(0);
  den[0] = 1;
  const M: number[][][] = [eye()];
  const adjNum = new Array(n).fill(0);

  for (let k = 1; k <= n; k++) {
    const Mprev = M[k - 1];
    // c_k = -(1/k) * tr(A * M_{k-1})
    const AM = matMul(A, Mprev);
    const ck = -trace(AM) / k;
    den[k] = ck;

    // Contribution of C * M_{k-1} * B to s^(n-k)
    let scalarTerm = 0;
    for (let r = 0; r < n; r++) {
      let mb = 0;
      for (let c = 0; c < n; c++) mb += Mprev[r][c] * bVec[c];
      scalarTerm += cVec[r] * mb;
    }
    adjNum[k - 1] = scalarTerm;

    if (k < n) {
      const Ik = eye();
      const Mk = AM.map((row, r) => row.map((v, c) => v + ck * Ik[r][c]));
      M.push(Mk);
    }
  }

  const tfNum = polyAdd([0, ...adjNum], polyScale(den, Dval));
  return {
    num: trimLeadingZeros(tfNum),
    den: trimLeadingZeros(den),
  };
}

/**
 * Bilinear (Tustin) z-domain -> s-domain conversion: z = (1 + (Ts/2)s) / (1 - (Ts/2)s)
 */
function discreteTfZtoS(
  numZ: number[],
  denZ: number[],
  ts: number
): { num: number[]; den: number[] } {
  const halfTs = Math.max(1e-4, ts) * 0.5;
  const deg = Math.max(numZ.length, denZ.length) - 1;
  const pad = (p: number[]) => [...new Array(deg + 1 - p.length).fill(0), ...p];
  const nPad = pad(numZ);
  const dPad = pad(denZ);

  const powPoly = (base: number[], pwr: number): number[] => {
    let res = [1];
    for (let i = 0; i < pwr; i++) res = polyMul(res, base);
    return res;
  };

  const zNum = [halfTs, 1]; // 1 + (Ts/2)s
  const zDen = [-halfTs, 1]; // 1 - (Ts/2)s

  let numS = [0];
  let denS = [0];
  for (let i = 0; i <= deg; i++) {
    const pwr = deg - i; // z^pwr
    const factor = polyMul(powPoly(zNum, pwr), powPoly(zDen, deg - pwr));
    numS = polyAdd(numS, polyScale(factor, nPad[i]));
    denS = polyAdd(denS, polyScale(factor, dPad[i]));
  }
  const lead = Math.abs(denS[0]) > 1e-12 ? denS[0] : 1;
  return {
    num: trimLeadingZeros(numS.map((v) => v / lead)),
    den: trimLeadingZeros(denS.map((v) => v / lead)),
  };
}

// ============================================================================
// 5. ENTRY FILE PARSER (STAGE 1: INSPECT .SLX / .MDL / .XML + .M SCRIPTS)
// ============================================================================

export async function parseSimulinkPackage(
  file: File,
  companionScriptFiles: File[] = []
): Promise<SimulinkParsedPackage> {
  const filename = file.name || 'simulink_model';
  const ext = filename.toLowerCase().split('.').pop() || '';
  const embeddedVars: { name: string; rawExpr: string; source: 'model_workspace' | 'm_script' }[] = [];

  for (const mf of companionScriptFiles) {
    try {
      const mText = await mf.text();
      if (mf.name.toLowerCase().endsWith('.json')) {
        const parsedJson = JSON.parse(mText) as Record<string, unknown>;
        for (const [k, v] of Object.entries(parsedJson)) {
          embeddedVars.push({
            name: k,
            rawExpr: JSON.stringify(v),
            source: 'm_script',
          });
        }
      } else {
        for (const assign of parseMatlabScriptAssignments(mText)) {
          embeddedVars.push({ ...assign, source: 'm_script' });
        }
      }
    } catch {
      // ignore invalid companion file
    }
  }

  if (ext === 'mdl') {
    try {
      const text = await file.text();
      const root = parseMdlDocument(text);
      const modelNode = root.children.find((c) => c.type === 'Model');
      if (!modelNode) {
        return {
          ok: false,
          error: 'Could not find a Model { ... } block in the .mdl file.',
          sourceFormat: 'mdl',
          filename,
          modelName: filename.replace(/\.mdl$/i, ''),
          simulinkVersion: 'Unknown (.mdl)',
          rawConfig: { solverRaw: 'ode45', stopTimeRaw: '5.0' },
          rootSystem: null,
          embeddedVars,
          externalVarNames: [],
          matBinaryFiles: [],
          dataFilesDetected: [],
        };
      }
      const sysNode = modelNode.children.find((c) => c.type === 'System');
      const configArr = modelNode.children.find((c) => c.type === 'Array');
      const solverRaw =
        modelNode.props.Solver ||
        configArr?.children?.[0]?.children?.find((c) => c.props.Solver)?.props.Solver ||
        'ode45';
      const stopTimeRaw =
        modelNode.props.StopTime ||
        configArr?.children?.[0]?.children?.find((c) => c.props.StopTime)?.props.StopTime ||
        '5.0';

      if (modelNode.props.PreLoadFcn) {
        for (const a of parseMatlabScriptAssignments(modelNode.props.PreLoadFcn)) {
          embeddedVars.push({ ...a, source: 'model_workspace' });
        }
      }
      if (modelNode.props.InitFcn) {
        for (const a of parseMatlabScriptAssignments(modelNode.props.InitFcn)) {
          embeddedVars.push({ ...a, source: 'model_workspace' });
        }
      }

      const mDefaults = extractMdlBlockDefaults(modelNode);
      const rootSystem = sysNode ? mdlSystemToParsed(sysNode, mDefaults) : null;
      return {
        ok: Boolean(rootSystem && rootSystem.blocks.length > 0),
        error: !rootSystem || rootSystem.blocks.length === 0 ? 'No blocks found in .mdl System.' : undefined,
        sourceFormat: 'mdl',
        filename,
        modelName: modelNode.props.Name || filename.replace(/\.mdl$/i, ''),
        simulinkVersion: modelNode.props.Version || 'Legacy .mdl',
        rawConfig: { solverRaw, stopTimeRaw },
        rootSystem,
        embeddedVars,
        externalVarNames: [],
        matBinaryFiles: [],
        dataFilesDetected: [],
      };
    } catch (e) {
      return {
        ok: false,
        error: e instanceof Error ? e.message : 'Failed to read .mdl file.',
        sourceFormat: 'mdl',
        filename,
        modelName: filename.replace(/\.mdl$/i, ''),
        simulinkVersion: 'Legacy .mdl',
        rawConfig: { solverRaw: 'ode45', stopTimeRaw: '5.0' },
        rootSystem: null,
        embeddedVars,
        externalVarNames: [],
        matBinaryFiles: [],
        dataFilesDetected: [],
      };
    }
  }

  // .slx (ZIP archive) or standalone .xml
  let bdXmlText = '';
  let rootSysXmlText = '';
  const externalSystems = new Map<string, XmlNode>();
  const xmlDefaults = new Map<string, Record<string, string>>();
  let solverRaw = 'ode45';
  let stopTimeRaw = '5.0';
  let simulinkVersion = 'Simulink XML';
  let modelName = filename.replace(/\.(slx|xml)$/i, '');
  const matBinaryFiles: string[] = [];
  const dataFilesDetected: string[] = [];
  let sourceFormat: 'slx' | 'xml' = 'xml';

  if (ext === 'slx') {
    sourceFormat = 'slx';
    try {
      const buf = await file.arrayBuffer();
      const zip = await JSZip.loadAsync(buf);
      const entryNames = Object.keys(zip.files);

      for (const name of entryNames) {
        const lower = name.toLowerCase();
        if (lower.endsWith('.mat')) matBinaryFiles.push(name);
        if (lower.endsWith('.sldd') || lower.endsWith('.csv') || lower.endsWith('.m')) {
          dataFilesDetected.push(name);
        }
        if (lower.endsWith('.m')) {
          const mContent = await zip.files[name].async('string');
          for (const a of parseMatlabScriptAssignments(mContent)) {
            embeddedVars.push({ ...a, source: 'model_workspace' });
          }
        }
      }

      const bdEntry = zip.file('simulink/blockdiagram.xml');
      if (bdEntry) {
        bdXmlText = await bdEntry.async('string');
      }
      const rootSysEntry = zip.file('simulink/systems/system_root.xml');
      if (rootSysEntry) {
        rootSysXmlText = await rootSysEntry.async('string');
      }

      // Load modular R2019b+ subsystem XMLs (case-insensitive key)
      for (const name of entryNames) {
        const m = /^simulink\/systems\/(system_[^/]+)\.xml$/i.exec(name);
        if (m && m[1].toLowerCase() !== 'system_root') {
          const txt = await zip.files[name].async('string');
          const sysXml = parseXmlTree(txt);
          if (sysXml) {
            const sysTag = sysXml.tag === 'System' ? sysXml : findFirstDescendant(sysXml, 'System');
            if (sysTag) externalSystems.set(m[1].toLowerCase(), sysTag);
          }
        }
      }

      // ConfigSet0 or ConfigSet XML (including nested ConfigSet paths; prefer explicit ode* over 'auto')
      const pickSolver = (current: string, candidate: string) => {
        const c = candidate.trim();
        if (!c) return current;
        const isGeneric = /^(auto|variablestepauto|fixedstepauto)$/i.test(c);
        const curIsExplicit = !/^(auto|variablestepauto|fixedstepauto)$/i.test(current);
        if (isGeneric && curIsExplicit) return current;
        return c;
      };
      const cfgEntries = entryNames.filter((n) => /^simulink\/.*configset\d*\.xml$/i.test(n));
      for (const cfgPath of cfgEntries) {
        const cfgText = await zip.files[cfgPath].async('string');
        const cfgTree = parseXmlTree(cfgText);
        if (cfgTree) {
          for (const pNode of findAllDescendants(cfgTree, 'P')) {
            if (pNode.attrs.Name === 'Solver' || pNode.attrs.Name === 'SolverName') {
              solverRaw = pickSolver(solverRaw, pNode.text);
            }
            if (pNode.attrs.Name === 'StopTime') {
              stopTimeRaw = pNode.text.trim() || stopTimeRaw;
            }
          }
        }
      }

      // Embedded ModelWorkspace XML (supports both MATLABCode and Object ClassName="Simulink.WorkspaceVar")
      const mwsEntries = entryNames.filter((n) => /modelworkspace|workspace/i.test(n) && n.endsWith('.xml'));
      for (const mwsPath of mwsEntries) {
        const mwsText = await zip.files[mwsPath].async('string');
        const mwsTree = parseXmlTree(mwsText);
        if (mwsTree) {
          for (const pNode of findAllDescendants(mwsTree, 'P')) {
            if (pNode.attrs.Name === 'MATLABCode' && pNode.text.trim()) {
              for (const a of parseMatlabScriptAssignments(pNode.text)) {
                embeddedVars.push({ ...a, source: 'model_workspace' });
              }
            }
          }
          for (const objNode of findAllDescendants(mwsTree, 'Object')) {
            if (/WorkspaceVar|Simulink\.Parameter/i.test(objNode.attrs.ClassName || '')) {
              const op = extractNodeParams(objNode);
              if (op.Name && op.Value !== undefined && op.Value !== '') {
                embeddedVars.push({ name: op.Name, rawExpr: op.Value, source: 'model_workspace' });
              }
            }
          }
        }
      }

      // Extract bddefaults.xml if present
      const bddEntry = zip.file('simulink/bddefaults.xml');
      if (bddEntry) {
        const bddText = await bddEntry.async('string');
        const bddTree = parseXmlTree(bddText);
        if (bddTree) {
          for (const [bt, defMap] of extractXmlBlockDefaults(bddTree).entries()) {
            const existing = xmlDefaults.get(bt) ?? {};
            xmlDefaults.set(bt, { ...existing, ...defMap });
          }
        }
      }
    } catch (e) {
      return {
        ok: false,
        error: `Failed to unpack .slx ZIP container: ${e instanceof Error ? e.message : 'Invalid archive'}`,
        sourceFormat: 'slx',
        filename,
        modelName,
        simulinkVersion,
        rawConfig: { solverRaw, stopTimeRaw },
        rootSystem: null,
        embeddedVars,
        externalVarNames: [],
        matBinaryFiles,
        dataFilesDetected,
      };
    }
  } else {
    bdXmlText = await file.text();
  }

  const bdTree = bdXmlText ? parseXmlTree(bdXmlText) : null;
  if (bdTree) {
    for (const [bt, defMap] of extractXmlBlockDefaults(bdTree).entries()) {
      const existing = xmlDefaults.get(bt) ?? {};
      xmlDefaults.set(bt, { ...existing, ...defMap });
    }
    const modelEl = bdTree.tag === 'Model' ? bdTree : findFirstDescendant(bdTree, 'Model');
    if (modelEl) {
      if (modelEl.attrs.Name) modelName = modelEl.attrs.Name;
      for (const pNode of findChildren(modelEl, 'P')) {
        if (pNode.attrs.Name === 'Version') simulinkVersion = `Simulink ${pNode.text.trim()}`;
        if (pNode.attrs.Name === 'PreLoadFcn' || pNode.attrs.Name === 'InitFcn') {
          for (const a of parseMatlabScriptAssignments(pNode.text)) {
            embeddedVars.push({ ...a, source: 'model_workspace' });
          }
        }
      }
    }
    // Check inline ConfigurationSet & WorkspaceVar in blockdiagram.xml
    for (const pNode of findAllDescendants(bdTree, 'P')) {
      if (pNode.attrs.Name === 'Solver' || pNode.attrs.Name === 'SolverName') {
        if (pNode.text.trim()) solverRaw = pNode.text.trim();
      }
      if (pNode.attrs.Name === 'StopTime') {
        if (pNode.text.trim()) stopTimeRaw = pNode.text.trim();
      }
      if (pNode.attrs.Name === 'MATLABCode' && pNode.text.trim()) {
        for (const a of parseMatlabScriptAssignments(pNode.text)) {
          embeddedVars.push({ ...a, source: 'model_workspace' });
        }
      }
    }
    for (const objNode of findAllDescendants(bdTree, 'Object')) {
      if (/WorkspaceVar|Simulink\.Parameter/i.test(objNode.attrs.ClassName || '')) {
        const op = extractNodeParams(objNode);
        if (op.Name && op.Value !== undefined && op.Value !== '') {
          embeddedVars.push({ name: op.Name, rawExpr: op.Value, source: 'model_workspace' });
        }
      }
    }
  }

  let rootSysNode: XmlNode | null = null;
  if (rootSysXmlText) {
    const tree = parseXmlTree(rootSysXmlText);
    if (tree) {
      rootSysNode = tree.tag === 'System' ? tree : findFirstDescendant(tree, 'System');
    }
  }
  if (!rootSysNode && bdTree) {
    const modelEl = bdTree.tag === 'Model' ? bdTree : findFirstDescendant(bdTree, 'Model');
    if (modelEl) {
      rootSysNode = findChildren(modelEl, 'System')[0] ?? findFirstDescendant(modelEl, 'System');
    } else if (bdTree.tag === 'System') {
      rootSysNode = bdTree;
    } else {
      rootSysNode = findFirstDescendant(bdTree, 'System');
    }
  }

  const rootSystem = rootSysNode ? parseXmlSystem(rootSysNode, externalSystems, xmlDefaults) : null;
  if (!rootSystem || rootSystem.blocks.length === 0) {
    return {
      ok: false,
      error: 'No Simulink <System> blocks found in uploaded file (ensure valid .slx, .mdl, or Simulink blockdiagram XML).',
      sourceFormat,
      filename,
      modelName,
      simulinkVersion,
      rawConfig: { solverRaw, stopTimeRaw },
      rootSystem: null,
      embeddedVars,
      externalVarNames: [],
      matBinaryFiles,
      dataFilesDetected,
    };
  }

  return {
    ok: true,
    sourceFormat,
    filename,
    modelName,
    simulinkVersion,
    rawConfig: { solverRaw, stopTimeRaw },
    rootSystem,
    embeddedVars,
    externalVarNames: [],
    matBinaryFiles,
    dataFilesDetected,
  };
}

// ============================================================================
// 6. FULL MAPPING, FLATTENING, LAYOUT & AUDIT BUILDER (STAGE 2)
// ============================================================================

function flattenSubsystems(root: ParsedSimSystem): {
  blocks: ParsedSimBlock[];
  lines: ParsedSimLine[];
  flattenedCount: number;
  flattenedAudits: SimulinkBlockAuditItem[];
} {
  let flattenedCount = 0;
  const flattenedAudits: SimulinkBlockAuditItem[] = [];

  const expandBranchesToSimpleLines = (
    rawLines: ParsedSimLine[],
    resolveFn: (sid: string | undefined, name: string | undefined) => string | undefined
  ): ParsedSimLine[] => {
    const flat: ParsedSimLine[] = [];
    for (const ln of rawLines) {
      const srcSid = resolveFn(ln.srcSid, ln.srcBlock);
      if (ln.dstSid || ln.dstBlock) {
        flat.push({
          name: ln.name,
          srcSid,
          srcOutPort: ln.srcOutPort,
          dstSid: resolveFn(ln.dstSid, ln.dstBlock),
          dstInPort: ln.dstInPort,
          branches: [],
        });
      }
      const walk = (br: ParsedSimBranch) => {
        if (br.dstSid || br.dstBlock) {
          flat.push({
            name: ln.name,
            srcSid,
            srcOutPort: ln.srcOutPort,
            dstSid: resolveFn(br.dstSid, br.dstBlock),
            dstInPort: br.dstInPort,
            branches: [],
          });
        }
        br.branches.forEach(walk);
      };
      ln.branches.forEach(walk);
    }
    return flat;
  };

  const expand = (
    sys: ParsedSimSystem,
    prefix: string,
    offsetX: number,
    offsetY: number
  ): {
    blocks: ParsedSimBlock[];
    lines: ParsedSimLine[];
    inportsByPortNum: Map<number, string>;
    outportsByPortNum: Map<number, string>;
  } => {
    const outBlocks: ParsedSimBlock[] = [];
    let outLines: ParsedSimLine[] = [];
    const subInMaps = new Map<string, { inMap: Map<number, string>; outMap: Map<number, string> }>();
    const sidByName = new Map<string, string>();
    const localInports = new Map<number, string>();
    const localOutports = new Map<number, string>();

    sys.blocks.forEach((b) => {
      sidByName.set(b.name, b.sid);
    });

    for (const blk of sys.blocks) {
      const scopedSid = prefix ? `${prefix}::${blk.sid}` : blk.sid;
      const maskL = (blk.maskType || '').toLowerCase();
      const isCompositeSub =
        blk.blockType === 'SubSystem' &&
        blk.subSystem &&
        !maskL.includes('pid') &&
        !maskL.includes('noise') &&
        !maskL.includes('chirp') &&
        !maskL.includes('ramp');

      if (isCompositeSub && blk.subSystem) {
        flattenedCount++;
        const bx = blk.position ? blk.position[0] : offsetX;
        const by = blk.position ? blk.position[1] : offsetY;
        const inner = expand(blk.subSystem, scopedSid, bx, by);
        outBlocks.push(...inner.blocks);
        outLines.push(...inner.lines);
        subInMaps.set(scopedSid, {
          inMap: inner.inportsByPortNum,
          outMap: inner.outportsByPortNum,
        });
        flattenedAudits.push({
          simSid: blk.sid,
          simName: blk.name,
          simBlockType: 'SubSystem',
          mappedKind: null,
          mappedBlockId: null,
          status: 'flattened',
          rawPosition: blk.position,
          rawParams: blk.params,
          resolvedParams: {},
          note: `SubSystem flattened inline (${inner.blocks.length} internal blocks).`,
        });
        continue;
      }

      if (prefix && (blk.blockType === 'Inport' || blk.blockType === 'Outport')) {
        const portNum = Number(blk.params.Port || 1);
        if (blk.blockType === 'Inport') localInports.set(portNum, scopedSid);
        else localOutports.set(portNum, scopedSid);
      }

      const shiftedPos: [number, number, number, number] | undefined = blk.position
        ? [
            blk.position[0] + offsetX,
            blk.position[1] + offsetY,
            blk.position[2] + offsetX,
            blk.position[3] + offsetY,
          ]
        : undefined;

      outBlocks.push({
        ...blk,
        sid: scopedSid,
        position: shiftedPos,
      });
    }

    const resolveEndpoint = (sidRaw: string | undefined, nameRaw: string | undefined): string | undefined => {
      if (sidRaw) return prefix ? `${prefix}::${sidRaw}` : sidRaw;
      if (nameRaw && sidByName.has(nameRaw)) {
        const rawSid = sidByName.get(nameRaw)!;
        return prefix ? `${prefix}::${rawSid}` : rawSid;
      }
      return undefined;
    };

    outLines.push(...expandBranchesToSimpleLines(sys.lines, resolveEndpoint));

    // Bypass Inport / Outport glue nodes inside flattened subsystems (including branched feeds)
    if (subInMaps.size > 0) {
      for (const [subSid, maps] of subInMaps.entries()) {
        for (const ln of outLines) {
          if (ln.dstSid === subSid) {
            ln.dstSid = maps.inMap.get(ln.dstInPort) ?? ln.dstSid;
          }
          if (ln.srcSid === subSid) {
            ln.srcSid = maps.outMap.get(ln.srcOutPort) ?? ln.srcSid;
          }
        }
      }

      const childBridgeIds = new Set<string>();
      for (const maps of subInMaps.values()) {
        for (const id of maps.inMap.values()) childBridgeIds.add(id);
        for (const id of maps.outMap.values()) childBridgeIds.add(id);
      }

      for (const pSid of childBridgeIds) {
        const incoming = outLines.filter((l) => l.dstSid === pSid);
        const outgoing = outLines.filter((l) => l.srcSid === pSid);
        outLines = outLines.filter((l) => l.srcSid !== pSid && l.dstSid !== pSid);
        for (const inc of incoming) {
          for (const out of outgoing) {
            outLines.push({
              name: inc.name || out.name,
              srcSid: inc.srcSid,
              srcOutPort: inc.srcOutPort,
              dstSid: out.dstSid,
              dstInPort: out.dstInPort,
              branches: [],
            });
          }
        }
      }

      const cleanBlocks = outBlocks.filter((b) => !childBridgeIds.has(b.sid));
      return {
        blocks: cleanBlocks,
        lines: outLines,
        inportsByPortNum: localInports,
        outportsByPortNum: localOutports,
      };
    }

    return {
      blocks: outBlocks,
      lines: outLines,
      inportsByPortNum: localInports,
      outportsByPortNum: localOutports,
    };
  };

  const expanded = expand(root, '', 0, 0);

  // Resolve virtual Goto / From wireless signal tags + Terminator + passthrough bus shims
  let blocks = expanded.blocks;
  let lines = expanded.lines;

  const gotoBlocks = blocks.filter((b) => b.blockType === 'Goto');
  const fromBlocks = blocks.filter((b) => b.blockType === 'From');
  if (gotoBlocks.length > 0 && fromBlocks.length > 0) {
    const gotoByTag = new Map<string, ParsedSimBlock[]>();
    for (const gb of gotoBlocks) {
      const tag = gb.params.GotoTag || gb.name;
      const arr = gotoByTag.get(tag) ?? [];
      arr.push(gb);
      gotoByTag.set(tag, arr);
    }
    const virtualTagIds = new Set<string>([...gotoBlocks, ...fromBlocks].map((b) => b.sid));
    for (const fb of fromBlocks) {
      const tag = fb.params.GotoTag || fb.name;
      const matches = gotoByTag.get(tag) ?? [];
      const outgoing = lines.filter((l) => l.srcSid === fb.sid);
      for (const gb of matches) {
        const incoming = lines.filter((l) => l.dstSid === gb.sid);
        for (const inc of incoming) {
          for (const out of outgoing) {
            lines.push({
              name: tag,
              srcSid: inc.srcSid,
              srcOutPort: inc.srcOutPort,
              dstSid: out.dstSid,
              dstInPort: out.dstInPort,
              branches: [],
            });
          }
        }
      }
      flattenedAudits.push({
        simSid: fb.sid,
        simName: fb.name,
        simBlockType: 'From/Goto',
        mappedKind: null,
        mappedBlockId: null,
        status: 'flattened',
        rawPosition: fb.position,
        rawParams: fb.params,
        resolvedParams: {},
        note: `Wireless Goto/From tag "${tag}" bridged directly as signal wire.`,
      });
    }
    blocks = blocks.filter((b) => !virtualTagIds.has(b.sid));
    lines = lines.filter(
      (l) => (!l.srcSid || !virtualTagIds.has(l.srcSid)) && (!l.dstSid || !virtualTagIds.has(l.dstSid))
    );
  }

  // Strip Terminator blocks & bypass DataTypeConversion/SignalSpecification/RateTransition/Mux->Scope shims cleanly
  const terminatorIds = new Set(blocks.filter((b) => b.blockType === 'Terminator').map((b) => b.sid));
  if (terminatorIds.size > 0) {
    for (const tb of blocks.filter((b) => terminatorIds.has(b.sid))) {
      flattenedAudits.push({
        simSid: tb.sid,
        simName: tb.name,
        simBlockType: 'Terminator',
        mappedKind: null,
        mappedBlockId: null,
        status: 'flattened',
        rawPosition: tb.position,
        rawParams: tb.params,
        resolvedParams: {},
        note: 'Terminator sink safely omitted (no open-loop effect).',
      });
    }
    blocks = blocks.filter((b) => !terminatorIds.has(b.sid));
    lines = lines.filter((l) => !l.dstSid || !terminatorIds.has(l.dstSid));
  }

  const shimTypes = new Set(['SignalConversion', 'DataTypeConversion', 'SignalSpecification', 'RateTransition']);
  const shimBlocks = blocks.filter((b) => shimTypes.has(b.blockType));
  if (shimBlocks.length > 0) {
    const shimIds = new Set(shimBlocks.map((b) => b.sid));
    for (const sb of shimBlocks) {
      const inc = lines.filter((l) => l.dstSid === sb.sid);
      const out = lines.filter((l) => l.srcSid === sb.sid);
      lines = lines.filter((l) => l.srcSid !== sb.sid && l.dstSid !== sb.sid);
      for (const iLine of inc) {
        for (const oLine of out) {
          lines.push({
            name: iLine.name || oLine.name,
            srcSid: iLine.srcSid,
            srcOutPort: iLine.srcOutPort,
            dstSid: oLine.dstSid,
            dstInPort: oLine.dstInPort,
            branches: [],
          });
        }
      }
      flattenedAudits.push({
        simSid: sb.sid,
        simName: sb.name,
        simBlockType: sb.blockType,
        mappedKind: null,
        mappedBlockId: null,
        status: 'flattened',
        rawPosition: sb.position,
        rawParams: sb.params,
        resolvedParams: {},
        note: `${sb.blockType} signal shim bypassed transparently.`,
      });
    }
    blocks = blocks.filter((b) => !shimIds.has(b.sid));
  }

  return {
    blocks,
    lines,
    flattenedCount,
    flattenedAudits,
  };
}

function mapSimulinkSolver(raw: string): { solver: SolverMethod; note?: string } {
  const s = raw.trim().toLowerCase();
  if (!s || s === 'ode45' || s === 'ode23' || s === 'variablestepauto' || s === 'auto') {
    return { solver: 'RK45' };
  }
  if (s === 'ode4' || s === 'ode3' || s === 'ode5' || s === 'ode8' || s === 'ode113') {
    return { solver: 'RK4' };
  }
  if (s === 'ode23t' || s === 'ode15s' || s === 'ode23tb' || s === 'ode14x' || s === 'fixedstepdiscrete') {
    return { solver: 'Tustin' };
  }
  if (s === 'ode1' || s === 'ode1be') {
    return { solver: 'Euler' };
  }
  return {
    solver: 'RK45',
    note: `Simulink solver "${raw}" mapped to RK45 sub-stepped solver.`,
  };
}

export function compileSimulinkImport(
  pkg: SimulinkParsedPackage,
  options: {
    varOverrides?: Record<string, string>;
    layoutMode?: 'preserve' | 'auto_lr';
  } = {}
): SimulinkImportResult {
  if (!pkg.ok || !pkg.rootSystem) {
    return {
      ok: false,
      error: pkg.error || 'No valid Simulink system found.',
      blocks: [],
      wires: [],
      projectFilename: `${pkg.modelName}.csd`,
      solver: 'RK45',
      simTime: 5.0,
      parsedPackage: pkg,
      audit: {
        sourceFormat: pkg.sourceFormat,
        filename: pkg.filename,
        modelName: pkg.modelName,
        simulinkVersion: pkg.simulinkVersion,
        config: {
          solverRaw: pkg.rawConfig.solverRaw,
          mappedSolver: 'RK45',
          stopTimeRaw: pkg.rawConfig.stopTimeRaw,
          simTime: 5.0,
          sampleTimesDetected: [],
        },
        blocksParsedTotal: 0,
        subsystemsFlattened: 0,
        blockMappings: [],
        wireMappings: [],
        variables: [],
        dataAudit: [],
        layoutStats: {
          boundingBox: [0, 0, 0, 0],
          scaleApplied: 1,
          overlapResolvedCount: 0,
          layoutMode: options.layoutMode ?? 'preserve',
        },
      },
    };
  }

  // Step 1: Workspace variable environment build (iterative resolution for dependent MATLAB vars)
  const overrides = options.varOverrides ?? {};
  const varEntriesMap = new Map<string, SimulinkVariableEntry>();
  const env = new Map<string, MatlabValue>();

  for (const item of pkg.embeddedVars) {
    varEntriesMap.set(item.name, {
      name: item.name,
      rawExpr: item.rawExpr,
      value: null,
      source: item.source,
      usedByBlocks: [],
    });
  }
  for (const [k, rawVal] of Object.entries(overrides)) {
    if (rawVal !== undefined && rawVal.trim() !== '') {
      varEntriesMap.set(k, {
        name: k,
        rawExpr: rawVal.trim(),
        value: null,
        source: 'override',
        usedByBlocks: varEntriesMap.get(k)?.usedByBlocks ?? [],
      });
    }
  }

  for (let pass = 0; pass < 6; pass++) {
    let progressed = false;
    for (const entry of varEntriesMap.values()) {
      if (entry.value !== null) continue;
      const res = evaluateMatlabExpression(entry.rawExpr, env);
      if (res.value !== null) {
        entry.value = res.value;
        env.set(entry.name, res.value);
        progressed = true;
      }
    }
    if (!progressed) break;
  }

  const trackAndEval = (rawExpr: string | undefined, blockLabel: string): MatlabValue | null => {
    if (!rawExpr) return null;
    const res = evaluateMatlabExpression(rawExpr, env);
    for (const vName of res.referencedVars) {
      let existing = varEntriesMap.get(vName);
      if (!existing) {
        existing = {
          name: vName,
          rawExpr: '',
          value: null,
          source: 'unresolved',
          usedByBlocks: [],
        };
        varEntriesMap.set(vName, existing);
      }
      if (!existing.usedByBlocks.includes(blockLabel)) {
        existing.usedByBlocks.push(blockLabel);
      }
    }
    return res.value;
  };

  // Step 2: Flatten SubSystems
  const { blocks: rawBlocks, lines: rawLines, flattenedCount, flattenedAudits } = flattenSubsystems(
    pkg.rootSystem
  );

  // Step 3: ConfigSet evaluation
  const dataAudit: SimulinkDataAuditNote[] = [];
  const { solver: mappedSolver, note: solverNote } = mapSimulinkSolver(pkg.rawConfig.solverRaw);
  const stopEval = trackAndEval(pkg.rawConfig.stopTimeRaw, 'Simulation ConfigSet');
  const stopScalar = asScalar(stopEval);
  const simTime = stopScalar && stopScalar > 0 ? Math.min(20, Math.max(1, stopScalar)) : 5.0;
  if (solverNote) {
    dataAudit.push({
      category: 'solver',
      severity: 'info',
      title: 'Solver Mapping',
      detail: solverNote,
    });
  }
  if (stopScalar && stopScalar > 20) {
    dataAudit.push({
      category: 'solver',
      severity: 'warning',
      title: 'StopTime Clamped to 20s Max',
      detail: `Simulink StopTime=${stopScalar}s exceeds workspace slider max (20s); clamped to 20s.`,
    });
  }
  if (pkg.matBinaryFiles.length > 0) {
    dataAudit.push({
      category: 'workspace_data',
      severity: 'warning',
      title: 'Binary .mat Data Files Detected',
      detail: `Archive contains ${pkg.matBinaryFiles.join(', ')}. Export parameters to a .m script or bind unresolved symbols below.`,
    });
  }

  // Step 4: Map each Simulink block -> Feedback Loop Studio DiagramBlock
  const blockMappings: SimulinkBlockAuditItem[] = [...flattenedAudits];
  const convertedBlocks: DiagramBlock[] = [];
  const sidToMappedId = new Map<string, string>();
  const sidToSumInputSigns = new Map<string, string>();
  const usedIds = new Set<string>();
  const sampleTimesDetected = new Set<number>();

  const makeUniqueId = (base: string) => {
    const clean = base.replace(/[^a-zA-Z0-9_-]/g, '-').replace(/-+/g, '-').slice(0, 26) || 'blk';
    let cand = clean;
    let c = 2;
    while (usedIds.has(cand)) {
      cand = `${clean}-${c++}`;
    }
    usedIds.add(cand);
    return cand;
  };

  rawBlocks.forEach((sb, idx) => {
    const p = sb.params;
    const label = `${sb.name} (SID ${sb.sid})`;
    const maskLower = (sb.maskType || '').toLowerCase();
    const bt = sb.blockType;

    const recordTs = (rawTs: string | undefined) => {
      const ts = asScalar(trackAndEval(rawTs, label));
      if (ts !== undefined && ts > 0) sampleTimesDetected.add(ts);
      return ts;
    };
    recordTs(p.SampleTime);

    let kind: BlockKind | null = null;
    let status: SimulinkBlockAuditItem['status'] = 'exact';
    let params: BlockParams = {};
    let note = '';

    // 4a. Masked / Reference Simulink library controllers first
    if (maskLower.includes('pid 1dof') || maskLower === 'pid controller' || maskLower.includes('discrete pid controller') || bt === 'PID') {
      const ctrlVariant = (p.Controller || 'PID').toUpperCase();
      const form = (p.Form || 'Parallel').toLowerCase();
      const kpRaw = asScalar(trackAndEval(p.P, label)) ?? 4.5;
      const kiRaw = asScalar(trackAndEval(p.I, label)) ?? 2.1;
      const kdRaw = asScalar(trackAndEval(p.D, label)) ?? 0.8;
      const filterN = Math.max(5, asScalar(trackAndEval(p.N, label)) ?? 80);
      const isIdeal = form.includes('ideal');
      const kp = kpRaw;
      const ki = isIdeal ? kpRaw * kiRaw : kiRaw;
      const kd = isIdeal ? kpRaw * kdRaw : kdRaw;
      const isDiscrete = (p.TimeDomain || '').toLowerCase().includes('discrete') || (recordTs(p.SampleTime) ?? -1) > 0;
      const ts = recordTs(p.SampleTime) ?? 0.02;

      if (ctrlVariant === 'P') {
        kind = 'gain';
        params = { gain: kp };
        note = 'Simulink P-only PID block mapped to Gain.';
      } else if (ctrlVariant === 'I') {
        kind = 'integrator';
        params = { gain: kiRaw, initialCondition: asScalar(trackAndEval(p.InitialConditionForIntegrator, label)) ?? 0 };
        note = `Simulink I-only controller mapped to Integrator (Ki=${kiRaw}).`;
      } else if (ctrlVariant === 'PI') {
        kind = 'pi_controller';
        params = { kp, ki };
        note = isIdeal ? `Converted Ideal PI -> Parallel (Kp=${kp.toFixed(2)}, Ki=${ki.toFixed(2)}).` : 'Exact PI parallel mapping.';
      } else if (ctrlVariant === 'PD') {
        kind = 'pd_controller';
        params = { kp, kd, filterN };
        note = isIdeal ? `Converted Ideal PD -> Parallel (Kp=${kp.toFixed(2)}, Kd=${kd.toFixed(2)}).` : 'Exact PD with filter N mapping.';
      } else if (isDiscrete) {
        kind = 'digital_pid';
        params = { kp, ki, kd, filterN, sampleTime: Math.max(0.001, ts) };
        note = `Discrete PID(z) mapped with Ts=${ts}s, N=${filterN}.`;
      } else {
        kind = 'pid_controller';
        params = { kp, ki, kd, filterN };
        note = isIdeal
          ? `Converted Ideal PID to Parallel (Kp=${kp.toFixed(2)}, Ki=${ki.toFixed(2)}, Kd=${kd.toFixed(2)}, N=${filterN}).`
          : `Exact Parallel PID(s) mapping (Kp=${kp.toFixed(2)}, Ki=${ki.toFixed(2)}, Kd=${kd.toFixed(2)}, N=${filterN}).`;
      }
    } else if (maskLower.includes('pid 2dof')) {
      const form = (p.Form || 'Parallel').toLowerCase();
      const kpRaw = asScalar(trackAndEval(p.P, label)) ?? 5.0;
      const kiRaw = asScalar(trackAndEval(p.I, label)) ?? 2.4;
      const kdRaw = asScalar(trackAndEval(p.D, label)) ?? 1.1;
      const isIdeal = form.includes('ideal');
      const b = asScalar(trackAndEval(p.b, label)) ?? 0.75;
      const c = asScalar(trackAndEval(p.c, label)) ?? 0.4;
      const filterN = Math.max(5, asScalar(trackAndEval(p.N, label)) ?? 80);
      kind = 'pid_2dof';
      params = {
        kp: kpRaw,
        ki: isIdeal ? kpRaw * kiRaw : kiRaw,
        kd: isIdeal ? kpRaw * kdRaw : kdRaw,
        setpointWeightB: b,
        setpointWeightC: c,
        filterN,
      };
      note = `2-DOF PID mapped with setpoint weights b=${b}, c=${c}.`;
    } else if (maskLower.includes('ramp') && bt !== 'Ramp') {
      const rampSlope = asScalar(trackAndEval(p.slope ?? p.Slope, label)) ?? 0.5;
      const stepTime = Math.max(0, asScalar(trackAndEval(p.start ?? p.Start, label)) ?? 0);
      kind = 'ramp_input';
      params = { rampSlope, stepTime };
      note = `Library Ramp slope=${rampSlope}/s starting at t=${stepTime}s.`;
    } else if ((maskLower.includes('white noise') || maskLower.includes('band-limited')) && bt !== 'BandLimitedWhiteNoise') {
      kind = 'noise';
      const cov = asScalar(trackAndEval(p.Cov ?? p.Variance, label));
      params = {
        stepAmplitude: 0,
        noiseStd: cov ? Math.sqrt(Math.max(0.001, cov)) : 0.12,
        noiseSeed: asScalar(trackAndEval(p.seed ?? p.Seed, label)) ?? 17,
      };
      status = 'approximated';
      note = 'Library Band-Limited White Noise mapped to noise waveform.';
    } else if (maskLower.includes('chirp') && bt !== 'Chirp') {
      kind = 'chirp_signal';
      const amp = asScalar(trackAndEval(p.Amplitude, label)) ?? 1.0;
      const f0 = asScalar(trackAndEval(p.f1, label)) ?? 0.3;
      const f1 = asScalar(trackAndEval(p.f2, label)) ?? 4.0;
      params = { stepAmplitude: amp, frequency: f0, freqEnd: f1 };
      status = 'approximated';
      note = `Library Chirp mapped (${f0}..${f1} Hz).`;
    } else {
      switch (bt) {
        case 'Step':
        case 'Inport': {
          const stepTime = Math.max(0, asScalar(trackAndEval(p.Time, label)) ?? 0);
          const beforeVal = asScalar(trackAndEval(p.Before, label)) ?? 0;
          const afterVal = asScalar(trackAndEval(p.After, label)) ?? 1.0;
          kind = 'step_input';
          params = { stepAmplitude: afterVal, stepTime };
          if (bt === 'Inport') {
            status = 'approximated';
            note = 'Top-level Inport excited with unit Step R(s) = 1.0 for closed-loop evaluation.';
          } else if (Math.abs(beforeVal) > 1e-6) {
            status = 'approximated';
            note = `Step Before=${beforeVal} normalized to 0 initial offset (After=${afterVal} at t=${stepTime}s).`;
          } else {
            note = `Step amplitude=${afterVal}, t0=${stepTime}s.`;
          }
          break;
        }

        case 'Ramp': {
          const rampSlope = asScalar(trackAndEval(p.Slope, label)) ?? 0.5;
          const stepTime = Math.max(0, asScalar(trackAndEval(p.Start, label)) ?? 0);
          kind = 'ramp_input';
          params = { rampSlope, stepTime };
          note = `Ramp slope=${rampSlope}/s starting at t=${stepTime}s.`;
          break;
        }

        case 'Constant': {
          const dcOffset = asScalar(trackAndEval(p.Value, label)) ?? 1.0;
          kind = 'constant_source';
          params = { dcOffset };
          note = `Constant source C = ${dcOffset}.`;
          break;
        }

        case 'Sin':
        case 'SineWave': {
          const amp = asScalar(trackAndEval(p.Amplitude, label)) ?? 1.0;
          const freqRad = asScalar(trackAndEval(p.Frequency, label)) ?? 6.283185;
          const freqHz = Math.max(0.01, freqRad / (2 * Math.PI));
          const bias = asScalar(trackAndEval(p.Bias, label)) ?? 0;
          kind = 'sine_wave';
          params = { stepAmplitude: amp, frequency: Number(freqHz.toFixed(4)), dcOffset: bias };
          status = 'approximated';
          note = `Converted Simulink rad/s (${freqRad.toFixed(2)} rad/s) to ${freqHz.toFixed(3)} Hz.`;
          dataAudit.push({
            category: 'unit_conversion',
            severity: 'info',
            title: `${sb.name}: Sine Frequency Unit Conversion`,
            detail: `Simulink ω=${freqRad.toFixed(3)} rad/s converted to f=${freqHz.toFixed(3)} Hz.`,
          });
          break;
        }

        case 'PulseGenerator': {
          const amp = asScalar(trackAndEval(p.Amplitude, label)) ?? 1.0;
          const period = Math.max(0.05, asScalar(trackAndEval(p.Period, label)) ?? 2.0);
          const duty = Math.max(5, Math.min(95, asScalar(trackAndEval(p.PulseWidth, label)) ?? 50));
          kind = 'pulse_generator';
          params = { stepAmplitude: amp, frequency: Number((1 / period).toFixed(4)), dutyCycle: duty };
          note = `Pulse period=${period}s -> f=${(1 / period).toFixed(3)} Hz, duty=${duty}%.`;
          break;
        }

        case 'SignalGenerator':
        case 'Chirp': {
          kind = 'chirp_signal';
          const amp = asScalar(trackAndEval(p.Amplitude, label)) ?? 1.0;
          const f0 = asScalar(trackAndEval(p.f1, label)) ?? 0.3;
          const f1 = asScalar(trackAndEval(p.f2, label)) ?? 4.0;
          params = { stepAmplitude: amp, frequency: f0, freqEnd: f1 };
          status = 'approximated';
          note = `Mapped signal generator/chirp (${f0}..${f1} Hz).`;
          break;
        }

        case 'RandomNumber':
        case 'UniformRandomNumber':
        case 'BandLimitedWhiteNoise': {
          kind = 'noise';
          const std = asScalar(trackAndEval(p.Variance ?? p.Cov, label));
          params = {
            stepAmplitude: 0,
            noiseStd: std ? Math.sqrt(Math.max(0.001, std)) : 0.12,
            noiseSeed: asScalar(trackAndEval(p.Seed, label)) ?? 17,
          };
          status = 'approximated';
          note = 'Stochastic Simulink noise mapped to deterministic band-limited noise waveform.';
          break;
        }

        case 'Sum': {
          // Simulink omitted Inputs defaults to "++" (or integer N -> N pluses)
          const rawDef = (p.Inputs ?? '++').replace(/\|/g, '').trim();
          const rawInputs = /^\d+$/.test(rawDef)
            ? '+'.repeat(Math.max(2, Number(rawDef)))
            : rawDef || '++';
          sidToSumInputSigns.set(sb.sid, rawInputs);
          const s0 = rawInputs[0] === '-' ? '-' : '+';
          const s1 = rawInputs[1] === '-' ? '-' : '+';
          let signs: '+-' | '++' | '--' = '++';
          if ((s0 === '+' && s1 === '-') || (s0 === '-' && s1 === '+')) {
            signs = '+-';
          } else if (s0 === '-' && s1 === '-') {
            signs = '--';
          }
          kind = 'summing_point';
          params = { signs };
          if (rawInputs.length > 2) {
            status = 'approximated';
            note = `Simulink Sum "${p.Inputs}" has ${rawInputs.length} inputs; signed ports routed by sign string.`;
            dataAudit.push({
              category: 'signal_bus',
              severity: 'warning',
              title: `${sb.name}: Multi-Input Sum (${p.Inputs})`,
              detail: `More than 2 summing ports detected; additional incoming wires sum directly into the junction node.`,
            });
          } else if (s0 === '-' && s1 === '+') {
            status = 'approximated';
            note = `Sum "${p.Inputs}" (-+) mapped to (+-) with port 1/2 wired to (-)/(+) for exact sign parity.`;
          } else {
            note = `Sum signs "${p.Inputs ?? '++ (default)'}" mapped to (${signs}).`;
          }
          break;
        }

        case 'Gain': {
          const gain = asScalar(trackAndEval(p.Gain, label)) ?? 1.0;
          kind = 'gain';
          params = { gain };
          note = `Scalar gain K = ${gain}.`;
          break;
        }

        case 'Integrator': {
          const ic = asScalar(trackAndEval(p.InitialCondition, label)) ?? 0;
          if ((p.LimitOutput || '').toLowerCase() === 'on') {
            kind = 'integrator_antiwindup';
            params = {
              gain: 1.0,
              initialCondition: ic,
              satMin: asScalar(trackAndEval(p.LowerSaturationLimit, label)) ?? -5,
              satMax: asScalar(trackAndEval(p.UpperSaturationLimit, label)) ?? 5,
            };
            note = `Limited Integrator mapped to Anti-Windup 1/s ([${params.satMin}, ${params.satMax}]).`;
          } else {
            kind = 'integrator';
            params = { gain: 1.0, initialCondition: ic };
            note = `Continuous Integrator 1/s (IC=${ic}).`;
          }
          break;
        }

        case 'Derivative': {
          kind = 'derivative';
          params = { kd: 1.0, filterN: 80 };
          status = 'approximated';
          note = 'Ideal Simulink Derivative du/dt realized with high-bandwidth filter N=80 rad/s for causal ODE stability.';
          break;
        }

        case 'TransferFcn': {
          const num = asPolyVector(trackAndEval(p.Numerator, label)) ?? [1];
          const den = asPolyVector(trackAndEval(p.Denominator, label)) ?? [1, 2, 4];
          // Place double_integrator cleanly if exact 1/s^2, otherwise preserve exact transfer function
          const nameLower = sb.name.toLowerCase();
          if (nameLower.includes('sensor') || nameLower.includes('feedback') || nameLower.includes('h(s)')) {
            kind = 'sensor';
            params = { num: trimLeadingZeros(num), den: trimLeadingZeros(den) };
          } else {
            kind = 'plant_tf';
            params = { num: trimLeadingZeros(num), den: trimLeadingZeros(den) };
          }
          note = `Continuous Transfer Fcn [${num.join(', ')}] / [${den.join(', ')}].`;
          break;
        }

        case 'ZeroPoleGain': {
          const zeros = asPolyVector(trackAndEval(p.Zeros, label)) ?? [];
          const poles = asPolyVector(trackAndEval(p.Poles, label)) ?? [-1, -2];
          const kGain = asScalar(trackAndEval(p.Gain, label)) ?? 1.0;
          const num = polyScale(rootsToMonicPoly(zeros), kGain);
          const den = rootsToMonicPoly(poles);
          kind = 'transfer_function';
          params = { num: trimLeadingZeros(num), den: trimLeadingZeros(den) };
          note = `Expanded ZPK (Z=[${zeros.join(',')}], P=[${poles.join(',')}], K=${kGain}) into exact N(s)/D(s).`;
          break;
        }

        case 'StateSpace': {
          const A = asMatrix2D(trackAndEval(p.A, label)) ?? [[0, 1], [-4, -2]];
          const B = asMatrix2D(trackAndEval(p.B, label)) ?? [[0], [1]];
          const C = asMatrix2D(trackAndEval(p.C, label)) ?? [[1, 0]];
          const Dmat = asMatrix2D(trackAndEval(p.D, label)) ?? [[0]];
          const Dval = Dmat[0]?.[0] ?? 0;

          if (A.length === 2 && A[0].length === 2 && B.length === 2 && C[0]?.length === 2) {
            kind = 'state_space';
            params = {
              ssA: [A[0][0], A[0][1], A[1][0], A[1][1]],
              ssB: [B[0][0] ?? 0, B[1][0] ?? 0],
              ssC: [C[0][0] ?? 0, C[0][1] ?? 0],
              ssD: Dval,
            };
            note = 'Exact 2x2 continuous State-Space (A,B,C,D) mapping.';
          } else {
            const tf = stateSpaceSisoToTf(A, B, C, Dval);
            if (tf) {
              kind = 'transfer_function';
              params = { num: tf.num, den: tf.den };
              status = 'approximated';
              note = `${A.length}x${A.length} State-Space reduced via Faddeev-LeVerrier to equivalent SISO Transfer Fcn.`;
              dataAudit.push({
                category: 'matrix_order',
                severity: 'info',
                title: `${sb.name}: Order-${A.length} State-Space Conversion`,
                detail: `Computed exact SISO transfer function C(sI-A)^-1 B + D for ${A.length}-state system.`,
              });
            } else {
              kind = 'state_space';
              params = { ...CATALOG_MAP.get('state_space')!.defaultParams };
              status = 'fallback';
              note = 'Non-SISO or malformed matrix; defaulted to 2x2 State-Space template.';
            }
          }
          break;
        }

        case 'DiscreteTransferFcn': {
          const numZ = asPolyVector(trackAndEval(p.Numerator, label)) ?? [1];
          const denZ = asPolyVector(trackAndEval(p.Denominator, label)) ?? [1, -0.8];
          const ts = Math.max(0.001, recordTs(p.SampleTime) ?? 0.02);
          const cont = discreteTfZtoS(numZ, denZ, ts);
          kind = 'transfer_function';
          params = { num: cont.num, den: cont.den };
          status = 'approximated';
          note = `Discrete H(z) at Ts=${ts}s transformed via Tustin bilinear map to continuous G(s).`;
          dataAudit.push({
            category: 'sample_rate',
            severity: 'info',
            title: `${sb.name}: Discrete H(z) -> Tustin G(s)`,
            detail: `Applied bilinear z=(1+sTs/2)/(1-sTs/2) at Ts=${ts}s.`,
          });
          break;
        }

        case 'TransportDelay': {
          const tau = Math.max(0, asScalar(trackAndEval(p.DelayTime, label)) ?? 0.06);
          kind = 'transport_delay';
          params = { tau };
          note = `Pure transport delay τ = ${tau}s.`;
          break;
        }

        case 'Saturate': {
          const satMin = asScalar(trackAndEval(p.LowerLimit, label)) ?? -6;
          const satMax = asScalar(trackAndEval(p.UpperLimit, label)) ?? 6;
          kind = 'saturation';
          params = { satMin, satMax };
          note = `Saturation [${satMin}, ${satMax}].`;
          break;
        }

        case 'RateLimiter': {
          const rise = Math.abs(asScalar(trackAndEval(p.RisingSlewLimit, label)) ?? 12);
          const fall = Math.abs(asScalar(trackAndEval(p.FallingSlewLimit, label)) ?? rise);
          kind = 'rate_limiter';
          params = { slewRate: (rise + fall) / 2 };
          note = `Rate limiter slew = ±${((rise + fall) / 2).toFixed(2)}/s.`;
          break;
        }

        case 'DeadZone': {
          const upper = Math.abs(asScalar(trackAndEval(p.UpperValue, label)) ?? 0.15);
          const lower = Math.abs(asScalar(trackAndEval(p.LowerValue, label)) ?? upper);
          const db = (upper + lower) / 2;
          kind = 'dead_zone';
          params = { deadband: db };
          status = Math.abs(upper - lower) > 1e-4 ? 'approximated' : 'exact';
          note = `Symmetric deadband ±${db.toFixed(3)}.`;
          break;
        }

        case 'Backlash': {
          const width = Math.abs(asScalar(trackAndEval(p.BacklashWidth, label)) ?? 0.24);
          kind = 'backlash';
          params = { deadband: width / 2 };
          note = `Simulink BacklashWidth=${width} mapped to half-gap=${(width / 2).toFixed(3)}.`;
          break;
        }

        case 'Relay': {
          const onSw = asScalar(trackAndEval(p.OnSwitchValue, label)) ?? 0.2;
          const offSw = asScalar(trackAndEval(p.OffSwitchValue, label)) ?? -0.2;
          const hi = asScalar(trackAndEval(p.OnOutputValue, label)) ?? 4;
          const lo = asScalar(trackAndEval(p.OffOutputValue, label)) ?? -4;
          kind = 'hysteresis_relay';
          params = { deadband: Math.max(0.01, Math.abs(onSw - offSw) / 2), satMax: hi, satMin: lo };
          note = `Hysteresis relay [${lo}, ${hi}] with ±${params.deadband?.toFixed(2)} threshold.`;
          break;
        }

        case 'Quantizer': {
          const quantStep = Math.max(1e-4, asScalar(trackAndEval(p.QuantizationInterval, label)) ?? 0.05);
          kind = 'quantizer';
          params = { quantStep };
          note = `Uniform quantizer step Δ = ${quantStep}.`;
          break;
        }

        case 'ZeroOrderHold': {
          const sampleTime = Math.max(0.001, recordTs(p.SampleTime) ?? 0.04);
          kind = 'zoh';
          params = { sampleTime };
          note = `Zero-Order Hold Ts = ${sampleTime}s.`;
          break;
        }

        case 'UnitDelay': {
          const sampleTime = Math.max(0.001, recordTs(p.SampleTime) ?? 0.02);
          kind = 'transport_delay';
          params = { tau: sampleTime };
          status = 'approximated';
          note = `UnitDelay z^-1 approximated as pure sample delay τ = Ts (${sampleTime}s).`;
          break;
        }

        case 'DiscreteIntegrator': {
          const gainval = asScalar(trackAndEval(p.gainval, label)) ?? 1.0;
          const ic = asScalar(trackAndEval(p.InitialCondition, label)) ?? 0;
          recordTs(p.SampleTime);
          kind = 'integrator';
          params = { gain: gainval, initialCondition: ic };
          status = 'approximated';
          note = `DiscreteIntegrator mapped to continuous integrator (K=${gainval}, IC=${ic}).`;
          break;
        }

        case 'Bias': {
          kind = 'bias_block';
          params = { dcOffset: asScalar(trackAndEval(p.Bias, label)) ?? 0.2 };
          note = `Bias offset +(${params.dcOffset}).`;
          break;
        }

        case 'Abs': {
          kind = 'abs_block';
          params = {};
          note = 'Absolute value |u|.';
          break;
        }

        case 'Scope':
        case 'FloatingScope':
        case 'Outport':
        case 'ToWorkspace':
        case 'Display': {
          kind = 'scope';
          params = {};
          if (bt === 'ToWorkspace') {
            status = 'approximated';
            note = `ToWorkspace ("${p.VariableName || 'simout'}") tapped as Scope sink.`;
          } else if (bt === 'Outport' || bt === 'Display') {
            status = 'approximated';
            note = `${bt} mapped to Scope sink.`;
          } else {
            note = 'Time-domain Scope sink.';
          }
          break;
        }

        default: {
          // Non-directly supported blocks (Mux, Demux, S-Function, MATLAB Function, Product, etc.)
          kind = 'gain';
          params = { gain: 1.0 };
          status = 'unsupported';
          note = `Simulink "${bt}" has no native catalog equivalent — replaced with unity passthrough K=1 for connectivity audit.`;
          dataAudit.push({
            category: 'signal_bus',
            severity: 'warning',
            title: `Unsupported Block "${sb.name}" (${bt})`,
            detail: `Replaced with unity passthrough (K=1). Inspect or replace manually if nonlinear/algebraic logic is needed.`,
          });
          break;
        }
      }
    }

    if (!kind) return;

    const id = makeUniqueId(sb.name);
    sidToMappedId.set(sb.sid, id);
    const isCircle = kind === 'summing_point';
    const rawCx = sb.position ? (sb.position[0] + sb.position[2]) / 2 : 120 + (idx % 5) * 140;
    const rawCy = sb.position ? (sb.position[1] + sb.position[3]) / 2 : 180 + Math.floor(idx / 5) * 96;

    const block: DiagramBlock = {
      id,
      kind,
      title: sb.name.slice(0, 28),
      x: rawCx,
      y: rawCy,
      width: isCircle ? 36 : 132,
      height: isCircle ? 36 : 64,
      hasInPort: !SOURCE_KINDS.has(kind),
      hasOutPort: !SINK_KINDS.has(kind),
      hasMinusPort: isCircle,
      params,
    };

    convertedBlocks.push(block);
    blockMappings.push({
      simSid: sb.sid,
      simName: sb.name,
      simBlockType: bt,
      simMaskType: sb.maskType,
      mappedKind: kind,
      mappedBlockId: id,
      status,
      rawPosition: sb.position,
      rawParams: p,
      resolvedParams: params,
      note,
    });
  });

  // Step 5: Map Interconnections (<Line> and nested <Branch>)
  const convertedWires: DiagramWire[] = [];
  const wireMappings: SimulinkWireAuditItem[] = [];
  const blockById = new Map(convertedBlocks.map((b) => [b.id, b]));
  const nameToSid = new Map(rawBlocks.map((rb) => [rb.name, rb.sid]));

  const resolveSimSid = (sidRaw: string | undefined, blkNameRaw: string | undefined): string | undefined => {
    if (sidRaw && sidToMappedId.has(sidRaw)) return sidRaw;
    if (blkNameRaw && nameToSid.has(blkNameRaw)) return nameToSid.get(blkNameRaw);
    return undefined;
  };

  let wireSeq = 0;
  const addWireRecord = (
    srcSid: string | undefined,
    dstSid: string | undefined,
    dstPortNum: number,
    isBranched: boolean,
    label?: string
  ) => {
    const fromId = srcSid ? sidToMappedId.get(srcSid) : undefined;
    const toId = dstSid ? sidToMappedId.get(dstSid) : undefined;
    const fromBlk = fromId ? blockById.get(fromId) : undefined;
    const toBlk = toId ? blockById.get(toId) : undefined;

    let toPort: 'in' | 'minus' = 'in';
    if (toBlk?.kind === 'summing_point') {
      const signStr = sidToSumInputSigns.get(dstSid || '') || '++';
      const portSign = signStr[Math.max(0, dstPortNum - 1)] || '+';
      if (toBlk.params.signs === '+-') {
        toPort = portSign === '-' ? 'minus' : 'in';
      } else {
        toPort = dstPortNum >= 2 ? 'minus' : 'in';
      }
    }

    if (!fromBlk || !toBlk || fromBlk.id === toBlk.id || !fromBlk.hasOutPort || !toBlk.hasInPort) {
      wireMappings.push({
        fromLabel: fromBlk?.title || srcSid || '?',
        toLabel: toBlk?.title || dstSid || '?',
        toPort,
        status: 'dropped',
        note: 'Unconnected or incompatible port direction.',
      });
      return;
    }

    const exists = convertedWires.some(
      (w) => w.fromBlockId === fromBlk.id && w.toBlockId === toBlk.id && w.toPort === toPort
    );
    if (!exists) {
      convertedWires.push({
        id: `slx-w-${++wireSeq}`,
        fromBlockId: fromBlk.id,
        fromPort: 'out',
        toBlockId: toBlk.id,
        toPort,
        label: label ? label.slice(0, 18) : undefined,
      });
    }

    wireMappings.push({
      fromLabel: fromBlk.title,
      toLabel: toBlk.title,
      toPort,
      status: isBranched ? 'branched' : 'connected',
      note: toBlk.kind === 'summing_point' ? `Port ${dstPortNum} -> ${toPort}` : undefined,
    });
  };

  for (const ln of rawLines) {
    const srcSid = resolveSimSid(ln.srcSid, ln.srcBlock);
    if (ln.dstSid || ln.dstBlock) {
      const dstSid = resolveSimSid(ln.dstSid, ln.dstBlock);
      addWireRecord(srcSid, dstSid, ln.dstInPort, false, ln.name);
    }
    const walkBranch = (br: ParsedSimBranch) => {
      if (br.dstSid || br.dstBlock) {
        const dstSid = resolveSimSid(br.dstSid, br.dstBlock);
        addWireRecord(srcSid, dstSid, br.dstInPort, true, ln.name);
      }
      br.branches.forEach(walkBranch);
    };
    ln.branches.forEach(walkBranch);
  }

  // Step 6: Layout Normalization (Preserve Simulink coordinates with de-overlap OR Auto Left-to-Right)
  const layoutMode = options.layoutMode ?? 'preserve';
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const b of convertedBlocks) {
    if (b.x < minX) minX = b.x;
    if (b.y < minY) minY = b.y;
    if (b.x > maxX) maxX = b.x;
    if (b.y > maxY) maxY = b.y;
  }
  if (!Number.isFinite(minX)) {
    minX = 0;
    minY = 0;
    maxX = 600;
    maxY = 300;
  }

  const snap16 = (v: number) => Math.round(v / 16) * 16;
  let scaleApplied = 1;
  let overlapResolvedCount = 0;

  if (layoutMode === 'auto_lr' && convertedBlocks.length > 0) {
    // Topological left-to-right layering starting from sources
    const layer = new Map<string, number>();
    const sources = convertedBlocks.filter((b) => SOURCE_KINDS.has(b.kind));
    const queue = sources.map((s) => s.id);
    sources.forEach((s) => layer.set(s.id, 0));
    while (queue.length > 0) {
      const id = queue.shift()!;
      const curL = layer.get(id) ?? 0;
      for (const w of convertedWires) {
        if (w.fromBlockId !== id) continue;
        const target = blockById.get(w.toBlockId);
        if (!target) continue;
        // Break feedback return edges into layer-lower loops
        if (target.kind === 'summing_point' && w.toPort === 'minus') continue;
        if (!layer.has(w.toBlockId) || layer.get(w.toBlockId)! < curL + 1) {
          layer.set(w.toBlockId, Math.min(curL + 1, 8));
          queue.push(w.toBlockId);
        }
      }
    }
    const rowCounters = new Map<number, number>();
    convertedBlocks.forEach((b, i) => {
      const col = layer.get(b.id) ?? (b.kind === 'sensor' ? 3 : i % 5);
      const row = b.kind === 'sensor' ? 2 : rowCounters.get(col) ?? 0;
      if (b.kind !== 'sensor') rowCounters.set(col, row + 1);
      b.x = snap16(48 + col * 192 - (b.width === 36 ? 0 : 0));
      b.y = snap16(96 + row * 128 + (b.kind === 'summing_point' ? 14 : 0));
    });
  } else {
    // Preserve Simulink proportional spatial structure while scaling up dense pixel spacings so 132x64 cards never collide
    const spanX = Math.max(120, maxX - minX);
    const spanY = Math.max(80, maxY - minY);
    const targetSpanX = Math.max(680, Math.min(1120, convertedBlocks.length * 165));
    const targetSpanY = Math.max(240, Math.min(540, Math.ceil(convertedBlocks.length / 2) * 105));
    const sx = targetSpanX / spanX;
    const sy = targetSpanY / spanY;
    scaleApplied = Number(Math.max(1.0, Math.min(2.6, Math.min(sx, sy) * 1.15)).toFixed(2));

    for (const b of convertedBlocks) {
      const nx = 48 + (b.x - minX) * Math.max(1.25, Math.min(2.4, sx)) - b.width / 2;
      const ny = 96 + (b.y - minY) * Math.max(1.15, Math.min(2.2, sy)) - b.height / 2;
      b.x = snap16(Math.max(32, nx));
      b.y = snap16(Math.max(56, ny));
    }

    // Iterative pairwise de-overlap pass
    for (let iter = 0; iter < 12; iter++) {
      let moved = false;
      for (let i = 0; i < convertedBlocks.length; i++) {
        for (let j = i + 1; j < convertedBlocks.length; j++) {
          const a = convertedBlocks[i];
          const b = convertedBlocks[j];
          const needX = (a.width + b.width) / 2 + 36;
          const needY = (a.height + b.height) / 2 + 32;
          const dx = b.x + b.width / 2 - (a.x + a.width / 2);
          const dy = b.y + b.height / 2 - (a.y + a.height / 2);
          if (Math.abs(dx) < needX && Math.abs(dy) < needY) {
            moved = true;
            overlapResolvedCount++;
            if (needX - Math.abs(dx) <= needY - Math.abs(dy)) {
              const pushX = Math.ceil((needX - Math.abs(dx)) / 16) * 16;
              b.x += dx >= 0 ? pushX : -pushX;
            } else {
              const pushY = Math.ceil((needY - Math.abs(dy)) / 16) * 16;
              b.y += dy >= 0 ? pushY : -pushY;
            }
          }
        }
      }
      if (!moved) break;
    }

    for (const b of convertedBlocks) {
      b.x = snap16(Math.max(32, b.x));
      b.y = snap16(Math.max(48, b.y));
    }
  }

  // Record final canvas positions in audit
  for (const item of blockMappings) {
    if (item.mappedBlockId) {
      const cb = blockById.get(item.mappedBlockId);
      if (cb) item.canvasPosition = { x: cb.x, y: cb.y };
    }
  }

  const variables = Array.from(varEntriesMap.values());
  const unresolvedCount = variables.filter((v) => v.source === 'unresolved').length;
  if (unresolvedCount > 0) {
    dataAudit.push({
      category: 'workspace_data',
      severity: 'warning',
      title: `${unresolvedCount} Unresolved MATLAB Variable${unresolvedCount > 1 ? 's' : ''}`,
      detail: `Bind values in the Variable Audit table (or upload the companion .m initialization script) before importing for exact gains & polynomials.`,
    });
  }

  return {
    ok: true,
    blocks: convertedBlocks,
    wires: convertedWires,
    projectFilename: `${pkg.modelName}.csd`,
    solver: mappedSolver,
    simTime,
    parsedPackage: pkg,
    audit: {
      sourceFormat: pkg.sourceFormat,
      filename: pkg.filename,
      modelName: pkg.modelName,
      simulinkVersion: pkg.simulinkVersion,
      config: {
        solverRaw: pkg.rawConfig.solverRaw,
        mappedSolver,
        stopTimeRaw: pkg.rawConfig.stopTimeRaw,
        simTime,
        sampleTimesDetected: Array.from(sampleTimesDetected).sort((a, b) => a - b),
      },
      blocksParsedTotal: rawBlocks.length + flattenedCount,
      subsystemsFlattened: flattenedCount,
      blockMappings,
      wireMappings,
      variables,
      dataAudit,
      layoutStats: {
        boundingBox: [
          Math.round(minX),
          Math.round(minY),
          Math.round(maxX),
          Math.round(maxY),
        ],
        scaleApplied,
        overlapResolvedCount,
        layoutMode,
      },
    },
  };
}

/**
 * Generates a real standard Simulink XML sample file (closed-loop DC-Motor / Mass-Spring with MATLAB variables & Subsystem)
 * so users can immediately inspect & test the Simulink importer + audit workflow end-to-end.
 */
export function buildSampleSimulinkXmlFile(): File {
  const xml = `<?xml version="1.0" encoding="utf-8"?>
<ModelInformation Version="0.9">
  <Model Name="Servo_DC_Control_Simulink">
    <P Name="Version">10.7</P>
    <P Name="PreLoadFcn">Kp = 5.2; Ki = 3.4; Kd = 0.45; N_filt = 80; J_m = 0.02; R_a = 1.0;</P>
    <ConfigurationSet>
      <P Name="Solver">ode45</P>
      <P Name="StopTime">5.0</P>
    </ConfigurationSet>
    <System>
      <Block BlockType="Step" Name="Setpoint R(s)" SID="1">
        <P Name="Position">[60, 145, 90, 175]</P>
        <P Name="Time">0</P>
        <P Name="Before">0</P>
        <P Name="After">1.0</P>
      </Block>
      <Block BlockType="Sum" Name="Error Sum" SID="2">
        <P Name="Position">[145, 150, 165, 170]</P>
        <P Name="Inputs">|+-</P>
      </Block>
      <Block BlockType="SubSystem" Name="PID Controller" SID="3">
        <P Name="Position">[225, 140, 275, 180]</P>
        <P Name="MaskType">PID 1dof</P>
        <P Name="Controller">PID</P>
        <P Name="Form">Parallel</P>
        <P Name="P">Kp</P>
        <P Name="I">Ki</P>
        <P Name="D">Kd</P>
        <P Name="N">N_filt</P>
      </Block>
      <Block BlockType="Saturate" Name="PWM Limiter" SID="4">
        <P Name="Position">[330, 145, 360, 175]</P>
        <P Name="UpperLimit">12</P>
        <P Name="LowerLimit">-12</P>
      </Block>
      <Block BlockType="TransferFcn" Name="DC Motor Plant" SID="5">
        <P Name="Position">[420, 138, 495, 182]</P>
        <P Name="Numerator">[0.5]</P>
        <P Name="Denominator">[0.005, J_m*R_a + 0.03, 0.37]</P>
      </Block>
      <Block BlockType="Scope" Name="Output Scope" SID="6">
        <P Name="Position">[560, 85, 590, 115]</P>
      </Block>
      <Block BlockType="Gain" Name="Encoder Sensor" SID="7">
        <P Name="Position">[325, 240, 365, 270]</P>
        <P Name="Gain">1.0</P>
      </Block>
      <Line>
        <P Name="Name">R(s)</P>
        <P Name="Src">1#out:1</P>
        <P Name="Dst">2#in:1</P>
      </Line>
      <Line>
        <P Name="Name">e(s)</P>
        <P Name="Src">2#out:1</P>
        <P Name="Dst">3#in:1</P>
      </Line>
      <Line>
        <P Name="Name">u_pid</P>
        <P Name="Src">3#out:1</P>
        <P Name="Dst">4#in:1</P>
      </Line>
      <Line>
        <P Name="Name">u_sat</P>
        <P Name="Src">4#out:1</P>
        <P Name="Dst">5#in:1</P>
      </Line>
      <Line>
        <P Name="Name">y(t)</P>
        <P Name="Src">5#out:1</P>
        <P Name="Points">[25, 0]</P>
        <Branch>
          <P Name="Dst">6#in:1</P>
        </Branch>
        <Branch>
          <P Name="Points">[0, 95]</P>
          <P Name="Dst">7#in:1</P>
        </Branch>
      </Line>
      <Line>
        <P Name="Name">y_fb</P>
        <P Name="Src">7#out:1</P>
        <P Name="Dst">2#in:2</P>
      </Line>
    </System>
  </Model>
</ModelInformation>`;
  return new File([xml], 'Servo_DC_Control_Simulink.xml', { type: 'application/xml' });
}
