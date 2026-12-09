// apps/health-heartbeat.mjs: when stp-health last finished a pass, for the watchdog on another host
// (scripts/watchdog/watchdog.mjs, owner 09.12: "shout in Telegram as soon as something breaks"). stp-health writes one
// small file at the end of every pass (scripts/stocks/health-check.mjs writeHeartbeat); the site serves its time and
// its age, and nothing else: no check, no count, no key. A host that is silent is seen from outside by this going old.
import fs from 'node:fs'

/** A heartbeat file larger than this is not ours: it is not read. */
export const HEARTBEAT_MAX_BYTES = 512

/** { health_at, age_s }: the time of the last finished pass and its age at `now`, or both null when there is none. */
export function heartbeatAnswer (file, now) {
  const none = { health_at: null, age_s: null }
  if (!file) return none
  let t = NaN
  try {
    if (fs.statSync(file).size > HEARTBEAT_MAX_BYTES) return none
    const j = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (j && typeof j.at === 'string') t = Date.parse(j.at)
  } catch (_) { return none }
  if (!Number.isFinite(t)) return none
  return { health_at: new Date(t).toISOString(), age_s: Math.max(0, Math.round((now - t) / 1000)) }
}
