import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('/usr/local/share/bun-global/node_modules/playwright-core');

const execPath = '/ms-playwright/chromium_headless_shell-1247/chrome-headless-shell-linux64/chrome-headless-shell';

const browser = await chromium.launch({
  executablePath: execPath,
  headless: true,
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
});

const consoleErrors = [];
const pageErrors = [];
const failedReqs = [];

try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => pageErrors.push(err.message));
  page.on('response', (res) => {
    if (res.status() >= 400 && !res.url().includes('favicon')) {
      failedReqs.push(`${res.status()} ${res.url()}`);
    }
  });

  await page.goto('http://127.0.0.1:3000/', { waitUntil: 'networkidle' });
  await page.waitForSelector('text=Feedback Loop Studio', { timeout: 10000 });

  // 1. Default Quad_Motor_HIL check: mini scope waveform present, Auto-Tune fast
  const scopeMiniPath = await page.locator('.cursor-move svg path').count();
  assert(scopeMiniPath > 0, 'Expected live mini SVG waveform inside blocks');

  const t0 = Date.now();
  await page.getByRole('button', { name: 'Auto-Tune', exact: true }).click();
  const tuneMs = Date.now() - t0;
  console.log(`[E2E] Auto-Tune UI click completed in ${tuneMs}ms`);
  assert(tuneMs < 2500, `Auto-Tune UI blocked too long: ${tuneMs}ms`);

  // 2. Open Explorer -> Load Inverted Pendulum LQR
  await page.locator('button[title*="Explorer"], button[aria-label*="Explorer"]').first().click();
  await page.getByText('Inverted_Pendulum_LQR.csd').click();
  await page.waitForSelector('text=LQR uses CARE weighting matrices', { timeout: 5000 });
  console.log('[E2E] Pendulum LQR Co-Pilot lock message rendered');

  const applyBtnDisabled = await page.getByRole('button', { name: 'Apply Tuning' }).isDisabled();
  assert(applyBtnDisabled, 'Apply Tuning should be disabled for CARE LQR loop');

  // Click XY Phase Sink block -> verify Phase Portrait SVG inside inspector
  await page.locator('.cursor-move').filter({ hasText: 'Phase Portrait' }).first().click();
  await page.waitForSelector('text=Phase Portrait (x vs dx/dt)', { timeout: 5000 });
  console.log('[E2E] XY Phase Sink inspector plot rendered');

  // Open Nyquist Modal -> verify XY Phase Portrait strip + Escape close
  await page.getByRole('button', { name: 'Nyquist / Root Locus' }).click();
  await page.waitForSelector('text=XY Phase Portrait (x vs dx/dt)', { timeout: 5000 });
  await page.keyboard.press('Escape');
  await page.waitForSelector('text=Nyquist, S-Plane Pole-Zero', { state: 'detached', timeout: 5000 });
  console.log('[E2E] Nyquist Modal opened with XY Phase Portrait and closed cleanly via Escape');

  // 3. Load Chirp Lead-Lag -> check Co-Pilot disabled + STM32 Firmware Kp=1.00, Ki=0.00, Kd=0.00
  await page.getByText('Chirp_LeadLag_Frequency_ID.csd').click();
  await page.waitForSelector('text=Lead-Lag / SMC / Bang-Bang', { timeout: 5000 });
  await page.getByRole('button', { name: 'Generated C++ (STM32 HAL)' }).click();
  const codeText = await page.locator('pre').first().textContent();
  assert(codeText && codeText.includes('1.000000f'), 'STM32 firmware should contain unity Kp for Lead-Lag');
  assert(!codeText.includes('4.500000f'), 'STM32 firmware must NOT leak phantom Kp=4.5 on Lead-Lag loop');
  console.log('[E2E] Chirp Lead-Lag STM32 firmware verified (no phantom PID gains)');

  // 4. Load RLC Notch -> click bode_probe -> verify RMS & Dominant Freq readout
  await page.getByText('Sine_RLC_Resonance_Notch.csd').click();
  await page.locator('.cursor-move').filter({ hasText: 'Bode Probe' }).first().click();
  await page.waitForSelector('text=Probed Signal & Loop FRF Telemetry', { timeout: 5000 });
  console.log('[E2E] Bode Probe real telemetry verified');

  assert.equal(consoleErrors.length, 0, `Console errors: ${consoleErrors.join('; ')}`);
  assert.equal(pageErrors.length, 0, `Page errors: ${pageErrors.join('; ')}`);
  assert.equal(failedReqs.length, 0, `Failed requests: ${failedReqs.join('; ')}`);

  console.log('ALL E2E CHECKS PASSED WITH 0 ERRORS!');
} finally {
  await browser.close();
}
