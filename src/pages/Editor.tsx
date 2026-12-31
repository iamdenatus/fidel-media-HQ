import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, q, supabase, useLoad } from '../lib';
import { STATUS_LABEL, evidenceItems, openIssues } from '../../shared/grounding';
import { kindLabel } from '../../shared/sources';
import { FORMATS, type FormatId } from '../../shared/agents';
import { normalizeData, type ContentData, type Scene } from '../../shared/types';
import { checkQuality, spokenText, type Quality } from '../../shared/quality';
import { auditClaims } from '../../shared/evidence';
import { testedMedia } from '../../shared/investigation';
import { AgentTag, Badge, Button, Card, Field, Loading, Page, Problem, useAction } from '../ui';

export async function loadContent(id: string) {
  const content = await q<any>(supabase.from('content').select('*').eq('id', id).single());
  const research = content.research_id ? await q<any>(supabase.from('research').select('*').eq('id', content.research_id).single()) : null;
  const sources = research ? await q<any[]>(supabase.from('sources').select('*').eq('research_id', research.id)) : [];
  const corrections = await q<any[]>(supabase.from('corrections').select('*').eq('content_id', id).order('created_at'));
  const others = await q<any[]>(supabase.from('content').select('data').eq('agent', content.agent).neq('id', id).limit(50));
  return { content: { ...content, data: normalizeData(content.data) }, research, sources, corrections, others: others.map(o => spokenText(normalizeData(o.data))) };
}

export default function Editor() {
  const { id } = useParams();
  const { data, error, reload } = useLoad(() => loadContent(id!), [id]);
  if (error) return <Problem error={error} />;
  if (!data) return <Loading />;
  return <Form key={data.content.updated_at + data.corrections.length} {...data} reload={reload} />;
}

function Form({ content, research, sources, corrections, others, reload }: Awaited<ReturnType<typeof loadContent>> & { reload: () => Promise<void> }) {
  const nav = useNavigate();
  const [title, setTitle] = useState<string>(content.title);
  const [format, setFormat] = useState<FormatId>(content.format);
  const [d, setD] = useState<ContentData>(content.data);
  const [note, setNote] = useState('');
  const { busy, run, feedback } = useAction();
  const locked = content.status === 'published';
  const dirty = title !== content.title || format !== content.format || JSON.stringify(d) !== JSON.stringify(content.data);
  const quality: Quality = checkQuality({
    agent: content.agent, format, language: content.language, title, data: d, sources,
    claims: research ? auditClaims(research.claims, sources) : [], others, testedMedia: testedMedia(research?.investigation), investigation: research?.investigation,
  });
  const set = (patch: Partial<ContentData>) => setD({ ...d, ...patch });
  const scene = (i: number, patch: Partial<Scene>) => set({ scenes: d.scenes.map((s, k) => (k === i ? { ...s, ...patch } : s)) });
  const slide = (i: number, patch: Partial<{ title: string; body: string }>) => set({ carousel: d.carousel.map((s, k) => (k === i ? { ...s, ...patch } : s)) });
  const update = (patch: object) => q(supabase.from('content').update(patch).eq('id', content.id));
  const save = () => update({ title, format, platform: FORMATS[format].platform, data: d, quality });
  const items = evidenceItems(research ? auditClaims(research.claims, sources) : [], research?.investigation);
  const issues = openIssues(d);
  const checkable = !!research && ['draft', 'pending'].includes(content.status);
  const act = (name: string, fn: () => Promise<unknown>) => run(name, async () => { await fn(); await reload(); });

  return (
    <Page title={title || 'Untitled'} actions={<>
      <Badge tone={['approved', 'scheduled', 'published'].includes(content.status) ? 'good' : 'plain'}>{content.status}</Badge>
      {!locked && <Button disabled={!dirty || !!busy} onClick={() => act('s', save)}>Save</Button>}
      {content.status === 'draft' && <Button variant="quiet" disabled={dirty || !!busy} onClick={() => act('p', () => update({ status: 'pending', quality }))}>Send for approval</Button>}
      {(content.status === 'pending' || content.status === 'draft') && <Button variant="quiet" disabled={dirty || !!busy || quality.blockers.length > 0} onClick={() => act('a', () => update({ status: 'approved', quality }))}>Approve</Button>}
      {content.status === 'pending' && <Button variant="quiet" disabled={!!busy} onClick={() => act('rj', () => update({ status: 'draft' }))}>Return to draft</Button>}
      <Link className="border border-line bg-white rounded px-3 py-1.5 text-sm" to={`/video/${content.id}`}>Video & images</Link>
    </>}>
      <div className="flex gap-3 text-sm"><AgentTag agent={content.agent} /><span className="text-muted">{content.series}. {content.ai_provider ? `Drafted by ${content.ai_provider}` : 'Written or templated without AI'}.</span></div>
      {feedback}
      {dirty && ['approved', 'scheduled'].includes(content.status) && <Problem error="Saving changes will return this item to draft, so it needs approval again." />}
      <div className="grid lg:grid-cols-[1fr_300px] gap-4 items-start">
        <fieldset disabled={locked} className="space-y-4 min-w-0">
          <Card>
            <div className="grid sm:grid-cols-[1fr_220px] gap-3">
              <Field label="Title"><input value={title} maxLength={300} onChange={e => setTitle(e.target.value)} /></Field>
              <Field label="Format"><select value={format} onChange={e => setFormat(e.target.value as FormatId)}>{Object.entries(FORMATS).map(([k, f]) => <option key={k} value={k}>{f.label}</option>)}</select></Field>
            </div>
            {d.titles.length > 1 && <div className="mt-2 flex flex-wrap gap-1">{d.titles.map(t => <Button key={t} variant="quiet" onClick={() => setTitle(t)}>{t}</Button>)}</div>}
          </Card>
          <Card title="Why this is worth making">
            <Field label="What the audience will learn or solve"><input value={d.value ?? ''} onChange={e => set({ value: e.target.value })} /></Field>
          </Card>
          <Card title="Script and scene plan">
            {d.scenes.map((s, i) => (
              <div key={i} className="border-b border-line pb-3 mb-3 grid gap-2">
                <div className="flex gap-2"><input aria-label={`Scene ${i + 1} heading`} value={s.heading} onChange={e => scene(i, { heading: e.target.value })} /><Button variant="danger" aria-label={`Remove scene ${i + 1}`} onClick={() => set({ scenes: d.scenes.filter((_, k) => k !== i) })}>✕</Button></div>
                <textarea aria-label={`Scene ${i + 1} narration`} rows={3} value={s.narration} onChange={e => scene(i, { narration: e.target.value })} placeholder="Narration" />
                <input aria-label={`Scene ${i + 1} visual`} value={s.visual} onChange={e => scene(i, { visual: e.target.value })} placeholder="What the viewer sees" />
                {items.length > 0 && <div className="text-xs">
                  <input aria-label={`Scene ${i + 1} evidence`} key={(s.refs ?? []).join(' ')} defaultValue={(s.refs ?? []).join(' ')} onBlur={e => { const refs = e.target.value.toUpperCase().split(/[\s,]+/).filter(Boolean); if (refs.join(' ') !== (s.refs ?? []).join(' ')) scene(i, { refs, badRefs: undefined }); }} placeholder={`Evidence ids, e.g. ${items[0].id}`} />
                  {(s.refs ?? []).map(id => { const x = items.find(y => y.id === id); return <p key={id} className="text-muted mt-0.5">{id}: {x ? `${STATUS_LABEL[x.status]}. ${x.text.slice(0, 160)}` : 'no such evidence'}</p>; })}
                </div>}
                <input aria-label={`Scene ${i + 1} chart`} value={s.chart ?? ''} onChange={e => scene(i, { chart: e.target.value || undefined })} placeholder="Optional chart data, e.g. 2020: 12, 2024: 30" />
              </div>
            ))}
            <Button variant="quiet" onClick={() => set({ scenes: [...d.scenes, { heading: '', narration: '', visual: '' }] })}>Add scene</Button>
          </Card>
          <Card title="Captions and posts">
            <div className="space-y-3">
              <Field label="Caption"><textarea rows={4} value={d.caption} onChange={e => set({ caption: e.target.value })} /></Field>
              <Field label="Hashtags"><input value={d.hashtags.join(' ')} onChange={e => set({ hashtags: e.target.value.split(' ') })} /></Field>
              <Field label="LinkedIn post"><textarea rows={6} maxLength={3000} value={d.linkedin} onChange={e => set({ linkedin: e.target.value })} /></Field>
              <Field label="Thumbnail headline"><input value={d.thumbnail.headline} onChange={e => set({ thumbnail: { ...d.thumbnail, headline: e.target.value } })} /></Field>
              <Field label="Thumbnail concept"><input value={d.thumbnail.concept} onChange={e => set({ thumbnail: { ...d.thumbnail, concept: e.target.value } })} /></Field>
            </div>
          </Card>
          <Card title="Carousel slides">
            {d.carousel.map((s, i) => (
              <div key={i} className="grid gap-2 mb-3">
                <div className="flex gap-2"><input aria-label={`Slide ${i + 1} title`} value={s.title} onChange={e => slide(i, { title: e.target.value })} /><Button variant="danger" aria-label={`Remove slide ${i + 1}`} onClick={() => set({ carousel: d.carousel.filter((_, k) => k !== i) })}>✕</Button></div>
                <textarea aria-label={`Slide ${i + 1} text`} rows={2} value={s.body} onChange={e => slide(i, { body: e.target.value })} />
              </div>
            ))}
            <Button variant="quiet" onClick={() => set({ carousel: [...d.carousel, { title: '', body: '' }] })}>Add slide</Button>
          </Card>
          <label className="flex gap-2 text-sm items-center"><input type="checkbox" checked={!!d.handsOnTested} onChange={e => set({ handsOnTested: e.target.checked })} />I personally tested this product hands-on</label>
        </fieldset>
        <div className="space-y-4">
          <Card title={`Quality check: ${quality.overall}/100`}>
            {quality.blockers.map(b => <p key={b} className="text-sm text-red-800 mb-2">Blocks approval: {b}</p>)}
            {quality.scores.map(s => (
              <div key={s.key} className="mb-2 text-sm">
                <div className="flex justify-between"><span>{s.key}</span><span>{s.score}</span></div>
                <div className="h-1.5 bg-line rounded"><div className="h-1.5 bg-ink rounded" style={{ width: `${s.score}%` }} /></div>
                {s.notes.map(n => <p key={n} className="text-xs text-muted mt-0.5">{n}</p>)}
              </div>
            ))}
            <p className="text-xs text-muted">Rule-based checks. They do not replace reading the sources.</p>
          </Card>
          {checkable && <Card title="Fact check">
            {!d.review ? <p className="text-sm text-muted mb-2">Not run yet.</p> : !issues.length ? <p className="text-sm mb-2">No open findings from {d.review.by}. Still read it against the evidence.</p>
              : <ul className="text-sm space-y-2 mb-2">{issues.map(x => <li key={x.quote + x.problem}>{x.problem} <span className="text-muted">"{x.quote}"</span>
                <Button variant="quiet" onClick={() => set({ review: { ...d.review!, issues: d.review!.issues.filter(y => y !== x) } })}>I checked: it is correct</Button></li>)}</ul>}
            <Button variant="quiet" disabled={dirty || !!busy} onClick={() => act('f', () => api('review', { content_id: content.id }))}>{busy === 'f' ? 'Checking…' : 'Check facts'}</Button>
            {d.grounded && quality.blockers.length > 0 && <Button variant="quiet" className="ml-2" disabled={dirty || !!busy} onClick={() => confirm('Rewrite the whole script? Your edits, chosen pictures, charts and silent scenes on this draft are replaced.') && act('rw', async () => { await api('revise', { content_id: content.id }); await api('review', { content_id: content.id }); })}>{busy === 'rw' ? 'Rewriting…' : 'Rewrite to fix'}</Button>}
          </Card>}
          <Card title="Sources">
            {sources.length ? <ul className="text-sm space-y-1 max-h-72 overflow-auto">{sources.map((s: any) => <li key={s.id}>{s.ref} <Badge>{kindLabel(s.kind)}</Badge> <a className="underline break-words" href={s.url} target="_blank" rel="noreferrer">{s.title}</a></li>)}</ul> : <p className="text-sm text-muted">No research attached.</p>}
          </Card>
          <Card title="Corrections">
            <ul className="text-sm space-y-1 mb-2">{corrections.map((c: any) => <li key={c.id}>{c.created_at.slice(0, 10)}: {c.note}</li>)}</ul>
            <textarea aria-label="Correction note" rows={2} value={note} onChange={e => setNote(e.target.value)} placeholder="What was wrong, and what is right" />
            <Button variant="quiet" className="mt-2" disabled={note.trim().length < 4 || !!busy} onClick={() => act('c', () => q(supabase.from('corrections').insert({ content_id: content.id, note })))}>Record correction</Button>
          </Card>
          <Button variant="danger" onClick={() => { if (confirm('Delete this content and its publishing records?')) run('x', async () => { await q(supabase.from('content').delete().eq('id', content.id)); nav('/studio'); }); }}>Delete content</Button>
        </div>
      </div>
    </Page>
  );
}
