<div align="center">

# Feedback Loop Studio

**Browser-Native Control System Design, Symbolic Analysis & Hardware-in-the-Loop (HIL) Simulation IDE**

<p>
  <img src="https://img.shields.io/badge/React-19-20232A?style=for-the-badge&logo=react&logoColor=61DAFB" alt="React 19" />
  <img src="https://img.shields.io/badge/TypeScript-Strict-3178C6?style=for-the-badge&logo=typescript&logoColor=white" alt="TypeScript" />
  <img src="https://img.shields.io/badge/Vite-8-646CFF?style=for-the-badge&logo=vite&logoColor=white" alt="Vite" />
  <img src="https://img.shields.io/badge/Tailwind_CSS-v4-06B6D4?style=for-the-badge&logo=tailwindcss&logoColor=white" alt="Tailwind CSS v4" />
  <img src="https://img.shields.io/badge/Control_Blocks-57_Active-008272?style=for-the-badge" alt="57 Control Blocks" />
  <img src="https://img.shields.io/badge/HIL-WebSerial_STM32-107C10?style=for-the-badge" alt="WebSerial STM32 HIL" />
  <img src="https://img.shields.io/badge/Firmware-C++17_STM32_HAL-00599C?style=for-the-badge&logo=cplusplus&logoColor=white" alt="C++17 STM32 HAL" />
  <img src="https://img.shields.io/badge/UI-Fluent_UI_2-0078D4?style=for-the-badge&logo=microsoft&logoColor=white" alt="Fluent UI 2" />
</p>

Design single- and multi-loop dynamic systems, compile block diagrams into continuous/discrete transfer functions, run deterministic **RK45 / RK4 / Tustin / Euler** simulations with **±20% Monte Carlo robustness sweeps**, inspect **Nyquist & Root Locus** trajectories, stream **STM32F405** telemetry via **WebSerial**, and export production **C++17 STM32 HAL** firmware directly in the browser.

</div>

---

## Screenshots

### Main Control Workspace (`Quad_Motor_HIL.csd`)
Interactive orthogonal block-diagram editor with **57 real-time control blocks**, **Pin Baseline** comparison traces, **±20% Plant Uncertainty** envelope bands, **Dual Measurement Cursors ($A/B, \Delta t, \Delta y$)**, load disturbance injection $d(t)$, classical tuning rules (Ziegler-Nichols, IMC/Lambda, Cohen-Coon, Graph Optimizer), and deterministic HIL console telemetry.

![Feedback Loop Studio Main Workspace](./docs/feedback-loop-studio-workspace.png)

### Nyquist, S-Plane Pole-Zero & Root Locus ($K$-Sweep) Analyzer
Three-panel frequency & root analyzer featuring real-time $L(j\omega)$ Nyquist encirclements around $(-1, 0)$, closed-loop pole-zero maps solved via Durand-Kerner root finding, and interactive **Evans Root Locus ($1 + K \cdot L(s) = 0$)** branch trajectories.

![Nyquist, Pole-Zero and Root Locus Analysis](./docs/feedback-loop-studio-nyquist-splane.png)

### Multi-Loop Cascade Topologies & C++17 STM32 HAL Firmware Export
General topological signal-flow compiler supporting **Cascade Inner/Outer Loops** (`Cascade_Velocity_Position.csd`) and **Parallel Feedforward** (`Feedforward_Disturbance.csd`), paired with graph-compiled **C++17 STM32F405 HAL** (`DiscretePidController` with Tustin integration, filtered derivative, anti-windup clamping, and `TIM2` ISR duty scaling).

![Cascade Multi-Loop and STM32 HAL C++17 Code Generation](./docs/feedback-loop-studio-codegen-hil.png)

---

## Key Capabilities

- **57 Functional Control Blocks:** Every source, filter, compensator, physical plant, nonlinearity, and HIL sink participates in both symbolic polynomial reduction and hybrid time-domain ODE integration.
- **Multi-Loop Topology Compiler:** Evaluates single-loop, cascade inner/outer feedback loops, parallel feedforward paths, and nodal complex linear systems $(I - M)X = b$ for Bode/Nyquist frequency response.
- **Robustness & Disturbance Testing:** Inject programmable step load disturbances $d(t)$ at plant inputs and run deterministic **13-corner Monte Carlo ±20% plant uncertainty sweeps** rendered as shaded envelope bands.
- **Scope Comparison & Cursors:** Pin any step response as a dashed baseline trace ($\Delta\text{OS}$, $\Delta T_s$) and click the Step plot to place interactive dual cursors ($A, B, \Delta t, \Delta y$, slope $m$).
- **Classical & Optimizer Tuning:** Auto-tune controllers via Graph Grid Search, **Ziegler-Nichols** ($K_u/T_u$ or FOPDT reaction curve), **IMC / Lambda** (Skogestad), or **Cohen-Coon** rules, plus Gemini AI Co-Pilot analysis.
- **Project Workflow:** Save and load portable `.csd` JSON schematics, toggle `16px` Snap-to-Grid, and navigate edits with full Undo/Redo (`Ctrl+Z` / `Ctrl+Y` / `Ctrl+S`).
- **STM32F405 HAL C++17 Firmware Export:** Generates compile-ready `feedback_loop::DiscretePidController` C++17 code incorporating actual diagram sample time $T_s$, actuator saturation limits, feedforward gain, sensor feedback gain, conditional anti-windup, CRC-16/CCITT helper, and `TIM2_IRQHandler` PWM timer compare scaling.

---

## Control Block Library (57 Blocks)

| Category | Count | Included Control & Signal Blocks |
| :--- | :---: | :--- |
| **Sources** | `8` | Step Input $R(s)$, Ramp Input, Sine Wave, Pulse Generator, Doublet Pulse, Chirp Sweep, Constant Value $C$, Band-Limited Noise |
| **Continuous / Math** | `17` | Summing Point ($\pm$), Gain ($K$), Integrator $1/s$, Clamped Integrator (Anti-Windup), Filtered Derivative, Transfer Function $G(s)$, First-Order Lag, Second-Order System, State-Space $(A,B,C,D)$, Transport Delay $e^{-\tau s}$, Low-Pass Filter, High-Pass Filter, Band-Pass Filter, Notch Filter, All-Pass Phase Shift, Bias ($+b$), Absolute Value $\|u\|$ |
| **Controllers** | `11` | PID Controller, PI Controller, PD Controller, 2-DOF PID Controller, Discrete PID ($z$-Domain), Lead-Lag Compensator, LQR State Feedback, Smith Predictor, Sliding Mode (SMC), Bang-Bang / On-Off Relay, Feedforward Gain (FF) |
| **Plant / Actuators** | `14` | Transfer Fcn $G(s)$, FOPDT Process Plant, Double Integrator $1/s^2$, DC Motor ($R,L,J,b,K_t,K_e$), Series RLC Circuit, Mass-Spring-Damper, Inverted Pendulum, Saturation, Rate Limiter, Dead Zone, Gear Backlash, Hysteresis Schmitt Trigger, Quantizer (ADC/DAC), Zero-Order Hold (ZOH) |
| **Sinks / HIL IO** | `7` | Scope, Sensor $H(s)$, WebSerial Out, WebSerial In (HIL), PWM / DAC Output, Bode Probe, Phase Portrait Probe |

---

## Project Structure

```text
.
├── docs/                                # Documentation screenshots & visual assets
│   ├── feedback-loop-studio-workspace.png
│   ├── feedback-loop-studio-nyquist-splane.png
│   └── feedback-loop-studio-codegen-hil.png
├── src/
│   ├── assets/images/                   # Application raster assets
│   ├── components/                      # Fluent UI 2 IDE workspace panels & modals
│   │   ├── ActivityBar.tsx              # Far-left navigation rail
│   │   ├── AiAssistantModal.tsx         # Gemini-powered Control Co-Pilot modal
│   │   ├── BlockLibrarySidebar.tsx      # Searchable 57-block catalog, 6 presets & HIL config
│   │   ├── BottomDockPanel.tsx          # Console, Symbolic TF, WebSerial, Metrics & C++17 HAL
│   │   ├── DiagramCanvas.tsx            # Dot-grid canvas, disturbance/±20% tools & inspector
│   │   ├── NyquistModal.tsx             # Nyquist L(jω), S-Plane Pole-Zero & Root Locus modal
│   │   ├── RightInspectorPanel.tsx      # Step/Bode scope, baseline pin, sliders & telemetry
│   │   ├── StatusBar.tsx                # Bottom connection, solver latency & zoom bar
│   │   ├── StepBodeCharts.tsx           # Vector SVG charts with cursors, baseline & band overlays
│   │   ├── TopHeaderBar.tsx             # Undo/Redo, .csd Save/Open, Auto-Tune & Export C++ HAL
│   │   └── WorkspaceModals.tsx          # Solver settings, quick guide & enlarged plots
│   ├── data/
│   │   └── defaultDiagram.ts            # 57-block catalog & 6 built-in .csd project presets
│   ├── engine/
│   │   ├── controlMath.ts               # Polynomial/complex algebra, Root Locus, Bode & C++17 codegen
│   │   └── graphSolver.ts               # Multi-loop compiler, hybrid ODE, robustness sweep & tuners
│   ├── types/
│   │   └── control.ts                   # Strict TypeScript definitions for blocks, wires & metrics
│   ├── App.tsx                          # IDE state, history stack, .csd I/O & solver orchestration
│   ├── index.css                        # Tailwind CSS v4 + Fluent UI 2 design tokens
│   └── main.tsx                         # React entry point
├── server.ts                            # Express HTTP server, Vite dev middleware & /api/copilot proxy
├── index.html                           # Root HTML shell & metadata
├── metadata.json                        # App manifest & capabilities
├── package.json                         # Scripts and dependencies
├── tsconfig.json                        # TypeScript compiler configuration
├── vite.config.ts                       # Vite bundler & asset copy plugin
└── .env.example                         # Runtime environment variable template
```

---

## App System Architecture

```mermaid
flowchart LR
    UI["Fluent UI 2 Canvas & Inspector<br/>(57 Control Blocks, Cursors & Baseline Overlay)"]
    COMPILER["Multi-Loop Topological Compiler<br/>(src/engine/graphSolver.ts)"]
    SYMBOLIC["Symbolic, Nyquist & Root Locus Engine<br/>(Nodal Linear Solver, Durand-Kerner Roots, K-Sweep)"]
    ODE["Hybrid Time-Domain & Robustness Solver<br/>(RK45 / RK4 / Tustin / Euler + ±20% Sweep)"]
    CODEGEN["STM32F405 C++17 HAL Generator<br/>(DiscretePidController, Anti-Windup & TIM2 ISR)"]
    HIL["WebSerial USB-CDC / STM32 HIL Bridge<br/>(CRC-16/CCITT-FALSE Telemetry Packets)"]
    API["Express Backend (/api/copilot)<br/>(Server-side Gemini API Proxy)"]

    UI -->|Diagram Graph & d(t)| COMPILER
    COMPILER --> SYMBOLIC
    COMPILER --> ODE
    SYMBOLIC -->|Poles, Root Locus, GM/PM| UI
    ODE -->|Step Response & ±20% Band| UI
    ODE -->|Loop Telemetry Frames| HIL
    COMPILER -->|Gains, Saturation & Ts| CODEGEN
    UI -->|Plant & Target Specs| API
    API -->|Recommended PID Gains| UI
```

---

## Tech Stack

| Layer | Technology |
| :--- | :--- |
| **Frontend Framework** | React 19, TypeScript, Vite 8 |
| **Styling & Design System** | Tailwind CSS v4, `@fluentui/react-icons`, Fluent UI 2 Light Theme |
| **Numerical & Control Engine** | Custom TypeScript RK45/RK4/Tustin ODE Solver, Durand-Kerner Root Solver, Evans Root Locus, Padé Approximator |
| **Data Visualization** | Custom High-DPI Vector SVG Step Response (Cursors/Baseline/Band), Bode, Nyquist & Root Locus |
| **Backend & AI Integration** | Node.js, Express 4, `@google/genai` (server-side `/api/copilot` route) |
| **Hardware & Target Export** | Browser WebSerial API (`navigator.serial`), STM32F405 HAL C++17 Firmware Export |

---

## How to Build

### Prerequisites
- **Node.js** `>= 20.x` (or **Bun** `>= 1.1`)
- A **Gemini API Key** (optional, required only for the AI Assistant modal via `GEMINI_API_KEY`)

### 1. Install Dependencies
```bash
npm install
# or
bun install
```

### 2. Configure Environment Variables
Copy `.env.example` to `.env` and populate your runtime secrets:
```bash
cp .env.example .env
```
```env
GEMINI_API_KEY="YOUR_GEMINI_API_KEY"
APP_URL="http://localhost:3000"
```

### 3. Run in Development Mode
Starts the Express backend on port `3000` with Vite middleware mounted:
```bash
npm run dev
```
Open `http://localhost:3000` in a Chromium-based browser (recommended for WebSerial HIL support).

### 4. Type-Check & Production Build
```bash
# TypeScript static validation
npm run lint

# Build production client bundle to dist/
npm run build

# Start production Express server on port 3000
npm start
```

---

## How to Deploy

`Feedback Loop Studio` runs as a single full-stack Node.js server (`server.ts`) serving both the compiled Vite static bundle (`dist/`) and the `/api/copilot` Gemini proxy on port `3000` (or `process.env.PORT`).

### Option A: Docker / Google Cloud Run
```dockerfile
FROM node:22-slim
WORKDIR /app

COPY package.json bun.lock* ./
RUN npm ci

COPY . .
RUN npm run build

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
