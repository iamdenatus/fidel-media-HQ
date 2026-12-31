import { describe, expect, it } from 'vitest';
import { editorialIssues, normalizePlan, placeSection, unwritten, weakEnds, scriptWords, unspoken } from '../shared/longform';
import { drawn, normalizeData, type Scene } from '../shared/types';
import { checkQuality } from '../shared/quality';
import { problemSections } from '../server/longform';
import { bitrate } from '../src/video';

const raw = { question: 'Why?', sections: ['Intro', 'How', 'Limits', 'End'].map(title => ({ title, goal: title, refs: ['F1', 'F99'], points: [title] })) };
const scene = (narration: string, section?: number): Scene => ({ heading: 'h', narration, visual: 'v', section });

describe('long-form planning', () => {
  it('sizes the script from the chosen length and drops unknown evidence ids', () => {
    const p = normalizePlan(raw, 'standard', 40, new Set(['F1']));
    expect(p.targetWords).toBe(1120);
    expect(p.sections.map(s => s.role)).toEqual(['introduction', 'body', 'body', 'conclusion']);
    expect(p.sections[1].refs).toEqual(['F1']);
    expect(p.sections.reduce((n, s) => n + s.words, 0)).toBeGreaterThan(1050);
  });
  it('does not stretch thin evidence to the requested length', () => {
    expect(normalizePlan(raw, 'documentary', 5, new Set()).targetWords).toBe(550);
  });
  it('keeps section order when one is written or rewritten', () => {
    let s = placeSection([], 0, [scene('a')]);
    s = placeSection(s, 2, [scene('c')]);
    s = placeSection(s, 1, [scene('b'), scene('b2')]);
    s = placeSection(s, 1, [scene('B')]);
    expect(s.map(x => x.narration)).toEqual(['a', 'B', 'c']);
  });
  it('survives storage', () => {
    const data = normalizeData({ scenes: [{ narration: 'x', section: 0, visualType: 'diagram', points: ['a', 'b'] }], plan: normalizePlan(raw, 'short', 10, new Set()) });
    expect(data.scenes[0].section).toBe(0);
    expect(drawn(data.scenes[0])).toBe(true);
    expect(unwritten(data)).toEqual([1, 2, 3]);
    expect(scriptWords(data)).toBe(1);
  });
});

describe('editorial checks', () => {
  const data = (...n: string[]) => normalizeData({ scenes: n.map(narration => ({ narration })) });
  it('rejects stock openings and sign-offs', () => {
    const found = editorialIssues(data('Leo tutazungumzia Obsidian.', 'Asante kwa kutazama.'));
    expect(found.join()).toMatch(/Scene 1: the opening/);
    expect(found.join()).toMatch(/Scene 2: the video ends/);
  });
  it('accepts a specific opening and ending', () => {
    expect(editorialIssues(data('Mwanafunzi ana notes mia na hapati wazo moja.', 'Link moja leo ni mwanzo wa mtandao wako.'))).toEqual([]);
  });
  it('finds repeated sentences', () => {
    const line = 'Obsidian huhifadhi kila note kama faili la maandishi.';
    expect(editorialIssues(data(line, line)).join()).toMatch(/repeats a sentence/);
  });
  it('blocks a planned script that is unfinished or unreviewed', () => {
    const d = data('Mwanafunzi ana notes mia na hapati wazo moja.');
    d.plan = normalizePlan(raw, 'short', 10, new Set());
    d.scenes[0].section = 0;
    const b = checkQuality({ agent: 'tech', format: 'youtube', language: 'sw', title: 't', data: d, claims: [], sources: [], others: [] }).blockers.join(' ');
    expect(b).toMatch(/3 planned section/);
    expect(b).toMatch(/editorial review has not run/);
  });
  it('turns a weak ending into a problem the writer can act on', () => {
    const d = data('a', 'b');
    d.review = { by: 'x', issues: [], scores: { explanation: 80, engagement: 80, originality: 80, conclusion: 30 } };
    expect(weakEnds(d)[0]).toMatch(/^Scene 2:.*conclusion/);
  });
  it('sends each problem to its section and leaves hand-added scenes to the editor', () => {
    const scenes = [scene('alpha beta', 0), scene('gamma delta', 1), scene('by hand')];
    const r = problemSections(['Scene 2 makes a claim', 'Wrong. Sentence: "alpha beta"', 'Scene 3 bad', 'The caption is wrong'], scenes);
    expect([...r.bySection.keys()].sort()).toEqual([0, 1]);
    expect(r.rest).toEqual(['The caption is wrong']);
  });
  it('lowers the bit rate as videos get longer', () => {
    expect(bitrate(60)).toBeGreaterThan(bitrate(480));
    expect(bitrate(900) * 900 / 8).toBeLessThan(400e6);
  });
});

describe('spoken text', () => {
  it('drops evidence ids but keeps other brackets', () => {
    expect(unspoken('Ni ndiyo (C2). Sawa [T1, T5] kabisa (kwa mfano).')).toBe('Ni ndiyo. Sawa kabisa (kwa mfano).');
  });
});
