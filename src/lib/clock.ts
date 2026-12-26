import { readFileSync } from 'node:fs';

/**
 * "Now" for the payout schedule. Real time, except in a simulation (never on the live site unless ALLOW_SIM_CLOCK=1):
 *  - SIM_CLOCK_FILE=<path>: the file holds either a fixed simulated time (ISO text or epoch ms: manual clock, stands still until edited)
 *    or JSON {anchor, realStart, scale} (automatic clock that can be started / re-anchored while the server runs);
 *  - SIM_TIME_SCALE=3600 + SIM_TIME_ANCHOR=<ISO> + SIM_REAL_START=<epoch ms>: automatic clock, 1 real second = 3600 / 3600 = 1 simulated hour.
 */
export function appNow(): Date {
  if (process.env.NODE_ENV !== 'production' || process.env.ALLOW_SIM_CLOCK === '1') {
    const file = process.env.SIM_CLOCK_FILE;
    if (file) {
      try {
        const text = readFileSync(file, 'utf8').trim();
        if (text.startsWith('{')) { // automatic: {"anchor": ISO, "realStart": epoch ms, "scale": 3600}
          const c = JSON.parse(text);
          return new Date(Date.parse(c.anchor) + (Date.now() - Number(c.realStart)) * Number(c.scale));
        }
        const ms = /^\d+$/.test(text) ? Number(text) : Date.parse(text);
        if (Number.isFinite(ms)) return new Date(ms);
      } catch { /* fall through to real time */ }
    }
    const scale = Number(process.env.SIM_TIME_SCALE), anchor = Date.parse(process.env.SIM_TIME_ANCHOR || ''), start = Number(process.env.SIM_REAL_START);
    if (scale > 0 && Number.isFinite(anchor) && Number.isFinite(start)) return new Date(anchor + (Date.now() - start) * scale);
  }
  return new Date();
}
