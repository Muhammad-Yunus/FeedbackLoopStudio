import type { HilSerialPacket } from '../types/control';
import { computeCrc16 } from './controlMath';

export const HIL_MSG_TELEMETRY = 0x01;
export const HIL_MSG_COMMAND = 0x02;

export const TELEMETRY_RAW_LEN = 27;
export const COMMAND_RAW_LEN = 24;

export function computeCrc16Number(data: Uint8Array, length = data.length): number {
  let crc = 0xffff;
  for (let i = 0; i < length; i++) {
    crc ^= (data[i] & 0xff) << 8;
    for (let b = 0; b < 8; b++) {
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc & 0xffff;
}

export function formatCrcHex(crc: number): string {
  return `0x${(crc & 0xffff).toString(16).toUpperCase().padStart(4, '0')}`;
}

/**
 * Consistent Overhead Byte Stuffing (COBS) encoder with trailing 0x00 frame delimiter.
 * Guarantees 0x00 never appears inside encoded payload so USB-CDC / UART frames always sync cleanly.
 */
export function cobsEncode(input: Uint8Array): Uint8Array {
  const out = new Uint8Array(input.length + Math.ceil(input.length / 254) + 2);
  let readIdx = 0;
  let writeIdx = 1;
  let codeIdx = 0;
  let code = 1;

  while (readIdx < input.length) {
    const byte = input[readIdx++];
    if (byte === 0) {
      out[codeIdx] = code;
      codeIdx = writeIdx++;
      code = 1;
    } else {
      out[writeIdx++] = byte;
      code++;
      if (code === 0xff) {
        out[codeIdx] = code;
        codeIdx = writeIdx++;
        code = 1;
      }
    }
  }

  out[codeIdx] = code;
  out[writeIdx++] = 0x00; // packet delimiter
  return out.subarray(0, writeIdx);
}

/**
 * Decodes a single COBS frame (without trailing 0x00 delimiter).
 */
export function cobsDecode(encoded: Uint8Array): Uint8Array | null {
  if (encoded.length === 0) return null;
  const out: number[] = [];
  let idx = 0;

  while (idx < encoded.length) {
    const code = encoded[idx++];
    if (code === 0) return null;
    for (let i = 1; i < code; i++) {
      if (idx >= encoded.length) return null;
      const b = encoded[idx++];
      if (b === 0) return null;
      out.push(b);
    }
    if (code < 0xff && idx < encoded.length) {
      out.push(0);
    }
  }

  return new Uint8Array(out);
}

export interface HilTelemetryPayload {
  seq: number;
  tSec: number;
  error: number;
  u: number;
  y: number;
  pwmPct: number;
  adcVolts: number;
  jitterUs: number;
}

export interface HilCommandPayload {
  setpoint: number;
  kp: number;
  ki: number;
  kd: number;
  ffGain: number;
  runEnable: boolean;
  resetIntegrator?: boolean;
}

/**
 * Encodes a Host -> STM32 setpoint + live gains frame (COBS + CRC-16/CCITT-FALSE).
 */
export function encodeHilCommandFrame(cmd: HilCommandPayload): Uint8Array {
  const raw = new Uint8Array(COMMAND_RAW_LEN);
  const view = new DataView(raw.buffer);
  raw[0] = HIL_MSG_COMMAND;
  view.setFloat32(1, cmd.setpoint, true);
  view.setFloat32(5, cmd.kp, true);
  view.setFloat32(9, cmd.ki, true);
  view.setFloat32(13, cmd.kd, true);
  view.setFloat32(17, cmd.ffGain, true);
  raw[21] = (cmd.runEnable ? 0x01 : 0x00) | (cmd.resetIntegrator ? 0x02 : 0x00);
  const crc = computeCrc16Number(raw, 22);
  view.setUint16(22, crc, true);
  return cobsEncode(raw);
}

/**
 * Encodes a STM32 -> Host telemetry frame (COBS + CRC-16/CCITT-FALSE),
 * identical to the STM32 HAL C++17 firmware transmitter.
 */
export function encodeHilTelemetryFrame(pkt: HilTelemetryPayload): Uint8Array {
  const raw = new Uint8Array(TELEMETRY_RAW_LEN);
  const view = new DataView(raw.buffer);
  raw[0] = HIL_MSG_TELEMETRY;
  view.setUint16(1, pkt.seq & 0xffff, true);
  view.setUint32(3, Math.max(0, Math.round(pkt.tSec * 1000)) >>> 0, true);
  view.setFloat32(7, pkt.error, true);
  view.setFloat32(11, pkt.u, true);
  view.setFloat32(15, pkt.y, true);
  view.setUint16(19, Math.max(0, Math.min(1000, Math.round(pkt.pwmPct * 10))), true);
  view.setUint16(21, Math.max(0, Math.min(3300, Math.round(pkt.adcVolts * 1000))), true);
  view.setUint16(23, Math.max(0, Math.min(65535, Math.round(pkt.jitterUs))), true);
  const crc = computeCrc16Number(raw, 25);
  view.setUint16(25, crc, true);
  return cobsEncode(raw);
}

function nowStamp(): string {
  const d = new Date();
  return `${d.getHours().toString().padStart(2, '0')}:${d.getMinutes().toString().padStart(2, '0')}:${d.getSeconds().toString().padStart(2, '0')}.${d.getMilliseconds().toString().padStart(3, '0')}`;
}

/**
 * Decodes a single COBS-unframed telemetry buffer (27 bytes) and checks CRC-16/CCITT-FALSE.
 */
export function parseRawTelemetryFrame(raw: Uint8Array): {
  packet: HilSerialPacket | null;
  crcValid: boolean;
} {
  if (raw.length !== TELEMETRY_RAW_LEN || raw[0] !== HIL_MSG_TELEMETRY) {
    return { packet: null, crcValid: false };
  }
  const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const expectedCrc = computeCrc16Number(raw, 25);
  const wireCrc = view.getUint16(25, true);
  if (expectedCrc !== wireCrc) {
    return { packet: null, crcValid: false };
  }

  const seq = view.getUint16(1, true);
  const tMs = view.getUint32(3, true);
  const error = view.getFloat32(7, true);
  const u = view.getFloat32(11, true);
  const y = view.getFloat32(15, true);
  const pwmPct = view.getUint16(19, true) / 10;
  const adcVolts = view.getUint16(21, true) / 1000;
  const jitterUs = view.getUint16(23, true);

  if (!Number.isFinite(error) || !Number.isFinite(u) || !Number.isFinite(y)) {
    return { packet: null, crcValid: false };
  }

  return {
    crcValid: true,
    packet: {
      id: `hil-${Date.now()}-${seq}-${Math.random().toString(36).slice(2, 5)}`,
      timestamp: nowStamp(),
      seq,
      t: tMs / 1000,
      error,
      u,
      y,
      pwmPct,
      adcVolts,
      jitterUs,
      crcHex: computeCrc16(Array.from(raw.subarray(0, 25))),
    },
  };
}

/**
 * Incremental USB-CDC / UART stream deframer.
 * Splits on 0x00 COBS delimiters and verifies CRC-16/CCITT-FALSE on every packet.
 */
export function drainHilRxStream(
  prevBuffer: Uint8Array,
  incomingChunk: Uint8Array
): {
  packets: HilSerialPacket[];
  remaining: Uint8Array;
  crcErrors: number;
} {
  const combined = new Uint8Array(prevBuffer.length + incomingChunk.length);
  combined.set(prevBuffer, 0);
  combined.set(incomingChunk, prevBuffer.length);

  const packets: HilSerialPacket[] = [];
  let crcErrors = 0;
  let frameStart = 0;

  for (let i = 0; i < combined.length; i++) {
    if (combined[i] === 0x00) {
      const encoded = combined.subarray(frameStart, i);
      frameStart = i + 1;
      if (encoded.length === 0) continue;

      const decoded = cobsDecode(encoded);
      if (!decoded) {
        crcErrors++;
        continue;
      }
      const { packet, crcValid } = parseRawTelemetryFrame(decoded);
      if (packet && crcValid) {
        packets.push(packet);
      } else {
        crcErrors++;
      }
    }
  }

  const remaining =
    frameStart < combined.length
      ? combined.slice(Math.max(frameStart, combined.length - 512))
      : new Uint8Array(0);

  return { packets, remaining, crcErrors };
}
