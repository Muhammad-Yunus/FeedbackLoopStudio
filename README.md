<div align="center">

# Feedback Loop Studio

**Browser-Native Control System Design, Symbolic Analysis, MATLAB Simulink Import & Hardware-in-the-Loop (HIL) Simulation IDE**

<p>
  <img src="https://img.shields.io/badge/React-19-20232A?style=for-the-badge&logo=react&logoColor=61DAFB" alt="React 19" />
  <img src="https://img.shields.io/badge/TypeScript-Strict-3178C6?style=for-the-badge&logo=typescript&logoColor=white" alt="TypeScript" />
  <img src="https://img.shields.io/badge/Vite-8-646CFF?style=for-the-badge&logo=vite&logoColor=white" alt="Vite" />
  <img src="https://img.shields.io/badge/Tailwind_CSS-v4-06B6D4?style=for-the-badge&logo=tailwindcss&logoColor=white" alt="Tailwind CSS v4" />
  <img src="https://img.shields.io/badge/Control_Blocks-57_Active-008272?style=for-the-badge" alt="57 Control Blocks" />
  <img src="https://img.shields.io/badge/Presets-20_Loop_Templates-5C2D91?style=for-the-badge" alt="20 Built-in Presets" />
  <img src="https://img.shields.io/badge/Simulink-.SLX_%2F_.MDL_Import-D83B01?style=for-the-badge" alt="Simulink Import and Audit" />
  <img src="https://img.shields.io/badge/HIL-WebSerial_STM32-107C10?style=for-the-badge" alt="WebSerial STM32 HIL" />
  <img src="https://img.shields.io/badge/Firmware-C++17_STM32_HAL-00599C?style=for-the-badge&logo=cplusplus&logoColor=white" alt="C++17 STM32 HAL" />
  <img src="https://img.shields.io/badge/UI-Fluent_UI_2-0078D4?style=for-the-badge&logo=microsoft&logoColor=white" alt="Fluent UI 2" />
</p>

Design single- and multi-loop dynamic systems, import and audit **MATLAB Simulink** projects (`.slx` R2012b–R2025b+, `.mdl`, `.xml` + `.m`), compile block diagrams into continuous/discrete transfer functions, run deterministic **RK45 / RK4 / Tustin / Euler** simulations with **±20% Monte Carlo robustness sweeps**, inspect **Nyquist & Evans Root Locus** trajectories, design quantitatively with a **Symbolic Control Knowledge-Graph AI Assistant**, export **high-DPI PNG charts & schematics**, stream **STM32F405** telemetry via **WebSerial**, and generate production **C++17 STM32 HAL** firmware directly in the browser.

</div>

---

## Screenshots

### 1. Main Control Workspace (`Quad_Motor_HIL.csd`)
Interactive orthogonal block-diagram editor with **57 real-time control blocks**, **20 built-in workspace presets**, **Pin Baseline** comparison traces, **±20% Plant Uncertainty** Monte Carlo envelopes, load disturbance injection $d(t)$, classical tuning rules (Ziegler-Nichols, IMC/Lambda, Cohen-Coon, Graph Optimizer), PNG schematic export (`Download Canvas`), and real-time COBS + CRC-16 HIL console telemetry.

![Feedback Loop Studio Main Workspace](./docs/feedback-loop-studio-workspace.png)

### 2. High-Resolution Expanded Charts & PNG Export
Enlarge Step/Time Response and Bode Magnitude/Phase plots side-by-side or individually, toggle **Output $y(t)$**, **Reference $r(t)$**, **Control Effort $u(t)$**, **Error $e(t)$**, and **STM32 HIL $y_{hw}(t)$** overlays, place dual measurement cursors ($A, B, \Delta t, \Delta y$), and export crisp PNG charts individually or combined.

![Expanded Simulation Charts and PNG Export](./docs/feedback-loop-studio-expanded-charts.png)

### 3. MATLAB Simulink Project Importer & Pre-Import Audit
Upload compressed `.slx` OPC ZIP models (R2012b–R2025b+), legacy `.mdl` files, or standalone `blockdiagram.xml` + companion `.m`/`.json` workspace scripts. Inspect **Block Mapping**, **Interconnections** (including nested `SubSystem` flattening and `Goto`/`From` resolution), **Variables & Values** (safe non-`eval` MATLAB parser with live symbol overrides), and **Data & Solver Audit** (with downloadable JSON audit report) before compiling onto the canvas.

![MATLAB Simulink Project Importer and Audit Modal](./docs/feedback-loop-studio-simulink-import.png)

### 4. Nyquist, S-Plane Pole-Zero & Evans Root Locus ($K$-Sweep) Analyzer
Three-panel stability analyzer featuring real-time $L(j\omega)$ Nyquist encirclements with rigorous Cauchy $Z = N + P$ verification, **Auto-Fit** scaling, closed-loop pole-zero maps solved via Durand-Kerner root finding, and interactive **Evans Root Locus ($1 + K \cdot L(s) = 0$)** branch trajectories.

![Nyquist, Pole-Zero and Root Locus Analysis](./docs/feedback-loop-studio-nyquist-splane.png)

### 5. Cascade / Multi-Loop Topologies & C++17 STM32 HAL Firmware Export
General topological signal-flow compiler supporting **20 built-in presets**—including **Cascade Inner/Outer Loops** (`Cascade_Velocity_Position.csd`), **Parallel Feedforward** (`Feedforward_Disturbance.csd`), **Smith Predictor FOPDT**, **LQR Inverted Pendulum**, and **Notch RLC Resonance**—paired with graph-compiled **C++17 STM32F405 HAL** (`DiscretePidController` with Tustin integration, filtered derivative, anti-windup clamping, and `TIM2` ISR PWM scaling).

![Cascade Multi-Loop and STM32 HAL C++17 Code Generation](./docs/feedback-loop-studio-codegen-hil.png)

---

## Key Capabilities

- **57 Verified Control & Signal Blocks (`20` Built-in Presets):** Every source, filter, controller, physical plant, nonlinearity, and HIL sink is mathematically wired into both symbolic polynomial reduction and hybrid time-domain ODE integration (Euler, RK4, RK45, and Tustin).
- **MATLAB Simulink Importer & Audit Engine (`.slx` / `.mdl` / `.xml` + `.m`):**
  - Unpacks R2012b–R2025b+ `.slx` OPC ZIP archives (`system_root.xml`, modular `system_*.xml`, `bddefaults.xml`, `configset*.xml`, `modelworkspace.xml`) and parses legacy `.mdl` ASCII models.
  - Handles modern `<Object ClassName="Simulink.Mask">` / `Simulink.MaskParameter`, `Reference` library blocks, `BlockParameterDefaults` inheritance, `Simulink.WorkspaceVar` symbols, and multi-line block names.
  - Flattens multi-level nested `SubSystem` hierarchies, bridges virtual `Goto`/`From` tags, strips `Terminator` and `DataTypeConversion`/`RateTransition`/`SignalConversion` shims, maps reversed `Sum` sign strings (`|-+`, multi-input), converts `DiscreteTransferFcn` $H(z)$ via Tustin bilinear transform, reduces general $n\times n$ `StateSpace` via Faddeev-LeVerrier, and applies de-overlapped coordinate layout or auto left-to-right routing.
  - Includes a pure TypeScript safe MATLAB expression evaluator supporting vectors/matrices (`[0 1; -4 -2]`), transposes (`B'`), `conv`, `poly`, `eye`, `zeros`, `ones`, comments, and interactive variable overrides in the Audit UI.
- **Knowledge-Graph AI Control Engineer Co-Pilot:** Server-side Gemini function-calling workflow backed by an architectural control knowledge graph (`controlKnowledgeGraph.ts`) and exact symbolic synthesis tools (`synthesize_symbolic_design` for LQR CARE Riccati, Lead-Lag phase lead, FOPDT Smith Predictor, IMC/Lambda, Notch resonance damping, and Graph Grid Search), plus closed-loop Nyquist $P/Z/N$ verification.
- **Expandable Charts & High-DPI PNG Export:** Expand Step/Time and Bode plots to high-resolution modal view (`Both Plots`, `Step / Time`, `Bode Plot`) with toggleable channels ($y(t), r(t), u(t), e(t), y_{hw}(t)$), and export individual charts, combined dual-chart reports, or the entire block-diagram schematic (`Download Canvas`) as PNG.
- **Multi-Loop Topology Compiler & Robustness Sweeps:** Evaluates single-loop, cascade inner/outer loops, parallel feedforward paths, and nodal complex linear systems $(I - M)X = b$ for Bode/Nyquist frequency response; injects step load disturbances $d(t)$ and runs **13-corner Monte Carlo ±20% plant uncertainty sweeps**.
- **Classical Tuners, Baseline Comparison & Dual Cursors:** Auto-tune via Graph Grid Search, **Ziegler-Nichols**, **IMC / Lambda**, or **Cohen-Coon** rules; pin dashed reference baselines ($\Delta\text{OS}$, $\Delta T_s$) and place interactive dual $A/B$ measurement cursors.
- **STM32F405 HAL C++17 Firmware & WebSerial HIL:** Generates compile-ready `feedback_loop::DiscretePidController` firmware reflecting actual diagram gains, $T_s$, saturation bounds, feedforward, sensor gain, CRC-16/CCITT-FALSE packetization, and COBS framing for live USB-CDC hardware-in-the-loop verification.

---

## Control Block Library (57 Blocks · 20 Built-in Presets)

| Category | Count | Included Control & Signal Blocks |
| :--- | :---: | :--- |
| **Sources** | `8` | Step Input $R(s)$, Ramp Input, Sine Wave, Pulse Generator, Doublet Pulse, Chirp Sweep, Constant Value $C$, Band-Limited Noise |
| **Continuous / Math** | `17` | Summing Point ($\pm$), Gain ($K$), Integrator $1/s$, Clamped Integrator (Anti-Windup), Filtered Derivative, Transfer Function $G(s)$, First-Order Lag, Second-Order System, State-Space $(A,B,C,D)$, Transport Delay $e^{-\tau s}$, Low-Pass Filter, High-Pass Filter, Band-Pass Filter, Notch Filter, All-Pass Phase Shift, Bias ($+b$), Absolute Value $\|u\|$ |
| **Controllers** | `11` | PID Controller, PI Controller, PD Controller, 2-DOF PID Controller, Discrete PID ($z$-Domain), Lead-Lag Compensator, LQR State Feedback (CARE), Smith Predictor, Sliding Mode (SMC), Bang-Bang / On-Off Relay, Feedforward Gain (FF) |
| **Plant / Actuators** | `14` | Transfer Fcn $G(s)$, FOPDT Process Plant, Double Integrator $1/s^2$, DC Motor ($R,L,J,b,K_t,K_e$), Series RLC Circuit, Mass-Spring-Damper, Inverted Pendulum, Saturation, Rate Limiter, Dead Zone, Gear Backlash, Hysteresis Schmitt Trigger, Quantizer (ADC/DAC), Zero-Order Hold (ZOH) |
| **Sinks / HIL IO** | `7` | Scope, Sensor $H(s)$, WebSerial Out, WebSerial In (HIL), PWM / DAC Output, Bode Probe, Phase Portrait Probe |

---

## Project Structure

```text
.
├── docs/                                         # Documentation screenshots & visual assets
│   ├── feedback-loop-studio-workspace.png
│   ├── feedback-loop-studio-expanded-charts.png
│   ├── feedback-loop-studio-simulink-import.png
│   ├── feedback-loop-studio-nyquist-splane.png
│   └── feedback-loop-studio-codegen-hil.png
├── src/
│   ├── assets/images/                            # Application raster assets
│   ├── components/                               # Fluent UI 2 IDE workspace panels & modals
│   │   ├── ActivityBar.tsx                       # Far-left navigation rail
│   │   ├── AiChatPanel.tsx                       # Conversational Gemini Control Co-Pilot drawer
│   │   ├── BlockLibrarySidebar.tsx               # Searchable 57-block catalog, 20 presets & HIL config
│   │   ├── BottomDockPanel.tsx                   # Console, Symbolic TF, WebSerial, Metrics & C++17 HAL
│   │   ├── DiagramCanvas.tsx                     # Dot-grid canvas, PNG export, disturbance/±20% tools
│   │   ├── NyquistModal.tsx                      # Nyquist L(jω), S-Plane Pole-Zero & Root Locus modal
│   │   ├── RightInspectorPanel.tsx               # Step/Bode scope, PNG export, expand modal & sliders
│   │   ├── SimulinkImportModal.tsx               # .slx/.mdl/.xml + .m Importer & 4-tab Audit UI
│   │   ├── StatusBar.tsx                         # Bottom connection, solver latency & zoom bar
│   │   ├── StepBodeCharts.tsx                    # Vector SVG charts with cursors, baseline & band overlays
│   │   ├── TopHeaderBar.tsx                      # Undo/Redo, .csd/Simulink I/O, Auto-Tune & C++ HAL export
│   │   └── WorkspaceModals.tsx                   # ExpandedPlotsModal, Solver settings & Quick Guide
│   ├── data/
│   │   ├── defaultDiagram.ts                     # 57-block catalog definitions & default loop schematic
│   │   └── presets.ts                            # 20 verified closed-loop, nonlinear, digital & HIL presets
│   ├── engine/
│   │   ├── aiDiagramBuilder.ts                   # JSON schema validator & AI block-diagram compiler
│   │   ├── controlKnowledgeGraph.ts              # Symbolic control laws, synthesis specs & stability diagnostics
│   │   ├── controlMath.ts                        # Polynomial/complex math, CARE LQR, Root Locus & C++17 codegen
│   │   ├── graphSolver.ts                        # Multi-loop compiler, hybrid ODE, ±20% sweep & classical tuners
│   │   ├── hilProtocol.ts                        # COBS framing & CRC-16/CCITT-FALSE USB-CDC HIL protocol
│   │   ├── imageExporter.ts                      # High-DPI SVG-to-PNG chart & schematic canvas exporter
│   │   └── simulinkImporter.ts                   # Pure TS .slx/.mdl/.xml/.m parser, audit & subsystem flattener
│   ├── types/
│   │   └── control.ts                            # Strict TypeScript definitions for blocks, wires & metrics
│   ├── App.tsx                                   # IDE state, undo history stack, I/O & solver orchestration
│   ├── index.css                                 # Tailwind CSS v4 + Fluent UI 2 design tokens
│   └── main.tsx                                  # React entry point
├── scripts/
│   └── verify-setup.mjs                          # Preflight, dependency, bundle & live /api/health probe
├── install.sh                                    # Automated installer, logger & readiness verifier
├── server.ts                                     # Express HTTP server, Vite middleware, /api/health & /api/ai-chat
├── index.html                                    # Root HTML shell & metadata
├── metadata.json                                 # App manifest & capabilities
├── package.json                                  # Scripts and dependencies
├── tsconfig.json                                 # TypeScript compiler configuration
├── vite.config.ts                                # Vite bundler & asset config
└── .env.example                                  # Runtime environment variable template
```

---

## App System Architecture

```mermaid
flowchart LR
    SIMULINK["MATLAB Simulink Upload<br/>(.slx / .mdl / .xml + .m)"]
    IMPORTER["Simulink Parser, Flattener & Audit<br/>(src/engine/simulinkImporter.ts)"]
    UI["Fluent UI 2 Canvas, Inspector & PNG Export<br/>(57 Control Blocks, 20 Presets, Expanded Plots)"]
    COMPILER["Multi-Loop Topological Compiler<br/>(src/engine/graphSolver.ts)"]
    SYMBOLIC["Symbolic, Nyquist & Root Locus Engine<br/>(Nodal Solver, Durand-Kerner, Z=N+P)"]
    ODE["Hybrid Time-Domain & Robustness Solver<br/>(RK45 / RK4 / Tustin / Euler + ±20% Sweep)"]
    CODEGEN["STM32F405 C++17 HAL Generator<br/>(DiscretePidController, Anti-Windup & TIM2 ISR)"]
    HIL["WebSerial USB-CDC / STM32 HIL Bridge<br/>(COBS + CRC-16/CCITT-FALSE Telemetry)"]
    API["Express Agent (/api/ai-chat & /api/health)<br/>(Knowledge Graph + Symbolic Synthesis Tools)"]

    SIMULINK -->|Unpack & Audit| IMPORTER
    IMPORTER -->|Blocks, Wires & Resolved Vars| UI
    UI -->|Diagram Graph & d(t)| COMPILER
    COMPILER --> SYMBOLIC
    COMPILER --> ODE
    SYMBOLIC -->|Poles, Root Locus, GM/PM| UI
    ODE -->|Step Response & ±20% Band| UI
    ODE -->|Loop Telemetry Frames| HIL
    COMPILER -->|Gains, Saturation & Ts| CODEGEN
    UI -->|Topology & Target Specs| API
    API -->|Synthesized Design & Tuning| UI
```

---

## Tech Stack

| Layer | Technology |
| :--- | :--- |
| **Frontend Framework** | React 19, TypeScript, Vite 8 |
| **Styling & Design System** | Tailwind CSS v4, `@fluentui/react-icons`, Fluent UI 2 Light Theme |
| **Numerical & Control Engine** | Custom TypeScript RK45/RK4/Tustin/Euler Hybrid ODE Solver, Durand-Kerner Root Solver, Evans Root Locus, Padé Approximator, CARE Riccati LQR, Faddeev-LeVerrier State-Space |
| **Simulink Import & Archive I/O** | `jszip` OPC `.slx` unpacker, Pure TypeScript XML/MDL tree parser, Safe AST/Recursive MATLAB Expression Evaluator |
| **Data & Schematic Visualization** | High-DPI Vector SVG Charts (Cursors, Baseline, ±20% Band, Expanded Inspector) + Canvas PNG Exporter (`HTMLCanvasElement`) |
| **Backend & AI Integration** | Node.js `>= 22.18`, Express 4, `@google/genai` (server-side `/api/ai-chat` tool-calling control architect + `/api/health`) |
| **Hardware & Target Export** | Browser WebSerial API (`navigator.serial`), COBS + CRC-16/CCITT-FALSE HIL Protocol, STM32F405 HAL C++17 Firmware Export |

---

## How to Build

### Prerequisites
- **Node.js** `>= 22.18.0` (supports native `node server.ts` in production; Node `>= 20.x` works in dev via `tsx`)
- **npm** `>= 10.x` (or **Bun** `>= 1.1`)
- A **Gemini API Key** (optional, required only for the AI Assistant conversational agent via `GEMINI_API_KEY`)

### One-Command Automated Setup & Readiness Verification
Run the automated installer (`install.sh` or `npm run setup`), which checks Node/npm versions, bootstraps `.env`, installs dependencies, runs `postinstall` module verification, executes `npm run lint` + `npm run build`, and probes the live server on `/api/health` and `/` before reporting ready (full log saved to `install.log`):
```bash
chmod +x install.sh
./install.sh
```

### Manual Step-by-Step Build & Verification
1. **Install Dependencies** (`postinstall` automatically verifies all runtime & build packages in `node_modules/`):
   ```bash
   npm install
   ```
2. **Configure Environment Variables**:
   ```bash
   cp .env.example .env
   ```
   ```env
   GEMINI_API_KEY="YOUR_GEMINI_API_KEY"
   APP_URL="http://localhost:3000"
   ```
3. **Run in Development Mode** (Express + Vite middleware on port `3000`):
   ```bash
   npm run dev
   ```
4. **Type-Check, Production Build & Full Readiness Probe**:
   ```bash
   npm run lint      # TypeScript validation (tsc --noEmit)
   npm run build     # Production client bundle to dist/
   npm run verify    # Verifies dist/, assets/, boots production server & checks HTTP 200 /api/health
   npm start         # Starts production Express server (NODE_ENV=production node server.ts)
   ```

---

## How to Deploy

`Feedback Loop Studio` runs as a single full-stack Node.js server (`server.ts`) serving both the compiled Vite static bundle (`dist/`), `/api/health` readiness endpoint, and the `/api/ai-chat` Gemini proxy on port `3000` (or `process.env.PORT`).

### Option A: Docker / Google Cloud Run
```dockerfile
FROM node:22-slim
WORKDIR /app

COPY package.json bun.lock* ./
COPY scripts ./scripts
RUN npm ci

COPY . .
RUN npm run build && node scripts/verify-setup.mjs --stage=build

ENV NODE_ENV=production
ENV PORT=3000
EXPOSE 3000

CMD ["npm", "start"]
```
Deploy directly to **Google Cloud Run**:
```bash
gcloud run deploy feedback-loop-studio \
  --source . \
  --port 3000 \
  --set-env-vars GEMINI_API_KEY="YOUR_GEMINI_API_KEY" \
  --allow-unauthenticated
```

### Option B: VPS / Self-Hosted Node Runtime
1. Run `npm ci && npm run build` on the target host.
2. Export `NODE_ENV=production`, `PORT=3000`, and `GEMINI_API_KEY`.
3. Launch with a process manager such as `pm2` or `systemd`:
   ```bash
   NODE_ENV=production PORT=3000 npm start
   ```
