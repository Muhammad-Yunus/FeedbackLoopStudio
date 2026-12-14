<div align="center">

# Feedback Loop Studio

**Browser-Native Control System Design, Symbolic Analysis & Hardware-in-the-Loop (HIL) Simulation IDE**

<p>
  <img src="https://img.shields.io/badge/Version-v1.4.0-0078D4?style=for-the-badge" alt="Version v1.4.0" />
  <img src="https://img.shields.io/badge/React-19-20232A?style=for-the-badge&logo=react&logoColor=61DAFB" alt="React 19" />
  <img src="https://img.shields.io/badge/TypeScript-Strict-3178C6?style=for-the-badge&logo=typescript&logoColor=white" alt="TypeScript" />
  <img src="https://img.shields.io/badge/Vite-8-646CFF?style=for-the-badge&logo=vite&logoColor=white" alt="Vite" />
  <img src="https://img.shields.io/badge/Tailwind_CSS-v4-06B6D4?style=for-the-badge&logo=tailwindcss&logoColor=white" alt="Tailwind CSS v4" />
  <img src="https://img.shields.io/badge/Control_Blocks-57_Active-008272?style=for-the-badge" alt="57 Control Blocks" />
  <img src="https://img.shields.io/badge/HIL-WebSerial_STM32-107C10?style=for-the-badge" alt="WebSerial STM32 HIL" />
  <img src="https://img.shields.io/badge/UI-Fluent_UI_2-0078D4?style=for-the-badge&logo=microsoft&logoColor=white" alt="Fluent UI 2" />
</p>

Design closed-loop dynamic systems, compile block diagrams into continuous/discrete transfer functions, run deterministic **RK45 / RK4 / Tustin / Euler** simulations, stream live **STM32F405** telemetry via **WebSerial**, and export **C++ HAL** & **Verilog RTL** directly in the browser.

</div>

---

## Screenshots

### Main Control Workspace (`Quad_Motor_HIL.csd`)
Interactive orthogonal block-diagram editor with **57 real-time control blocks**, live Step Response & Bode Magnitude/Phase plots, AI Control Co-Pilot gain tuning, and deterministic HIL console telemetry.

![Feedback Loop Studio Main Workspace](./docs/feedback-loop-studio-workspace.png)

### Nyquist Contour & Closed-Loop S-Plane Pole-Zero Analyzer
Real-time frequency-domain $L(j\omega)$ Nyquist encirclement plot around $(-1, 0)$ alongside BIBO pole-zero maps solved via Durand-Kerner polynomial root finding.

![Nyquist and S-Plane Stability Analysis](./docs/feedback-loop-studio-nyquist-splane.png)

### Auto-Tuned Response & Target Code Generation (STM32 HAL C++ / Verilog RTL)
Bilinear (Tustin) discretization targeting STM32F405 `TIM2` 1 kHz interrupt firmware and fixed-point `Q16.16` Verilog RTL modules.

![Auto-Tuned Response and Code Generation](./docs/feedback-loop-studio-codegen-hil.png)

---

## Control Block Library (57 Blocks)

Every block in the library is wired into both the **symbolic polynomial reducer** and the **hybrid time-domain ODE solver**:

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
│   │   ├── BlockLibrarySidebar.tsx      # Searchable 57-block catalog, presets & HIL config
│   │   ├── BottomDockPanel.tsx          # Console, Symbolic TF, WebSerial, Metrics & Codegen
│   │   ├── DiagramCanvas.tsx            # Dot-grid canvas, orthogonal wire router & inspector
│   │   ├── NyquistModal.tsx             # Nyquist L(jω) & S-Plane Pole-Zero modal
│   │   ├── RightInspectorPanel.tsx      # Live Step/Bode scope, sliders & HIL telemetry
│   │   ├── StatusBar.tsx                # Bottom connection, solver latency & zoom bar
│   │   ├── StepBodeCharts.tsx           # High-precision SVG scientific charts
│   │   ├── TopHeaderBar.tsx             # Command bar (Run, AI Assistant, Auto-Tune, Export)
│   │   └── WorkspaceModals.tsx          # Solver settings, quick guide & enlarged plots
│   ├── data/
│   │   └── defaultDiagram.ts            # 57-block catalog & 4 built-in .csd project presets
│   ├── engine/
│   │   ├── controlMath.ts               # Polynomial algebra, Durand-Kerner roots, Bode, Tustin & codegen
│   │   └── graphSolver.ts               # Topological graph compiler, hybrid ODE solver & auto-tuner
│   ├── types/
│   │   └── control.ts                   # Strict TypeScript definitions for blocks, wires & metrics
│   ├── App.tsx                          # IDE state orchestration & WebSerial integration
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
    UI["Fluent UI 2 Canvas & Inspector<br/>(57 Control Blocks + Orthogonal Wires)"]
    COMPILER["Topological Graph Compiler<br/>(src/engine/graphSolver.ts)"]
    SYMBOLIC["Symbolic & Frequency Engine<br/>(Polynomial TF, Durand-Kerner Poles, Bode/Nyquist)"]
    ODE["Hybrid Time-Domain Solver<br/>(RK45 / RK4 / Tustin / Euler + Nonlinear Runtime)"]
    CODEGEN["Target Firmware Generator<br/>(STM32F405 HAL C++ & Q16.16 Verilog RTL)"]
    HIL["WebSerial USB-CDC / STM32 HIL Bridge<br/>(CRC-16/CCITT-FALSE Telemetry Packets)"]
    API["Express Backend (/api/copilot)<br/>(Server-side Gemini API Proxy)"]

    UI -->|Diagram Graph| COMPILER
    COMPILER --> SYMBOLIC
    COMPILER --> ODE
    SYMBOLIC -->|Poles, GM/PM, T(s)| UI
    ODE -->|Step Response & Node Traces| UI
    ODE -->|Live Control Loop Frames| HIL
    COMPILER -->|Tustin Coefficients| CODEGEN
    UI -->|Plant & Target Specs| API
    API -->|Recommended PID Gains| UI
```

### Key Architectural Highlights
- **Topological Graph Compiler (`graphSolver.ts`):** Traverses forward and feedback wire paths starting from source blocks through summing junctions, controllers, nonlinear actuators, and physical plants, computing both exact symbolic $L(s) / T(s)$ polynomials and block-by-block hybrid numerical integration.
- **Zero-Backend Numerical Core (`controlMath.ts`):** Runs polynomial multiplication/addition, 2x2 State-Space-to-Transfer-Function reduction, 2nd-order Padé dead-time approximation, complex Durand-Kerner root finding, gain/phase margin calculation, and Tustin discretization directly on the client.
- **Server-Side AI Proxy (`server.ts`):** Keeps `GEMINI_API_KEY` strictly on the server via `POST /api/copilot`, returning structured PID tuning recommendations using `@google/genai`.
- **Hardware-in-the-Loop & Codegen:** Interfaces with physical serial targets via browser `navigator.serial` (or deterministic internal STM32F405 telemetry loop) and exports ready-to-compile C++ and Q16.16 Verilog HDL.

---

## Tech Stack

| Layer | Technology |
| :--- | :--- |
| **Frontend Framework** | React 19, TypeScript, Vite 8 |
| **Styling & Design System** | Tailwind CSS v4, `@fluentui/react-icons`, Fluent UI 2 Light Theme |
| **Numerical & Control Engine** | Custom TypeScript RK45/RK4/Tustin ODE Solver, Durand-Kerner Root Solver, Padé Approximator |
| **Data Visualization** | Custom High-DPI Vector SVG Step Response, Dual-Axis Bode, Nyquist & S-Plane Charts |
| **Backend & AI Integration** | Node.js, Express 4, `@google/genai` (server-side `/api/copilot` route) |
| **Hardware & Target Export** | Browser WebSerial API (`navigator.serial`), STM32 HAL C++ & Fixed-Point Verilog RTL |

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
