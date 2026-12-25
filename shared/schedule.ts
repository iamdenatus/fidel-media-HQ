export interface Slot { id: string; agent: 'tech' | 'spatial'; weekday: number; at_time: string; label: string; platforms: string[]; every_weeks: number; starts_on: string; active: boolean }

export const ymd = (d: Date) => d.toISOString().slice(0, 10);
const DAY = 86400000;

/** Occurrences between two calendar dates (inclusive). Dates are plain calendar days in Tanzania time. */
export function occurrences(slots: Slot[], from: string, to: string): { date: string; slot: Slot }[] {
  const out: { date: string; slot: Slot }[] = [];
  for (let t = Date.parse(from); t <= Date.parse(to); t += DAY) {
    const d = new Date(t);
    for (const s of slots) {
      if (!s.active || s.weekday !== d.getUTCDay()) continue;
      const start = Date.parse(s.starts_on);
      // first matching weekday on or after starts_on
      const first = start + ((s.weekday - new Date(start).getUTCDay() + 7) % 7) * DAY;
      if (t < first) continue;
      if (Math.round((t - first) / (7 * DAY)) % s.every_weeks) continue;
      out.push({ date: ymd(d), slot: s });
    }
  }
  return out.sort((a, b) => (a.date + a.slot.at_time).localeCompare(b.date + b.slot.at_time));
}

/** East Africa Time is UTC+3 all year. */
export const eatToIso = (local: string) => new Date(local + ':00+03:00').toISOString();
export const isoToEat = (iso: string) => new Date(Date.parse(iso) + 3 * 3600000).toISOString().slice(0, 16);
export const todayEat = () => isoToEat(new Date().toISOString()).slice(0, 10);
