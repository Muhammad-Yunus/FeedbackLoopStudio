import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownload16Regular,
  ArrowUpload16Regular,
  CheckmarkCircle16Regular,
  Dismiss16Regular,
  Document16Regular,
  Play16Filled,
  Warning16Regular,
} from '@fluentui/react-icons';
import {
  buildSampleSimulinkXmlFile,
  compileSimulinkImport,
  parseSimulinkPackage,
  type SimulinkImportResult,
  type SimulinkParsedPackage,
} from '../engine/simulinkImporter';

interface SimulinkImportModalProps {
  open: boolean;
  onClose: () => void;
  onConfirmImport: (result: SimulinkImportResult) => void;
  initialFile?: File | null;
}

type AuditTabId = 'blocks' | 'wires' | 'variables' | 'data';

function formatVarValue(val: number | number[] | number[][] | null): string {
  if (val === null) return '— (unresolved)';
  if (typeof val === 'number') {
    return Number.isInteger(val) ? String(val) : Number(val.toPrecision(6)).toString();
  }
  if (Array.isArray(val) && val.length > 0 && Array.isArray(val[0])) {
    const mat = val as number[][];
    return `[${mat.map((row) => row.map((n) => Number(n.toPrecision(5))).join(' ')).join('; ')}]`;
  }
  const vec = val as number[];
  return `[${vec.map((n) => Number(n.toPrecision(5))).join(', ')}]`;
}

function formatBlockStatusLabel(status: SimulinkImportResult['audit']['blockMappings'][number]['status']) {
  switch (status) {
    case 'exact':
      return { text: 'Exact', color: 'text-[#107C10]' };
    case 'approximated':
      return { text: 'Adapted', color: 'text-[#0078D4]' };
    case 'flattened':
      return { text: 'SubSystem Flattened', color: 'text-[#8764B8]' };
    case 'fallback':
      return { text: 'Fallback', color: 'text-[#9D5D00]' };
    case 'unsupported':
      return { text: 'Passthrough (Unsupported)', color: 'text-[#C4314B]' };
  }
}

export const SimulinkImportModal: React.FC<SimulinkImportModalProps> = ({
  open,
  onClose,
  onConfirmImport,
  initialFile = null,
}) => {
  const [modelFile, setModelFile] = useState<File | null>(null);
  const [companionFiles, setCompanionFiles] = useState<File[]>([]);
  const [parsedPackage, setParsedPackage] = useState<SimulinkParsedPackage | null>(null);
  const [parseError, setParseError] = useState<string | null>(null);
  const [isParsing, setIsParsing] = useState(false);

  const [varOverrides, setVarOverrides] = useState<Record<string, string>>({});
  const [layoutMode, setLayoutMode] = useState<'preserve' | 'auto_lr'>('preserve');
  const [activeTab, setActiveTab] = useState<AuditTabId>('blocks');
  const [isDragging, setIsDragging] = useState(false);

  const modelInputRef = useRef<HTMLInputElement>(null);
  const scriptInputRef = useRef<HTMLInputElement>(null);

  const runParse = useCallback(async (file: File, scripts: File[]) => {
    setIsParsing(true);
    setParseError(null);
    try {
      const pkg = await parseSimulinkPackage(file, scripts);
      setParsedPackage(pkg);
      if (!pkg.ok) {
        setParseError(pkg.error || 'Failed to parse Simulink file.');
      }
    } catch (err) {
      setParseError(err instanceof Error ? err.message : 'Unexpected Simulink parse failure.');
      setParsedPackage(null);
    } finally {
      setIsParsing(false);
    }
  }, []);

  useEffect(() => {
    if (open && initialFile) {
      setModelFile(initialFile);
      setCompanionFiles([]);
      setVarOverrides({});
      void runParse(initialFile, []);
    }
  }, [open, initialFile, runParse]);

  const handleSelectModelFile = useCallback(
    async (file: File) => {
      setModelFile(file);
      setVarOverrides({});
      setActiveTab('blocks');
      await runParse(file, companionFiles);
    },
    [companionFiles, runParse]
  );

  const handleAddCompanionFiles = useCallback(
    async (files: FileList | null) => {
      if (!files || files.length === 0) return;
      const nextScripts = [...companionFiles];
      for (const f of Array.from(files)) {
        if (!nextScripts.some((s) => s.name === f.name && s.size === f.size)) {
          nextScripts.push(f);
        }
      }
      setCompanionFiles(nextScripts);
      if (modelFile) {
        await runParse(modelFile, nextScripts);
      }
    },
    [companionFiles, modelFile, runParse]
  );

  const handleLoadSample = useCallback(async () => {
    const sampleFile = buildSampleSimulinkXmlFile();
    setModelFile(sampleFile);
    setCompanionFiles([]);
    setVarOverrides({});
    setActiveTab('blocks');
    await runParse(sampleFile, []);
  }, [runParse]);

  const compileResult = useMemo<SimulinkImportResult | null>(() => {
    if (!parsedPackage || !parsedPackage.ok) return null;
    return compileSimulinkImport(parsedPackage, { varOverrides, layoutMode });
  }, [parsedPackage, varOverrides, layoutMode]);

  const handleDownloadAuditReport = useCallback(() => {
    if (!compileResult) return;
    const blob = new Blob([JSON.stringify(compileResult.audit, null, 2)], {
      type: 'application/json;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${compileResult.audit.modelName}_simulink_audit.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }, [compileResult]);

  if (!open) return null;

  const audit = compileResult?.audit;
  const unresolvedVars = audit?.variables.filter((v) => v.source === 'unresolved') ?? [];
  const warningNotes = audit?.dataAudit.filter((d) => d.severity === 'warning') ?? [];
  const unsupportedCount =
    audit?.blockMappings.filter((b) => b.status === 'unsupported').length ?? 0;

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 bg-black/35 flex items-center justify-center z-50 p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[1040px] max-h-[90vh] bg-white border border-[#E0E0E0] rounded-[8px] fluent-elevation-16 flex flex-col overflow-hidden"
      >
        {/* Modal Header */}
        <div className="h-[46px] px-4 bg-[#F3F3F3] border-b border-[#E0E0E0] flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="text-[14px] font-semibold text-[#242424] whitespace-nowrap">
              Import MATLAB Simulink Project &amp; Audit
            </span>
            <span className="text-[11px] text-[#616161] font-mono-code truncate hidden sm:inline">
              .slx (R2012b–R2025b+) · .mdl · blockdiagram.xml + .m / .json workspace
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Simulink Importer"
            className="w-7 h-7 rounded-[4px] flex items-center justify-center text-[#616161] hover:bg-[#E5E5E5] cursor-pointer"
          >
            <Dismiss16Regular className="w-4 h-4" />
          </button>
        </div>

        {/* Hidden File Inputs */}
        <input
          ref={modelInputRef}
          type="file"
          accept=".slx,.mdl,.xml"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void handleSelectModelFile(f);
            e.target.value = '';
          }}
        />
        <input
          ref={scriptInputRef}
          type="file"
          multiple
          accept=".m,.json"
          className="hidden"
          onChange={(e) => {
            void handleAddCompanionFiles(e.target.files);
            e.target.value = '';
          }}
        />

        {/* Upload & Control Bar */}
        <div className="px-4 py-3 bg-[#FAFAFA] border-b border-[#E5E5E5] flex flex-wrap items-center justify-between gap-2.5 shrink-0">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => modelInputRef.current?.click()}
              className="h-[30px] px-3 rounded-[4px] bg-[#0078D4] hover:bg-[#106EBE] text-white text-[12px] font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <ArrowUpload16Regular className="w-3.5 h-3.5" />
              <span>{modelFile ? 'Change Model (.slx / .mdl / .xml)' : 'Upload Simulink File'}</span>
            </button>

            <button
              type="button"
              onClick={() => scriptInputRef.current?.click()}
              className="h-[30px] px-2.5 rounded-[4px] bg-white border border-[#D1D1D1] hover:bg-[#F5F5F5] text-[#242424] text-[12px] font-medium flex items-center gap-1.5 cursor-pointer"
            >
              <Document16Regular className="w-3.5 h-3.5 text-[#0078D4]" />
              <span>
                Attach .m / .json Vars
                {companionFiles.length > 0 ? ` (${companionFiles.length})` : ''}
              </span>
            </button>

            <button
              type="button"
              onClick={() => void handleLoadSample()}
              className="h-[30px] px-2.5 rounded-[4px] bg-white border border-[#D1D1D1] hover:bg-[#F5F5F5] text-[#242424] text-[12px] font-medium cursor-pointer"
            >
              Load Reference Simulink Sample
            </button>
          </div>

          <div className="flex items-center gap-2 text-[12px]">
            <label className="text-[#616161] font-medium">Canvas Layout:</label>
            <select
              value={layoutMode}
              onChange={(e) => setLayoutMode(e.target.value as 'preserve' | 'auto_lr')}
              className="h-[30px] px-2 bg-white border border-[#D1D1D1] rounded-[4px] text-[12px] text-[#242424]"
            >
              <option value="preserve">Preserve Simulink Geometry (De-overlapped)</option>
              <option value="auto_lr">Auto Left-to-Right Loop Topology</option>
            </select>
          </div>
        </div>

        {/* Main Content Body */}
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
          {!modelFile && !isParsing && (
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragging(false);
                const dropped = Array.from(e.dataTransfer.files);
                const main = dropped.find((f) => /\.(slx|mdl|xml)$/i.test(f.name));
                const scripts = dropped.filter((f) => /\.(m|json)$/i.test(f.name));
                if (scripts.length > 0) setCompanionFiles(scripts);
                if (main) {
                  setModelFile(main);
                  void runParse(main, scripts);
                }
              }}
              className={`m-4 flex-1 min-h-[300px] border-2 border-dashed rounded-[6px] flex flex-col items-center justify-center p-6 text-center transition-colors ${
                isDragging ? 'border-[#0078D4] bg-[#EBF3FC]/50' : 'border-[#D1D1D1] bg-[#FAFAFA]'
              }`}
            >
              <ArrowUpload16Regular className="w-8 h-8 text-[#0078D4] mb-2" />
              <p className="text-[13.5px] font-semibold text-[#242424]">
                Drop MATLAB Simulink Model (.slx, .mdl, .xml) Here
              </p>
              <p className="text-[12px] text-[#616161] mt-1 max-w-[540px]">
                Supports compressed R2012b–R2025b+ <code className="font-mono-code">.slx</code> archives
                (system_root.xml, subsystem XMLs, ModelWorkspace, ConfigSet), legacy text{' '}
                <code className="font-mono-code">.mdl</code> files, and companion{' '}
                <code className="font-mono-code">.m</code> parameter scripts.
              </p>
              <div className="mt-4 flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => modelInputRef.current?.click()}
                  className="h-[30px] px-3.5 rounded-[4px] bg-[#0078D4] hover:bg-[#106EBE] text-white text-[12px] font-semibold cursor-pointer"
                >
                  Browse Simulink File
                </button>
                <button
                  type="button"
                  onClick={() => void handleLoadSample()}
                  className="h-[30px] px-3.5 rounded-[4px] bg-white border border-[#D1D1D1] hover:bg-[#F5F5F5] text-[#242424] text-[12px] font-medium cursor-pointer"
                >
                  Inspect Reference Sample
                </button>
              </div>
            </div>
          )}

          {isParsing && (
            <div className="p-8 text-center text-[12.5px] text-[#616161]">
              Unpacking &amp; auditing Simulink topology, parameters, and signal ports...
            </div>
          )}

          {parseError && !isParsing && (
            <div className="m-4 p-4 bg-[#FDF3F4] border border-[#F1BBBC] rounded-[6px] text-[12.5px] text-[#A4262C] flex items-start gap-2.5">
              <Warning16Regular className="w-4 h-4 mt-0.5 shrink-0" />
              <div>
                <div className="font-semibold">Failed to parse Simulink file</div>
                <div className="mt-0.5">{parseError}</div>
              </div>
            </div>
          )}

          {compileResult && audit && !isParsing && (
            <>
              {/* Audit Summary Strip (Zero Pill-Badges, Tabular Numerals) */}
              <div className="px-4 py-2.5 bg-white border-b border-[#E5E5E5] grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3 text-[11.5px] shrink-0">
                <div>
                  <div className="text-[#616161]">Model / Format</div>
                  <div className="font-semibold text-[#242424] truncate font-mono-code">
                    {audit.modelName} ({audit.sourceFormat.toUpperCase()})
                  </div>
                </div>
                <div>
                  <div className="text-[#616161]">Solver &amp; StopTime</div>
                  <div className="font-semibold text-[#242424] font-mono-code tabular-nums">
                    {audit.config.solverRaw} → {audit.config.mappedSolver} · {audit.config.simTime}s
                  </div>
                </div>
                <div>
                  <div className="text-[#616161]">Blocks Mapped</div>
                  <div className="font-semibold text-[#242424] font-mono-code tabular-nums">
                    {compileResult.blocks.length} active ({audit.subsystemsFlattened} sub flat)
                  </div>
                </div>
                <div>
                  <div className="text-[#616161]">Signal Wires</div>
                  <div className="font-semibold text-[#242424] font-mono-code tabular-nums">
                    {compileResult.wires.length} routed (
                    {audit.wireMappings.filter((w) => w.status === 'dropped').length} dropped)
                  </div>
                </div>
                <div>
                  <div className="text-[#616161]">Variables Audit</div>
                  <div
                    className={`font-semibold font-mono-code tabular-nums ${
                      unresolvedVars.length > 0 ? 'text-[#C4314B]' : 'text-[#107C10]'
                    }`}
                  >
                    {audit.variables.length - unresolvedVars.length}/{audit.variables.length} resolved
                  </div>
                </div>
                <div>
                  <div className="text-[#616161]">Layout De-Overlap</div>
                  <div className="font-semibold text-[#242424] font-mono-code tabular-nums">
                    {audit.layoutStats.layoutMode === 'auto_lr'
                      ? 'Auto L->R'
                      : `Scale ${audit.layoutStats.scaleApplied}x (${audit.layoutStats.overlapResolvedCount} fixed)`}
                  </div>
                </div>
              </div>

              {/* Companion scripts & Warning Banner if action needed */}
              {(companionFiles.length > 0 || unresolvedVars.length > 0 || unsupportedCount > 0 || warningNotes.length > 0) && (
                <div className="px-4 py-2 bg-[#FFFBF2] border-b border-[#E5E5E5] flex flex-wrap items-center justify-between gap-2 text-[11.5px] shrink-0">
                  <div className="flex items-center gap-2 text-[#7A4F01]">
                    <Warning16Regular className="w-4 h-4 text-[#D83B01] shrink-0" />
                    <span>
                      {unresolvedVars.length > 0 &&
                        `${unresolvedVars.length} unresolved MATLAB symbol(s) (${unresolvedVars
                          .map((u) => u.name)
                          .join(', ')}). Bind them in Variables & Values or attach a .m script. `}
                      {unsupportedCount > 0 &&
                        `${unsupportedCount} unsupported block(s) mapped as K=1 passthrough. `}
                      {unresolvedVars.length === 0 &&
                        unsupportedCount === 0 &&
                        warningNotes.length > 0 &&
                        warningNotes[0].title}
                    </span>
                  </div>
                  {companionFiles.length > 0 && (
                    <div className="text-[#616161] font-mono-code truncate">
                      Scripts: {companionFiles.map((f) => f.name).join(', ')}
                    </div>
                  )}
                </div>
              )}

              {/* Audit Inspection Tabs */}
              <div className="px-4 bg-[#F3F3F3] border-b border-[#E0E0E0] flex items-center gap-1 shrink-0">
                {(
                  [
                    { id: 'blocks', label: `Block Mapping (${audit.blockMappings.length})` },
                    { id: 'wires', label: `Interconnections (${audit.wireMappings.length})` },
                    {
                      id: 'variables',
                      label: `Variables & Values (${audit.variables.length}${
                        unresolvedVars.length > 0 ? ` · ${unresolvedVars.length} unresolved` : ''
                      })`,
                    },
                    { id: 'data', label: `Data & Solver Audit (${audit.dataAudit.length})` },
                  ] as const
                ).map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setActiveTab(t.id)}
                    className={`px-3 py-2 text-[12px] font-semibold border-b-2 transition-colors cursor-pointer ${
                      activeTab === t.id
                        ? 'border-[#0078D4] text-[#0078D4] bg-white'
                        : 'border-transparent text-[#616161] hover:text-[#242424]'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>

              {/* Scrollable Audit Table Region */}
              <div className="flex-1 min-h-0 overflow-auto p-4 bg-white">
                {activeTab === 'blocks' && (
                  <table className="w-full text-left border-collapse text-[11.5px]">
                    <thead>
                      <tr className="border-b border-[#E0E0E0] text-[#616161] bg-[#FAFAFA]">
                        <th className="py-1.5 px-2 font-semibold">SID</th>
                        <th className="py-1.5 px-2 font-semibold">Simulink Block / Mask</th>
                        <th className="py-1.5 px-2 font-semibold">Studio BlockKind</th>
                        <th className="py-1.5 px-2 font-semibold">Mapping</th>
                        <th className="py-1.5 px-2 font-semibold">Coords (Raw → Canvas)</th>
                        <th className="py-1.5 px-2 font-semibold">Audit Notes &amp; Converted Parameters</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#F0F0F0]">
                      {audit.blockMappings.map((item, i) => {
                        const st = formatBlockStatusLabel(item.status);
                        return (
                          <tr key={`${item.simSid}-${i}`} className="hover:bg-[#FAFAFA]">
                            <td className="py-1.5 px-2 font-mono-code text-[#616161] tabular-nums">
                              {item.simSid}
                            </td>
                            <td className="py-1.5 px-2">
                              <div className="font-semibold text-[#242424]">{item.simName}</div>
                              <div className="text-[10.5px] text-[#616161] font-mono-code">
                                {item.simBlockType}
                                {item.simMaskType ? ` [${item.simMaskType}]` : ''}
                              </div>
                            </td>
                            <td className="py-1.5 px-2 font-mono-code text-[#242424]">
                              {item.mappedKind ?? '— (expanded)'}
                            </td>
                            <td className={`py-1.5 px-2 font-semibold ${st.color}`}>{st.text}</td>
                            <td className="py-1.5 px-2 font-mono-code tabular-nums text-[#616161] text-[10.5px]">
                              {item.rawPosition
                                ? `[${item.rawPosition[0]},${item.rawPosition[1]}]`
                                : '—'}{' '}
                              →{' '}
                              {item.canvasPosition
                                ? `(${item.canvasPosition.x},${item.canvasPosition.y})`
                                : 'inline'}
                            </td>
                            <td className="py-1.5 px-2 text-[#424242]">{item.note}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}

                {activeTab === 'wires' && (
                  <table className="w-full text-left border-collapse text-[11.5px]">
                    <thead>
                      <tr className="border-b border-[#E0E0E0] text-[#616161] bg-[#FAFAFA]">
                        <th className="py-1.5 px-2 font-semibold">#</th>
                        <th className="py-1.5 px-2 font-semibold">Source Block</th>
                        <th className="py-1.5 px-2 font-semibold">Destination Block</th>
                        <th className="py-1.5 px-2 font-semibold">Target Port</th>
                        <th className="py-1.5 px-2 font-semibold">Routing Status</th>
                        <th className="py-1.5 px-2 font-semibold">Details</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#F0F0F0]">
                      {audit.wireMappings.map((w, i) => (
                        <tr key={i} className="hover:bg-[#FAFAFA]">
                          <td className="py-1.5 px-2 font-mono-code tabular-nums text-[#616161]">
                            {i + 1}
                          </td>
                          <td className="py-1.5 px-2 font-medium text-[#242424]">{w.fromLabel}</td>
                          <td className="py-1.5 px-2 font-medium text-[#242424]">{w.toLabel}</td>
                          <td className="py-1.5 px-2 font-mono-code text-[#0078D4]">{w.toPort}</td>
                          <td
                            className={`py-1.5 px-2 font-semibold ${
                              w.status === 'dropped'
                                ? 'text-[#C4314B]'
                                : w.status === 'branched'
                                  ? 'text-[#0078D4]'
                                  : 'text-[#107C10]'
                            }`}
                          >
                            {w.status === 'connected'
                              ? 'Connected'
                              : w.status === 'branched'
                                ? 'Branched'
                                : 'Dropped'}
                          </td>
                          <td className="py-1.5 px-2 text-[#616161]">{w.note || 'Routed wire'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}

                {activeTab === 'variables' && (
                  <div className="space-y-2.5">
                    <p className="text-[11.5px] text-[#616161]">
                      Inspect parsed MATLAB workspace variables (scalars, vectors{' '}
                      <code className="font-mono-code">[a b c]</code>, matrices{' '}
                      <code className="font-mono-code">[0 1; -4 -2]</code>, arithmetic expressions).
                      You can enter override expressions for any unresolved or existing symbol below;
                      block parameters re-compile immediately.
                    </p>
                    {audit.variables.length === 0 ? (
                      <div className="py-6 text-center text-[12px] text-[#616161] border border-[#E5E5E5] rounded-[4px]">
                        All Simulink block parameters use numeric literals (no symbolic workspace variables referenced).
                      </div>
                    ) : (
                      <table className="w-full text-left border-collapse text-[11.5px]">
                        <thead>
                          <tr className="border-b border-[#E0E0E0] text-[#616161] bg-[#FAFAFA]">
                            <th className="py-1.5 px-2 font-semibold">Variable</th>
                            <th className="py-1.5 px-2 font-semibold">Source</th>
                            <th className="py-1.5 px-2 font-semibold">Raw MATLAB Expr</th>
                            <th className="py-1.5 px-2 font-semibold">Evaluated Value</th>
                            <th className="py-1.5 px-2 font-semibold">Override Expression</th>
                            <th className="py-1.5 px-2 font-semibold">Referenced By</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#F0F0F0]">
                          {audit.variables.map((v) => (
                            <tr key={v.name} className="hover:bg-[#FAFAFA]">
                              <td className="py-1.5 px-2 font-mono-code font-semibold text-[#242424]">
                                {v.name}
                              </td>
                              <td
                                className={`py-1.5 px-2 font-medium ${
                                  v.source === 'unresolved' ? 'text-[#C4314B]' : 'text-[#424242]'
                                }`}
                              >
                                {v.source}
                              </td>
                              <td className="py-1.5 px-2 font-mono-code text-[#616161]">
                                {v.rawExpr || '—'}
                              </td>
                              <td
                                className={`py-1.5 px-2 font-mono-code tabular-nums ${
                                  v.value === null ? 'text-[#C4314B]' : 'text-[#107C10]'
                                }`}
                              >
                                {formatVarValue(v.value)}
                              </td>
                              <td className="py-1.5 px-2">
                                <input
                                  type="text"
                                  placeholder={v.source === 'unresolved' ? 'e.g. 2.5 or [1 4]' : 'Optional override'}
                                  value={varOverrides[v.name] ?? ''}
                                  onChange={(e) =>
                                    setVarOverrides((prev) => ({
                                      ...prev,
                                      [v.name]: e.target.value,
                                    }))
                                  }
                                  className="w-36 h-[24px] px-2 bg-white border border-[#D1D1D1] rounded-[3px] font-mono-code text-[11px] focus:outline-none focus:border-[#0078D4]"
                                />
                              </td>
                              <td className="py-1.5 px-2 text-[#616161]">
                                {v.usedByBlocks.join(', ') || 'Workspace'}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                  </div>
                )}

                {activeTab === 'data' && (
                  <div className="space-y-2.5 text-[12px]">
                    <div className="p-3 border border-[#E0E0E0] rounded-[4px] bg-[#FAFAFA] grid grid-cols-1 sm:grid-cols-3 gap-3 font-mono-code text-[11.5px]">
                      <div>
                        <span className="text-[#616161] block">Simulink ConfigSet Solver</span>
                        <span className="font-semibold text-[#242424]">
                          {audit.config.solverRaw} → {audit.config.mappedSolver}
                        </span>
                      </div>
                      <div>
                        <span className="text-[#616161] block">Detected Sample Times (Ts)</span>
                        <span className="font-semibold text-[#242424]">
                          {audit.config.sampleTimesDetected.length > 0
                            ? audit.config.sampleTimesDetected.map((t) => `${t}s`).join(', ')
                            : 'Continuous (-1 / 0)'}
                        </span>
                      </div>
                      <div>
                        <span className="text-[#616161] block">Simulink Canvas Bounding Box</span>
                        <span className="font-semibold text-[#242424] tabular-nums">
                          [{audit.layoutStats.boundingBox.join(', ')}]
                        </span>
                      </div>
                    </div>

                    {audit.dataAudit.length === 0 ? (
                      <div className="p-4 border border-[#E0E0E0] rounded-[4px] flex items-center gap-2 text-[#107C10]">
                        <CheckmarkCircle16Regular className="w-4 h-4 shrink-0" />
                        <span>
                          Clean import audit: no solver clamping, binary .mat dependencies, unit mismatches, or unsupported bus blocks detected.
                        </span>
                      </div>
                    ) : (
                      <div className="divide-y divide-[#E5E5E5] border border-[#E0E0E0] rounded-[4px]">
                        {audit.dataAudit.map((note, idx) => (
                          <div key={idx} className="p-3 flex items-start gap-2.5">
                            {note.severity === 'warning' ? (
                              <Warning16Regular className="w-4 h-4 text-[#D83B01] mt-0.5 shrink-0" />
                            ) : (
                              <CheckmarkCircle16Regular className="w-4 h-4 text-[#0078D4] mt-0.5 shrink-0" />
                            )}
                            <div>
                              <div className="font-semibold text-[#242424]">
                                [{note.category}] {note.title}
                              </div>
                              <div className="text-[11.5px] text-[#424242] mt-0.5">{note.detail}</div>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </>
          )}
        </div>

        {/* Footer Actions */}
        <div className="h-[52px] px-4 bg-[#F3F3F3] border-t border-[#E0E0E0] flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2">
            {compileResult && (
              <button
                type="button"
                onClick={handleDownloadAuditReport}
                className="h-[30px] px-3 rounded-[4px] bg-white border border-[#D1D1D1] hover:bg-[#F5F5F5] text-[#242424] text-[12px] font-medium flex items-center gap-1.5 cursor-pointer"
              >
                <ArrowDownload16Regular className="w-3.5 h-3.5 text-[#0078D4]" />
                <span>Download Audit JSON</span>
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="h-[30px] px-3.5 rounded-[4px] bg-white border border-[#D1D1D1] hover:bg-[#F5F5F5] text-[#242424] text-[12px] font-medium cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={!compileResult || compileResult.blocks.length === 0}
              onClick={() => {
                if (!compileResult) return;
                onConfirmImport(compileResult);
              }}
              className="h-[30px] px-4 rounded-[4px] bg-[#0078D4] hover:bg-[#106EBE] disabled:opacity-45 disabled:cursor-not-allowed text-white text-[12px] font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <Play16Filled className="w-3.5 h-3.5" />
              <span>Import to Canvas &amp; Simulate</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
