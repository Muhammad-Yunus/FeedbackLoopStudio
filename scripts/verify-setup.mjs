#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const require = createRequire(path.join(ROOT_DIR, 'package.json'));

const args = new Set(process.argv.slice(2));
const stageArg = [...args].find((a) => a.startsWith('--stage='));
const STAGE = stageArg ? stageArg.split('=')[1] : 'full';

let warnings = 0;
let failures = 0;

function stamp() {
  return new Date().toISOString().replace('T', ' ').slice(0, 19);
}

function logInfo(msg) {
  console.log(`[${stamp()}] [INFO ] ${msg}`);
}

function logOk(msg) {
  console.log(`[${stamp()}] [OK   ] ${msg}`);
}

function logWarn(msg) {
  warnings++;
  console.warn(`[${stamp()}] [WARN ] ${msg}`);
}

function logFail(msg) {
  failures++;
  console.error(`[${stamp()}] [FAIL ] ${msg}`);
}

function parseNodeVersion(ver) {
  const clean = ver.replace(/^v/, '').split('-')[0];
  const [maj = 0, min = 0, patch = 0] = clean.split('.').map((n) => Number(n) || 0);
  return { maj, min, patch, raw: clean };
}

function checkNodeAndSystem() {
  logInfo(`Stage="${STAGE}" | Workspace="${ROOT_DIR}"`);
  const v = parseNodeVersion(process.version);
  if (v.maj < 20) {
    logFail(`Node.js ${process.version} is too old. Requires >= 22.18.0 for native "node server.ts".`);
  } else if (v.maj < 22 || (v.maj === 22 && v.min < 18)) {
    logWarn(
      `Node.js ${process.version} detected. "npm run dev" works via tsx, but "npm start" ("node server.ts") requires Node >= 22.18.0.`
    );
  } else {
    logOk(`Node.js ${process.version} supports native TypeScript execution for "node server.ts".`);
  }

  try {
    fs.accessSync(ROOT_DIR, fs.constants.R_OK | fs.constants.W_OK);
    logOk('Workspace directory read/write permissions verified.');
  } catch (err) {
    logFail(`Workspace permission check failed: ${err instanceof Error ? err.message : String(err)}`);
  }
}

function checkDependencies() {
  const pkgPath = path.join(ROOT_DIR, 'package.json');
  if (!fs.existsSync(pkgPath)) {
    logFail('Missing package.json in workspace root.');
    return;
  }

  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  const runtimeDeps = Object.keys(pkg.dependencies ?? {});
  const devDeps = Object.keys(pkg.devDependencies ?? {});

  const missingRuntime = [];
  for (const dep of runtimeDeps) {
    try {
      require.resolve(`${dep}/package.json`);
    } catch {
      try {
        require.resolve(dep);
      } catch {
        missingRuntime.push(dep);
      }
    }
  }

  if (missingRuntime.length > 0) {
    logFail(`Missing critical runtime dependencies: ${missingRuntime.join(', ')}`);
  } else {
    logOk(`All ${runtimeDeps.length} runtime dependencies resolved cleanly in node_modules/.`);
  }

  const missingDev = [];
  for (const dep of devDeps) {
    const pkgDir = path.join(ROOT_DIR, 'node_modules', ...dep.split('/'));
    if (!fs.existsSync(pkgDir)) {
      missingDev.push(dep);
    }
  }

  if (missingDev.length > 0) {
    if (process.env.NODE_ENV === 'production') {
      logWarn(`Dev dependencies omitted in production mode: ${missingDev.join(', ')}`);
    } else {
      logFail(`Missing build/type devDependencies: ${missingDev.join(', ')}`);
    }
  } else {
    logOk(`All ${devDeps.length} dev/build dependencies present in node_modules/.`);
  }
}

function checkCoreFilesAndEnv() {
  const requiredFiles = [
    'index.html',
    'server.ts',
    'tsconfig.json',
    'vite.config.ts',
    'metadata.json',
    '.env.example',
    'src/main.tsx',
    'src/App.tsx',
    'src/index.css',
    'src/assets/images/avatar_engineer_1797262265734.jpg',
  ];

  const missingFiles = requiredFiles.filter((rel) => !fs.existsSync(path.join(ROOT_DIR, rel)));
  if (missingFiles.length > 0) {
    logFail(`Missing required project files: ${missingFiles.join(', ')}`);
  } else {
    logOk(`All ${requiredFiles.length} core source, config, and static asset files verified.`);
  }

  const envPath = path.join(ROOT_DIR, '.env');
  const envExists = fs.existsSync(envPath);
  const envKey = process.env.GEMINI_API_KEY;
  let fileKey = '';
  if (envExists) {
    const raw = fs.readFileSync(envPath, 'utf8');
    const m = raw.match(/^GEMINI_API_KEY\s*=\s*["']?([^"'\r\n]+)["']?/m);
    if (m) fileKey = m[1].trim();
  }
  const activeKey = envKey || fileKey;
  if (!envExists && !envKey) {
    logWarn('.env file not found (AI Co-Pilot will remain disabled until GEMINI_API_KEY is configured; core CAD/ODE/HIL features work offline).');
  } else if (!activeKey || activeKey === 'MY_GEMINI_API_KEY' || activeKey === 'YOUR_GEMINI_API_KEY') {
    logWarn('GEMINI_API_KEY is unset or placeholder (core CAD/ODE/Simulink/STM32 features ready; AI Assistant requires a real key).');
  } else {
    logOk('GEMINI_API_KEY detected and configured.');
  }
}

function checkBuildArtifacts() {
  const distDir = path.join(ROOT_DIR, 'dist');
  const distHtml = path.join(distDir, 'index.html');
  const distAssetsDir = path.join(distDir, 'assets');
  const copiedAvatar = path.join(distDir, 'src/assets/images/avatar_engineer_1797262265734.jpg');

  if (!fs.existsSync(distHtml)) {
    logFail('Production bundle dist/index.html missing. Run "npm run build" first.');
    return false;
  }

  const assetFiles = fs.existsSync(distAssetsDir) ? fs.readdirSync(distAssetsDir) : [];
  const jsBundles = assetFiles.filter((f) => f.endsWith('.js'));
  const cssBundles = assetFiles.filter((f) => f.endsWith('.css'));

  if (jsBundles.length === 0 || cssBundles.length === 0) {
    logFail(`Incomplete dist/assets output (js=${jsBundles.length}, css=${cssBundles.length}).`);
    return false;
  }

  if (!fs.existsSync(copiedAvatar)) {
    logFail('dist/src/assets/images/avatar_engineer_1797262265734.jpg missing (vite closeBundle asset copy failed).');
    return false;
  }

  logOk(
    `Production bundle verified: dist/index.html + ${jsBundles.length} JS + ${cssBundles.length} CSS + unbundled src/assets/.`
  );
  return true;
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 3099;
      srv.close(() => resolve(port));
    });
  });
}

async function probeLiveServer() {
  const port = await getFreePort();
  logInfo(`Starting production smoke server on http://127.0.0.1:${port} ...`);

  const child = spawn(process.execPath, ['server.ts'], {
    cwd: ROOT_DIR,
    env: {
      ...process.env,
      NODE_ENV: 'production',
      PORT: String(port),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let stdoutBuf = '';
  let stderrBuf = '';
  child.stdout.on('data', (d) => {
    stdoutBuf += d.toString();
  });
  child.stderr.on('data', (d) => {
    stderrBuf += d.toString();
  });

  const killChild = () => {
    if (!child.killed) {
      child.kill('SIGTERM');
      setTimeout(() => {
        if (!child.killed) {
          try {
            child.kill('SIGKILL');
          } catch {
            // already exited
          }
        }
      }, 1500).unref();
    }
  };

  try {
    let healthy = false;
    let healthJson = null;
    for (let i = 0; i < 40; i++) {
      if (child.exitCode !== null) {
        logFail(`Server exited prematurely with code ${child.exitCode}. stderr=${stderrBuf.trim()}`);
        return;
      }
      try {
        const res = await fetch(`http://127.0.0.1:${port}/api/health`);
        if (res.ok) {
          healthJson = await res.json();
          if (healthJson && healthJson.ready === true) {
            healthy = true;
            break;
          }
        }
      } catch {
        // retry until listening
      }
      await new Promise((r) => setTimeout(r, 200));
    }

    if (!healthy) {
      logFail(
        `Server health probe timed out on port ${port}. stdout=${stdoutBuf.trim()} stderr=${stderrBuf.trim()}`
      );
      return;
    }
    logOk(
      `/api/health returned HTTP 200 ready=true (mode=${healthJson.mode}, distReady=${healthJson.checks?.distBundle}, assetsReady=${healthJson.checks?.staticAssets}).`
    );

    const htmlRes = await fetch(`http://127.0.0.1:${port}/`);
    const html = await htmlRes.text();
    if (!htmlRes.ok || !html.includes('<div id="root"></div>')) {
      logFail(`Root SPA "/" check failed (status=${htmlRes.status}).`);
      return;
    }
    logOk('Root SPA "/" returned HTTP 200 with valid index.html shell.');

    const assetRes = await fetch(
      `http://127.0.0.1:${port}/src/assets/images/avatar_engineer_1797262265734.jpg`
    );
    if (!assetRes.ok) {
      logFail(`Static asset probe failed (status=${assetRes.status}).`);
      return;
    }
    logOk('Static asset endpoint returned HTTP 200.');
  } finally {
    killChild();
  }
}

async function main() {
  checkNodeAndSystem();
  checkDependencies();
  checkCoreFilesAndEnv();

  if (STAGE === 'build' || STAGE === 'full') {
    const built = checkBuildArtifacts();
    if (STAGE === 'full' && built && failures === 0) {
      await probeLiveServer();
    }
  }

  console.log('');
  if (failures > 0) {
    logFail(`Verification FAILED (${failures} error(s), ${warnings} warning(s)).`);
    process.exit(1);
  }
  logOk(`Verification PASSED (${warnings} warning(s)). Application environment is READY.`);
}

main().catch((err) => {
  logFail(`Unhandled verification error: ${err instanceof Error ? err.stack || err.message : String(err)}`);
  process.exit(1);
});
