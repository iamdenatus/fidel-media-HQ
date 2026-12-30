/** Picks publishing times. All clock times are East Africa Time (UTC+3, no daylight saving). */
export type Platform = 'youtube' | 'instagram' | 'linkedin';
export type Basis = 'estimate' | 'measured';
export interface PlanContent { id: string; format: string; platform: Platform }
export interface PlanItem { platform: string; publish_at: string }
export interface History { platform: string; published_at: string; views: number; recorded_on: string }
export interface Planned { content_id: string; platform: Platform; publish_at: string; basis: Basis }

/** Starting estimates, not measured data: [weekday (0 = Sunday), "HH:MM"]. */
export const ESTIMATES: Record<string, [number, string][]> = {
  youtube: [[6, '11:00'], [3, '19:00']],
  short: [[2, '19:00'], [4, '19:00'], [0, '19:00']],
  reel: [[1, '13:00'], [3, '13:00'], [5, '13:00']],
  carousel: [[2, '12:00'], [6, '12:00']],
  linkedin: [[2, '08:30'], [4, '08:30']],
};
const EAT = 3 * 3600000, DAY = 86400000, GAP = 3 * 3600000, PER_DAY = 2;
const local = (ms: number) => new Date(ms + EAT);
const dayOf = (ms: number) => local(ms).toISOString().slice(0, 10);
const median = (v: number[]) => { const s = [...v].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

export const viewsPerDay = (h: History) => h.views / Math.max(1, (Date.parse(h.recorded_on + 'T23:59:59+03:00') - Date.parse(h.published_at)) / DAY);

/** Best measured [weekday, time] slots for a platform. Empty until there is enough real data. */
export function measuredSlots(history: History[], platform: string): { slot: [number, string]; score: number; posts: number }[] {
  const mine = history.filter(h => h.platform === platform);
  if (mine.length < 8) return [];
  const buckets = new Map<string, number[]>();
  for (const h of mine) {
    const d = local(Date.parse(h.published_at));
    const key = `${d.getUTCDay()} ${String(d.getUTCHours()).padStart(2, '0')}:00`;
    buckets.set(key, [...(buckets.get(key) ?? []), viewsPerDay(h)]);
  }
  return [...buckets].filter(([, v]) => v.length >= 3)
    .map(([k, v]) => ({ slot: [Number(k[0]), k.slice(2)] as [number, string], score: median(v), posts: v.length }))
    .sort((a, b) => b.score - a.score).slice(0, 3);
}

export function plan(content: PlanContent[], items: PlanItem[], history: History[], now: number): Planned[] {
  const taken = items.map(i => ({ platform: i.platform, at: Date.parse(i.publish_at) }));
  const out: Planned[] = [];
  for (const c of content) {
    const measured = measuredSlots(history, c.platform);
    const basis: Basis = measured.length ? 'measured' : 'estimate';
    const slots = measured.length ? measured.map(m => m.slot) : ESTIMATES[c.format] ?? ESTIMATES[c.platform];
    const today = Date.parse(dayOf(now));
    search: for (let d = 0; d < 60; d++) {
      const date = new Date(today + d * DAY);
      for (const [weekday, time] of slots) {
        if (date.getUTCDay() !== weekday) continue;
        const at = Date.parse(`${date.toISOString().slice(0, 10)}T${time}:00+03:00`);
        if (at < now + 2 * 3600000) continue; // leave time to review
        const sameDay = taken.filter(t => dayOf(t.at) === dayOf(at));
        if (sameDay.length >= PER_DAY || sameDay.some(t => t.platform === c.platform || Math.abs(t.at - at) < GAP)) continue;
        taken.push({ platform: c.platform, at });
        out.push({ content_id: c.id, platform: c.platform, publish_at: new Date(at).toISOString(), basis });
        break search;
      }
    }
  }
  return out;
}

/** An .ics file with alarms: phone calendar reminders that work without any browser permission. */
export function toIcs(items: { id: string; publish_at: string; title: string; platform: string }[]): string {
  const stamp = (ms: number) => new Date(ms).toISOString().replace(/[-:]/g, '').slice(0, 15) + 'Z';
  const text = (s: string) => s.replace(/[\\;,]/g, '\\$&').replace(/\n/g, ' ');
  const alarm = (trigger: string, what: string) => ['BEGIN:VALARM', 'ACTION:DISPLAY', `TRIGGER:${trigger}`, `DESCRIPTION:${what}`, 'END:VALARM'];
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//FIDEL MEDIA HQ//EN', ...items.flatMap(i => {
    const at = Date.parse(i.publish_at), what = text(`Publish on ${i.platform}: ${i.title}`);
    return ['BEGIN:VEVENT', `UID:${i.id}@fidel-media-hq`, `DTSTAMP:${stamp(at)}`, `DTSTART:${stamp(at)}`, `DTEND:${stamp(at + 900000)}`, `SUMMARY:${what}`,
      ...alarm('-PT30M', what), ...alarm('PT0M', what), 'END:VEVENT'];
  }), 'END:VCALENDAR', ''].join('\r\n');
}
