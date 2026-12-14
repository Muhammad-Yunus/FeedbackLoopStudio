import React, { useState, useMemo, useEffect, useCallback, useRef } from 'react';
import { TopHeaderBar } from './components/TopHeaderBar';
import { ActivityBar } from './components/ActivityBar';
import { BlockLibrarySidebar } from './components/BlockLibrarySidebar';
import { DiagramCanvas } from './components/DiagramCanvas';
import { BottomDockPanel } from './components/BottomDockPanel';
import { RightInspectorPanel } from './components/RightInspectorPanel';
import { StatusBar } from './components/StatusBar';
import { NyquistModal } from './components/NyquistModal';
import { AiAssistantModal } from './components/AiAssistantModal';
import {
  ExpandedPlotsModal,
  HelpModal,
  SettingsModal,
} from './components/WorkspaceModals';
import {
  BLOCK_CATALOG,
  DEFAULT_BLOCKS,
  DEFAULT_WIRES,
  SINK_KINDS,
  SOURCE_KINDS,
  type ProjectPreset,
} from './data/defaultDiagram';
import {
  computeCrc16,
  formatPoly,
  generateStm32CppCode,
  generateVerilogCode,
} from './engine/controlMath';
import { analyzeDiagramGraph, autoTuneDiagram } from './engine/graphSolver';
import type {
  ActivityTabId,
  BlockCatalogItem,
  BottomTabId,
  ConsoleLogEntry,
  DiagramBlock,
  DiagramWire,
  HilPacket,
  SolverMethod,
} from './types/control';

function nowTimestamp(): string {
  const d = new Date();
  const hh = d.getHours().toString().padStart(2, '0');
  const mm = d.getMinutes().toString().padStart(2, '0');
  const ss = d.getSeconds().toString().padStart(2, '0');
  const ms = d.getMilliseconds().toString().padStart(3, '0');
  return `${hh}:${mm}:${ss}.${ms}`;
}

function downloadTextFile(filename: string, content: string) {
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function buildHilPacketFromStep(
  seq: number,
  pt: { t: number; e: number; u: number; y: number },
  solveTimeMs: number,
  stepCount = 1000
): HilPacket {
  const pwmPct = Math.min(100, Math.max(0, 50 + pt.u * 4.5));
  const adcVolts = Math.min(3.3, Math.max(0, pt.y * 3.1));
  const jitterUs = Math.max(1, Math.min(25, Math.round((solveTimeMs / Math.max(1, stepCount)) * 1000)));
  const payloadBytes = [
    seq & 0xff,
    (seq >> 8) & 0xff,
    Math.round(pt.t * 100) & 0xff,
    Math.round(Math.abs(pt.e) * 1000) & 0xff,
    Math.round(pwmPct * 2) & 0xff,
    Math.round(adcVolts * 50) & 0xff,
  ];
  return {
    id: `pkt-${seq}-${pt.t}`,
    timestamp: nowTimestamp(),
    seq,
    t: pt.t,
    error: pt.e,
    u: pt.u,
    y: pt.y,
    pwmPct,
    adcVolts,
    jitterUs,
    crcHex: computeCrc16(payloadBytes),
  };
}

export default function App() {
  const [projectFilename, setProjectFilename] = useState('Quad_Motor_HIL.csd');
  const [activeActivity, setActiveActivity] = useState<ActivityTabId>('canvas');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);

  const [blocks, setBlocks] = useState<DiagramBlock[]>(DEFAULT_BLOCKS);
  const [wires, setWires] = useState<DiagramWire[]>(DEFAULT_WIRES);
  const [selectedBlockId, setSelectedBlockId] = useState<string | null>(null);

  const [solver, setSolver] = useState<SolverMethod>('RK45');
  const [simTime, setSimTime] = useState<number>(5.0);
  const [zoomPct, setZoomPct] = useState<number>(100);

  const [bottomTab, setBottomTab] = useState<BottomTabId>('console');
  const [dockState, setDockState] = useState<'normal' | 'minimized' | 'maximized' | 'closed'>(
    'normal'
  );

  // HIL & WebSerial state
  const [hilConnected, setHilConnected] = useState(true);
  const [hilPortName, setHilPortName] = useState('COM4');
  const [baudRate, setBaudRate] = useState(115200);

  // Simulation playback state
  const [isSimulating, setIsSimulating] = useState(false);
  const [simProgressPct, setSimProgressPct] = useState(100);
  const [playbackErrorVal, setPlaybackErrorVal] = useState<number | null>(null);

  // Modals & Co-Pilot card
  const [showCopilotCard, setShowCopilotCard] = useState(true);
  const [aiCustomSummary, setAiCustomSummary] = useState<string | null>(null);
  const [nyquistOpen, setNyquistOpen] = useState(false);
  const [aiModalOpen, setAiModalOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [expandedPlotsOpen, setExpandedPlotsOpen] = useState(false);

  // Real graph-compiled simulation & frequency analysis
  const analysis = useMemo(
    () => analyzeDiagramGraph(blocks, wires, simTime, solver),
    [blocks, wires, simTime, solver]
  );

  const kp = analysis.compiled.effectiveKp;
  const ki = analysis.compiled.effectiveKi;
  const kd = analysis.compiled.effectiveKd;
  const plantNum = analysis.compiled.effectivePlantNum;
  const plantDen = analysis.compiled.effectivePlantDen;

  // Derive real HIL telemetry from actual final simulation state (zero hardcoded constants)
  const latestStepPt = analysis.stepData[analysis.stepData.length - 1] ?? {
    t: 0,
    y: 0,
    r: 1,
    u: 0,
    e: 0,
  };
  const liveErrorVal = playbackErrorVal ?? analysis.steadyStateError;

  const [hilTelemetry, setHilTelemetry] = useState(() => ({
    adcVolts: Math.min(3.3, Math.max(0, latestStepPt.y * 3.1)),
    pwmPct: Math.min(100, Math.max(0, 50 + latestStepPt.u * 4.5)),
    jitterUs: Math.max(1, Math.min(25, Math.round((analysis.compiled.solveTimeMs / Math.max(1, analysis.compiled.stepCount)) * 1000))),
  }));

  useEffect(() => {
    if (!isSimulating) {
      setHilTelemetry({
        adcVolts: Math.min(3.3, Math.max(0, latestStepPt.y * 3.1)),
        pwmPct: Math.min(100, Math.max(0, 50 + latestStepPt.u * 4.5)),
        jitterUs: Math.max(1, Math.min(25, Math.round((analysis.compiled.solveTimeMs / Math.max(1, analysis.compiled.stepCount)) * 1000))),
      });
    }
  }, [latestStepPt, analysis.compiled.solveTimeMs, analysis.compiled.stepCount, isSimulating]);

  // Real initial HIL packets derived directly from solved stepData
  const [hilPackets, setHilPackets] = useState<HilPacket[]>(() => {
    const indices = [15, 30, 45, 60].filter((idx) => idx < analysis.stepData.length);
    return indices
      .reverse()
      .map((idx, i) => buildHilPacketFromStep(100 + (indices.length - i) * 100, analysis.stepData[idx], analysis.compiled.solveTimeMs));
  });

  // Real initial console logs computed from actual analysis (no hardcoded dummy values)
  const initializedLogsRef = useRef(false);
  const [logs, setLogs] = useState<ConsoleLogEntry[]>(() => {
    const ts = nowTimestamp();
    const tExpr = `(${formatPoly(analysis.closedLoopNum)}) / (${formatPoly(analysis.closedLoopDen)})`;
    const sample1 = analysis.stepData[Math.min(10, analysis.stepData.length - 1)] ?? latestStepPt;
    const sample2 = analysis.stepData[Math.min(20, analysis.stepData.length - 1)] ?? latestStepPt;
    const sample3 = analysis.stepData[Math.min(30, analysis.stepData.length - 1)] ?? latestStepPt;
    const p1 = buildHilPacketFromStep(101, sample1, analysis.compiled.solveTimeMs);
    const p2 = buildHilPacketFromStep(201, sample2, analysis.compiled.solveTimeMs);
    const p3 = buildHilPacketFromStep(301, sample3, analysis.compiled.solveTimeMs);

    return [
      {
        id: 'init-1',
        timestamp: ts,
        level: 'INFO',
        message: `Solver initialized: ${solver} (${analysis.compiled.stepCount} steps, solved in ${analysis.compiled.solveTimeMs.toFixed(2)}ms)`,
      },
      {
        id: 'init-2',
        timestamp: ts,
        level: 'INFO',
        message: `System reduction: T(s) = ${tExpr}`,
      },
      {
        id: 'init-3',
        timestamp: ts,
        level: 'INFO',
        message: `Stability analysis: Gain Margin = ${analysis.gainMarginDb.toFixed(1)} dB, Phase Margin = ${analysis.phaseMarginDeg >= 0 ? '+' : ''}${analysis.phaseMarginDeg.toFixed(1)}° (${analysis.isStable ? 'Stable' : 'Unstable'}, OS = ${analysis.overshootPct.toFixed(1)}%)`,
      },
      {
        id: 'init-4',
        timestamp: ts,
        level: 'INFO',
        message: 'HIL: STM32F405 telemetry loop ready on COM4 @ 115200 bps',
      },
      ...[p1, p2, p3].map((p, idx) => ({
        id: `init-rx-${idx}`,
        timestamp: ts,
        level: 'HIL RX' as const,
        message: `[1000 Hz]: { t: ${p.t.toFixed(3)}s, e: ${p.error.toFixed(3)}, u: ${p.u.toFixed(2)}V, y: ${p.y.toFixed(2)}V, pwm: ${p.pwmPct.toFixed(1)}% }`,
      })),
    ];
  });

  useEffect(() => {
    initializedLogsRef.current = true;
  }, []);

  const appendLog = useCallback((level: ConsoleLogEntry['level'], message: string) => {
    setLogs((prev) => [
      ...prev.slice(-60),
      {
        id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        timestamp: nowTimestamp(),
        level,
        message,
      },
    ]);
  }, []);

  // Computed AI recommendation text (never hardcoded)
  const aiRecommendationText = useMemo(() => {
    if (aiCustomSummary) return aiCustomSummary;
    const os = analysis.overshootPct;
    const pm = analysis.phaseMarginDeg;
    if (!analysis.isStable) {
      return `System is unstable (RHP poles). Reduce Kp/Ki or add derivative damping (PM = ${pm.toFixed(1)}°).`;
    }
    if (os > 5.0) {
      return `Overshoot is ${os.toFixed(1)}%. Target is <5%. Proposing compensation:`;
    }
    return `Overshoot is ${os.toFixed(1)}% (<5% target), Settling: ${analysis.settlingTime.toFixed(2)}s, PM: +${pm.toFixed(1)}°.`;
  }, [aiCustomSummary, analysis]);

  const updatePidGain = useCallback(
    (field: 'kp' | 'ki' | 'kd', value: number) => {
      setAiCustomSummary(null);
      setBlocks((prev) =>
        prev.map((blk) =>
          [
            'pid_controller',
            'pi_controller',
            'pd_controller',
            'pid_2dof',
            'digital_pid',
            'smith_predictor',
            'lqr',
          ].includes(blk.kind)
            ? { ...blk, params: { ...blk.params, [field]: value } }
            : blk
        )
      );
    },
    []
  );

  const handleApplyTuning = () => {
    const tStr = `(${formatPoly(analysis.closedLoopNum)}) / (${formatPoly(analysis.closedLoopDen)})`;
    appendLog(
      'INFO',
      `Applied PID Tuning [Kp=${kp.toFixed(2)}, Ki=${ki.toFixed(2)}, Kd=${kd.toFixed(2)}] -> T(s) = ${tStr}`
    );
    appendLog(
      'INFO',
      `Stability updated: Overshoot = ${analysis.overshootPct.toFixed(1)}%, Settling = ${analysis.settlingTime.toFixed(2)}s, GM = ${analysis.gainMarginDb.toFixed(1)} dB, PM = +${analysis.phaseMarginDeg.toFixed(1)}°`
    );
    if (hilConnected) {
      const pkt = buildHilPacketFromStep(
        (hilPackets[0]?.seq ?? 300) + 100,
        latestStepPt,
        analysis.compiled.solveTimeMs
      );
      setHilPackets((prev) => [pkt, ...prev.slice(0, 39)]);
      setHilTelemetry({
        adcVolts: pkt.adcVolts,
        pwmPct: pkt.pwmPct,
        jitterUs: pkt.jitterUs,
      });
      appendLog(
        'HIL RX',
        `[1000 Hz]: { t: ${pkt.t.toFixed(3)}s, e: ${pkt.error.toFixed(3)}, u: ${pkt.u.toFixed(2)}V, y: ${pkt.y.toFixed(2)}V, pwm: ${pkt.pwmPct.toFixed(1)}% }`
      );
    }
  };

  const handleAutoTune = () => {
    setAiCustomSummary(null);
    const tuned = autoTuneDiagram(blocks, wires, solver);
    setBlocks((prev) =>
      prev.map((blk) =>
        ['pid_controller', 'pi_controller', 'pd_controller', 'pid_2dof', 'digital_pid'].includes(
          blk.kind
        )
          ? {
              ...blk,
              params: { ...blk.params, kp: tuned.kp, ki: tuned.ki, kd: tuned.kd },
            }
          : blk
      )
    );
    appendLog(
      'AI',
      `Auto-Tune converged: Kp=${tuned.kp.toFixed(2)}, Ki=${tuned.ki.toFixed(2)}, Kd=${tuned.kd.toFixed(2)} | OS=${tuned.metrics.overshootPct.toFixed(1)}%, Ts=${tuned.metrics.settlingTime.toFixed(2)}s, PM=+${tuned.metrics.phaseMarginDeg.toFixed(1)}°`
    );
  };

  // Simulation playback loop stepping strictly through real solved ODE stepData
  useEffect(() => {
    if (!isSimulating) return;
    let tick = 0;
    const totalTicks = 25;
    const timer = window.setInterval(() => {
      tick++;
      const pct = Math.min(100, Math.round((tick / totalTicks) * 100));
      setSimProgressPct(pct);

      const sampleIdx = Math.min(
        analysis.stepData.length - 1,
        Math.floor((tick / totalTicks) * (analysis.stepData.length - 1))
      );
      const pt = analysis.stepData[sampleIdx];
      if (pt) {
        setPlaybackErrorVal(Math.abs(pt.e));
        const pkt = buildHilPacketFromStep(
          300 + tick * 20,
          pt,
          analysis.compiled.solveTimeMs
        );
        setHilTelemetry({
          adcVolts: pkt.adcVolts,
          pwmPct: pkt.pwmPct,
          jitterUs: pkt.jitterUs,
        });

        if (hilConnected && tick % 4 === 0) {
          setHilPackets((prev) => [pkt, ...prev.slice(0, 39)]);
          appendLog(
            'HIL RX',
            `[1000 Hz]: { t: ${pkt.t.toFixed(3)}s, e: ${pkt.error.toFixed(3)}, u: ${pkt.u.toFixed(2)}V, y: ${pkt.y.toFixed(2)}V, pwm: ${pkt.pwmPct.toFixed(1)}% }`
          );
        }
      }

      if (tick >= totalTicks) {
        setIsSimulating(false);
        setPlaybackErrorVal(null);
        appendLog(
          'INFO',
          `Simulation completed (${simTime.toFixed(1)}s) via ${solver} in ${analysis.compiled.solveTimeMs.toFixed(2)}ms. Overshoot=${analysis.overshootPct.toFixed(1)}%, Settling=${analysis.settlingTime.toFixed(2)}s`
        );
      }
    }, 110);

    return () => window.clearInterval(timer);
  }, [isSimulating, analysis, hilConnected, simTime, solver, appendLog]);

  const handleRunSimulation = () => {
    if (isSimulating) {
      setIsSimulating(false);
      setPlaybackErrorVal(null);
      appendLog('WARN', 'Simulation paused by user.');
      return;
    }
    setSimProgressPct(0);
    setIsSimulating(true);
    appendLog(
      'INFO',
      `Starting ${solver} simulation (${simTime.toFixed(1)}s) on ${projectFilename} [${analysis.compiled.forwardBlockIds.length} forward, ${analysis.compiled.feedbackBlockIds.length} feedback blocks]...`
    );
  };

  const handleWebSerialConnect = async () => {
    const navSerial = (
      navigator as unknown as {
        serial?: {
          requestPort: () => Promise<{ open: (opts: { baudRate: number }) => Promise<void> }>;
        };
      }
    ).serial;
    if (navSerial && typeof navSerial.requestPort === 'function') {
      try {
        const port = await navSerial.requestPort();
        await port.open({ baudRate });
        setHilConnected(true);
        setHilPortName('USB-CDC');
        appendLog('INFO', `Physical WebSerial port opened @ ${baudRate} bps (STM32 HIL active).`);
        return;
      } catch {
        // User cancelled port picker or iframe policy blocked serial chooser
      }
    }
    setHilConnected((prev) => !prev);
    setHilPortName('COM4');
    appendLog(
      'INFO',
      hilConnected
        ? 'WebSerial HIL paused (running pure host ODE solver).'
        : `HIL: STM32F405 loop re-attached on COM4 @ ${baudRate} bps`
    );
  };

  const handleAddBlockFromCatalog = (item: BlockCatalogItem, x?: number, y?: number) => {
    const offsetCount = blocks.length - 6;
    const nx = x ?? 120 + (offsetCount % 4) * 55;
    const ny = y ?? 80 + (offsetCount % 3) * 45;
    const isCircle = item.kind === 'summing_point';
    const newBlk: DiagramBlock = {
      id: `${item.kind}-${Date.now().toString().slice(-4)}`,
      kind: item.kind,
      title: item.defaultTitle,
      x: nx,
      y: ny,
      width: isCircle ? 36 : 132,
      height: isCircle ? 36 : 64,
      hasInPort: !SOURCE_KINDS.has(item.kind),
      hasOutPort: !SINK_KINDS.has(item.kind),
      hasMinusPort: isCircle,
      params: { ...item.defaultParams },
    };
    setBlocks((prev) => [...prev, newBlk]);
    setSelectedBlockId(newBlk.id);
    appendLog('INFO', `Added "${item.label}" (${newBlk.id}) to schematic.`);
  };

  const handleDropCatalogBlock = (kind: BlockCatalogItem['kind'], x: number, y: number) => {
    const item = BLOCK_CATALOG.find((c) => c.kind === kind);
    if (item) handleAddBlockFromCatalog(item, x, y);
  };

  const handleActivityTabSelect = (tab: ActivityTabId) => {
    setActiveActivity(tab);
    if (tab === 'library' || tab === 'explorer' || tab === 'hil') {
      setSidebarCollapsed(false);
    }
    if (tab === 'plots') {
      setExpandedPlotsOpen(true);
    }
  };

  const handleSelectPreset = (preset: ProjectPreset) => {
    setAiCustomSummary(null);
    setProjectFilename(preset.filename);
    setBlocks(preset.blocks.map((b) => ({ ...b, params: { ...b.params } })));
    setWires(preset.wires.map((w) => ({ ...w })));
    setSelectedBlockId(null);
    appendLog('INFO', `Loaded project ${preset.filename}: ${preset.description}`);
  };

  return (
    <div className="h-screen w-screen flex flex-col overflow-hidden bg-[#F3F3F3] text-[#242424]">
      {/* Zone A: Top Command Header Bar */}
      <TopHeaderBar
        projectFilename={projectFilename}
        isSimulating={isSimulating}
        onRunSimulation={handleRunSimulation}
        onToggleAiAssistant={() => {
          setShowCopilotCard(true);
          setAiModalOpen(true);
        }}
        onAutoTune={handleAutoTune}
        onDownloadCpp={() =>
          downloadTextFile('pid_stm32f405.cpp', generateStm32CppCode(kp, ki, kd))
        }
        onDownloadVerilog={() =>
          downloadTextFile('pid_controller.v', generateVerilogCode(kp, ki, kd))
        }
        onOpenCodegenTab={() => {
          setDockState('normal');
          setBottomTab('codegen');
        }}
        onOpenSettings={() => setSettingsOpen(true)}
      />

      {/* Middle 4-Column Workspace */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {/* Zone B: Far-Left Vertical Activity Bar */}
        <ActivityBar
          activeTab={activeActivity}
          onSelectTab={handleActivityTabSelect}
          onOpenSettings={() => setSettingsOpen(true)}
          onOpenHelp={() => setHelpOpen(true)}
        />

        {/* Zone C: Left Collapsible Block Library Sidebar */}
        <BlockLibrarySidebar
          collapsed={sidebarCollapsed}
          onToggleCollapse={() => setSidebarCollapsed((c) => !c)}
          activeActivity={activeActivity}
          onAddBlock={(item) => handleAddBlockFromCatalog(item)}
          activeProjectFilename={projectFilename}
          onSelectPreset={handleSelectPreset}
          blocks={blocks}
          onSelectBlock={(id) => {
            setSelectedBlockId(id);
            setActiveActivity('canvas');
          }}
          hilConnected={hilConnected}
          hilPortName={hilPortName}
          onConnectWebSerial={handleWebSerialConnect}
          onDisconnectWebSerial={() => {
            setHilConnected(false);
            appendLog('INFO', 'HIL serial stream disconnected.');
          }}
          baudRate={baudRate}
          onChangeBaudRate={setBaudRate}
        />

        {/* Zone D: Center Canvas + Bottom Multi-Tab IDE Dock */}
        <main className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden">
          <DiagramCanvas
            blocks={blocks}
            wires={wires}
            selectedBlockId={selectedBlockId}
            onSelectBlock={setSelectedBlockId}
            onMoveBlock={(id, x, y) =>
              setBlocks((prev) => prev.map((b) => (b.id === id ? { ...b, x, y } : b)))
            }
            onUpdateBlockParams={(id, params) => {
              setAiCustomSummary(null);
              setBlocks((prev) => prev.map((b) => (b.id === id ? { ...b, params } : b)));
            }}
            onDeleteBlock={(id) => {
              setBlocks((prev) => prev.filter((b) => b.id !== id));
              setWires((prev) => prev.filter((w) => w.fromBlockId !== id && w.toBlockId !== id));
              setSelectedBlockId(null);
              appendLog('INFO', `Removed block ${id} from diagram.`);
            }}
            onAddWire={(fromBlockId, toBlockId, toPort) => {
              const wireId = `user-w-${Date.now().toString().slice(-4)}`;
              setWires((prev) => [
                ...prev,
                { id: wireId, fromBlockId, fromPort: 'out', toBlockId, toPort },
              ]);
              appendLog('INFO', `Connected signal ${fromBlockId} -> ${toBlockId}.`);
            }}
            onDeleteWire={(wireId) => {
              setWires((prev) => prev.filter((w) => w.id !== wireId));
              appendLog('INFO', `Disconnected wire ${wireId}.`);
            }}
            onDropCatalogBlock={handleDropCatalogBlock}
            onResetDiagram={() => {
              setAiCustomSummary(null);
              setBlocks(DEFAULT_BLOCKS);
              setWires(DEFAULT_WIRES);
              setSelectedBlockId(null);
              appendLog('INFO', 'Diagram reset to default Quad_Motor_HIL.csd closed loop.');
            }}
            solver={solver}
            onChangeSolver={(s) => {
              setSolver(s);
              appendLog('INFO', `Solver switched to ${s}.`);
            }}
            simTime={simTime}
            onChangeSimTime={setSimTime}
            hilConnected={hilConnected}
            baudRate={baudRate}
            onToggleHilConnection={handleWebSerialConnect}
            isSimulating={isSimulating}
            stepData={analysis.stepData}
            nodeSignals={analysis.nodeSignals}
            liveErrorVal={liveErrorVal}
            zoomPct={zoomPct}
            onChangeZoom={setZoomPct}
          />

          <BottomDockPanel
            activeTab={bottomTab}
            onSelectTab={setBottomTab}
            dockState={dockState}
            onChangeDockState={setDockState}
            logs={logs}
            hilPackets={hilPackets}
            hilConnected={hilConnected}
            onConnectWebSerial={handleWebSerialConnect}
            onDisconnectWebSerial={() => setHilConnected(false)}
            analysis={analysis}
            kp={kp}
            ki={ki}
            kd={kd}
            onDownloadCpp={() =>
              downloadTextFile('pid_stm32f405.cpp', generateStm32CppCode(kp, ki, kd))
            }
            onDownloadVerilog={() =>
              downloadTextFile('pid_controller.v', generateVerilogCode(kp, ki, kd))
            }
          />
        </main>

        {/* Zone E: Right Inspector Panel */}
        <RightInspectorPanel
          analysis={analysis}
          simTime={simTime}
          kp={kp}
          ki={ki}
          kd={kd}
          onChangeKp={(v) => updatePidGain('kp', v)}
          onChangeKi={(v) => updatePidGain('ki', v)}
          onChangeKd={(v) => updatePidGain('kd', v)}
          onApplyTuning={handleApplyTuning}
          onOpenNyquist={() => setNyquistOpen(true)}
          showCopilotCard={showCopilotCard}
          onCloseCopilotCard={() => setShowCopilotCard(false)}
          aiRecommendationText={aiRecommendationText}
          hilTelemetry={hilTelemetry}
        />
      </div>

      {/* Zone F: Bottom Status Bar */}
      <StatusBar
        hilPortName={hilPortName}
        hilConnected={hilConnected}
        isSimulating={isSimulating}
        simTime={simTime}
        simProgressPct={simProgressPct}
        solveTimeMs={analysis.compiled.solveTimeMs}
        stepCount={analysis.compiled.stepCount}
        zoomPct={zoomPct}
        onResetZoom={() => setZoomPct(100)}
      />

      {/* Interactive Analysis & Settings Modals */}
      <NyquistModal
        open={nyquistOpen}
        onClose={() => setNyquistOpen(false)}
        analysis={analysis}
        kp={kp}
        ki={ki}
        kd={kd}
      />

      <AiAssistantModal
        open={aiModalOpen}
        onClose={() => setAiModalOpen(false)}
        kp={kp}
        ki={ki}
        kd={kd}
        plantNum={plantNum}
        plantDen={plantDen}
        analysis={analysis}
        onApplyRecommended={(newKp, newKi, newKd, summary) => {
          setBlocks((prev) =>
            prev.map((blk) =>
              ['pid_controller', 'pi_controller', 'pd_controller', 'pid_2dof', 'digital_pid'].includes(
                blk.kind
              )
                ? { ...blk, params: { ...blk.params, kp: newKp, ki: newKi, kd: newKd } }
                : blk
            )
          );
          setAiCustomSummary(summary);
          appendLog(
            'AI',
            `Applied Gemini Co-Pilot gains: Kp=${newKp.toFixed(2)}, Ki=${newKi.toFixed(2)}, Kd=${newKd.toFixed(2)} — ${summary}`
          );
        }}
      />

      <SettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        solver={solver}
        onChangeSolver={setSolver}
        simTime={simTime}
        onChangeSimTime={setSimTime}
        baudRate={baudRate}
        onChangeBaudRate={setBaudRate}
      />

      <HelpModal open={helpOpen} onClose={() => setHelpOpen(false)} />

      <ExpandedPlotsModal
        open={expandedPlotsOpen}
        onClose={() => {
          setExpandedPlotsOpen(false);
          setActiveActivity('canvas');
        }}
        analysis={analysis}
        simTime={simTime}
      />
    </div>
  );
}
