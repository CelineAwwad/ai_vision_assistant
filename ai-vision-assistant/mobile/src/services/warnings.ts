export type Warning = { text: string; at: number; announce: boolean };
type Announced = { text: string; at: number };

// Refresh visibility independently of the spoken-alert cooldown. Only call for
// completed checks: a busy/failed check cannot establish that a hazard disappeared.
export function advanceWarning(text: string, ageMs: number, now: number, last: Announced):
  { warning: Warning | null; lastAnnounced: Announced } | null {
  if (!Number.isFinite(ageMs) || ageMs < 0 || ageMs >= 10000) return null;
  if (!text) return { warning: null, lastAnnounced: last };
  const announce = text !== last.text || now - last.at >= 20000;
  return { warning: { text, at: now - ageMs, announce },
    lastAnnounced: announce ? { text, at: now } : last };
}
