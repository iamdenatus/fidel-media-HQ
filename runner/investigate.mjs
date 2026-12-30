#!/usr/bin/env node
/**
 * Application Intelligence runner. Drives a web app (Chromium) or an Electron desktop app, follows the
 * tests in a plan, walks its menus, and writes an evidence bundle the dashboard can import.
 *   node runner/investigate.mjs runner/plans/obsidian.json --app /path/to/obsidian --out evidence.zip
 */
import { chromium } from 'playwright-core';
import { zipSync, strToU8 } from 'fflate';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve, sep } from 'node:path';
import { blockedLabel, requestAllowed, testStatus } from './safety.mjs';

const args = process.argv.slice(2);
const opt = name => { const i = args.indexOf('--' + name); return i >= 0 ? args[i + 1] : undefined; };
if (!args[0]) { console.error('Usage: node runner/investigate.mjs <plan.json> [--app binary] [--out file.zip]'); process.exit(2); }
const plan = JSON.parse(readFileSync(args[0], 'utf8'));
const out = opt('out') ?? `evidence-${plan.product.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.zip`;

const work = mkdtempSync(join(tmpdir(), 'fmhq-inv-'));
const sandbox = join(work, 'sandbox'), profile = join(work, 'profile');
mkdirSync(sandbox); mkdirSync(profile);
const inside = (root, rel) => {
  const p = resolve(root, rel);
  if (!p.startsWith(root + sep)) throw new Error('Path leaves the sandbox: ' + rel);
  return p;
};
const put = (root, rel, body) => { const p = inside(root, rel); mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, body); };

const files = {}, log = [];
const note = t => { log.push(`${new Date().toISOString()} ${t}`); console.log(t); };

/* ---- start the app ---- */
let browser, child, context, page;
async function start() {
  const executablePath = process.env.CHROMIUM_PATH || undefined;
  if (plan.mode === 'web') {
    browser = await chromium.launch({ executablePath });
    context = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
    await context.route('**/*', route => {
      const r = route.request();
      const ok = requestAllowed({ url: r.url(), method: r.method(), isNavigation: r.isNavigationRequest() }, plan.allowHosts ?? []);
      if (!ok) note(`Blocked ${r.method()} ${r.url().slice(0, 120)}`);
      return ok ? route.continue() : route.abort();
    });
    page = await context.newPage();
    await page.goto(plan.url, { waitUntil: 'load' });
    return;
  }
  const app = opt('app');
  if (!app) throw new Error('A desktop investigation needs --app <binary>');
  // Always a throwaway profile and throwaway files, never the person's own.
  for (const [rel, body] of Object.entries(plan.setup?.files ?? {})) put(sandbox, rel, body);
  for (const [rel, body] of Object.entries(plan.setup?.profileFiles ?? {})) put(profile, rel, JSON.stringify(body).replaceAll('{{sandbox}}', sandbox));
  const port = 9300 + (process.pid % 500);
  child = spawn(app, ['--no-sandbox', `--user-data-dir=${profile}`, `--remote-debugging-port=${port}`], { stdio: 'ignore', detached: true });
  for (let i = 0; ; i++) {
    await new Promise(r => setTimeout(r, 1000));
    try { browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`); if (browser.contexts()[0]?.pages().length) break; }
    catch (e) { if (i > 45) throw e; }
    if (i > 60) throw new Error('The app opened no window');
  }
  context = browser.contexts()[0];
  page = context.pages()[0];
  await page.waitForTimeout(plan.setup?.settleMs ?? 4000);
}

/* ---- demonstration recording: CDP screencast frames, joined with ffmpeg ---- */
let cast, frames = [], recording = false;
async function castOn() {
  if (!recording) return;
  cast = await context.newCDPSession(page);
  cast.on('Page.screencastFrame', f => { frames.push({ t: f.metadata.timestamp, data: f.data }); cast.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {}); });
  await cast.send('Page.startScreencast', { format: 'jpeg', quality: 80, maxWidth: 1280, maxHeight: 800 });
}
async function castOff() { if (cast) { await cast.send('Page.stopScreencast').catch(() => {}); await cast.detach().catch(() => {}); cast = undefined; } }
function film(name) {
  if (frames.length < 2) return undefined;
  const dir = join(work, 'frames-' + name); mkdirSync(dir);
  const list = frames.map((f, i) => {
    writeFileSync(join(dir, `${i}.jpg`), Buffer.from(f.data, 'base64'));
    const secs = Math.min(3, Math.max(0.1, (frames[i + 1]?.t ?? f.t + 1.5) - f.t));
    return `file '${i}.jpg'\nduration ${secs.toFixed(3)}`;
  }).join('\n') + `\nfile '${frames.length - 1}.jpg'\n`;
  writeFileSync(join(dir, 'list.txt'), list);
  try {
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'concat', '-safe', '0', '-i', join(dir, 'list.txt'), '-vf', 'scale=1280:800:force_original_aspect_ratio=decrease,pad=1280:800:(ow-iw)/2:(oh-ih)/2,fps=12', '-c:v', 'libvpx', '-b:v', '900k', '-y', join(dir, 'out.webm')]);
  } catch (e) { note(`Recording skipped: ${e.message.split('\n')[0]}`); return undefined; }
  const path = `recordings/${name}.webm`;
  files[path] = [new Uint8Array(readFileSync(join(dir, 'out.webm'))), { level: 0 }];
  return path;
}

/* ---- steps ---- */
async function shot(name) {
  const path = `shots/${name}.jpg`;
  files[path] = [new Uint8Array(await page.screenshot({ type: 'jpeg', quality: 82 })), { level: 0 }];
  return path;
}
const locate = s => {
  const base = s.selector ? page.locator(s.selector) : s.role ? page.getByRole(s.role, { name: s.name, exact: true }) : page.getByText(s.text, { exact: s.exact ?? true });
  return (s.hasText ? base.filter({ hasText: s.hasText }) : base).nth(s.nth ?? 0);
};
const labelOf = el => el.evaluate(e => (e.getAttribute('aria-label') || e.innerText || e.getAttribute('value') || e.getAttribute('title') || '').trim().slice(0, 120));
async function safeClick(el, button, modifiers = []) {
  await el.waitFor({ state: 'visible', timeout: 8000 });
  const label = await labelOf(el);
  if (blockedLabel(label)) throw new Error(`Refused by safety rules: "${label}"`);
  await el.click({ button: button ?? 'left', timeout: 8000, modifiers });
}
async function until(fn, what) {
  for (let i = 0; i < 40; i++) { if (await fn()) return; await page.waitForTimeout(200); }
  throw new Error('Not observed: ' + what);
}
async function step(s, shots, id) {
  switch (s.do) {
    case 'goto': await page.goto(new URL(s.url, plan.url).href, { waitUntil: 'load' }); break;
    case 'click': await safeClick(locate(s), s.button, s.modifiers); break;
    case 'clickIfVisible': if (await locate(s).isVisible()) await safeClick(locate(s)); break;
    case 'press': await page.keyboard.press(s.key); break;
    case 'type': {
      if (s.selector) { const el = locate(s); if ((await el.getAttribute('type')) === 'password') throw new Error('Refused: password fields are never filled'); await el.fill(s.value); }
      else { if (await page.evaluate(() => document.activeElement?.getAttribute('type') === 'password')) throw new Error('Refused: password fields are never filled'); await page.keyboard.type(s.value, { delay: 30 }); }
      break;
    }
    case 'select': await locate(s).selectOption({ label: s.value }); break;
    case 'window': {
      await castOff();
      await until(async () => context.pages().some(p => s.main ? p === context.pages()[0] : p !== context.pages()[0]), 'window');
      page = s.main ? context.pages()[0] : context.pages().at(-1);
      await page.waitForTimeout(800); await castOn(); break;
    }
    case 'closeWindows': await castOff(); for (const p of context.pages().slice(1)) await p.close().catch(() => {}); page = context.pages()[0]; await page.waitForTimeout(400); await castOn(); break;
    case 'wait': await page.waitForTimeout(s.ms ?? 500); break;
    case 'shot': shots.push(await shot(`${id}-${shots.length + 1}`)); break;
    case 'expectVisible': await locate(s).waitFor({ state: 'visible', timeout: 8000 }); break;
    case 'scrollTo': await locate(s).scrollIntoViewIfNeeded({ timeout: 8000 }); break;
    case 'expectHidden': if (await locate(s).isVisible()) throw new Error('Expected to be absent but is visible'); break;
    case 'expectText': await until(async () => (await page.locator('body').innerText()).includes(s.value), `text "${s.value}"`); break;
    case 'expectFile': {
      const p = inside(sandbox, s.path);
      await until(async () => existsSync(p) && (!s.contains || readFileSync(p, 'utf8').includes(s.contains)), `file ${s.path}${s.contains ? ` containing "${s.contains}"` : ''}`);
      break;
    }
    case 'expectNoFile': await until(async () => !existsSync(inside(sandbox, s.path)), `file ${s.path} gone`); break;
    default: throw new Error('Unknown step: ' + s.do);
  }
  await page.waitForTimeout(350);
}
async function reset() {
  if (plan.mode === 'web') { await page.goto(plan.url, { waitUntil: 'load' }); return; }
  for (const p of context.pages().slice(1)) await p.close().catch(() => {});
  page = context.pages()[0];
  for (let i = 0; i < 3; i++) await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
}

/* ---- run ---- */
const findings = [];
let access = 'accessed', accessNote = '';
try {
  await start();
  note(`Opened ${plan.product}`);
  const home = await shot('home');

  for (const t of plan.tests ?? []) {
    await reset();
    const shots = []; let failed = '';
    frames = []; recording = true; await castOn();
    try { for (const s of t.steps) await step(s, shots, t.id); await page.waitForTimeout(900); }
    catch (e) { failed = e.message.split('\n')[0]; shots.push(await shot(`${t.id}-failed`).catch(() => undefined)); }
    await castOff(); recording = false;
    const status = testStatus({ steps: t.steps, failed, screenshots: shots.filter(Boolean).length });
    findings.push({
      id: t.id, feature: t.feature, status, claim: status === 'tested' ? t.claim : `${t.feature}: not verified in this run.`,
      note: failed ? `Test did not pass: ${failed}` : t.note ?? '',
      screenshots: shots.filter(Boolean), recording: film(t.id), steps: t.steps.map(s => [s.do, s.value ?? s.name ?? s.text ?? s.key ?? s.selector ?? s.path ?? ''].join(' ').trim()),
    });
    note(`${status === 'tested' ? 'PASS' : 'FAIL'} ${t.feature}${failed ? ' — ' + failed : ''}`);
  }

  /* Exploration: open each area, visit its entries, record what is there. Nothing is toggled or edited. */
  let n = 0;
  for (const area of plan.explore ?? []) {
    await reset();
    try {
      for (const s of area.open ?? []) await step(s, [], 'explore');
      const items = page.locator(area.items ?? '[role=tab], [role=menuitem], nav a');
      const names = [...new Set((await items.allInnerTexts()).map(x => x.trim()).filter(Boolean))].slice(0, area.max ?? 20);
      for (const name of names) {
        if (blockedLabel(name)) { note(`Explore: skipped "${name}" (safety rules)`); continue; }
        try {
          if (area.visit !== false) await safeClick(items.filter({ hasText: name }).first());
          await page.waitForTimeout(500);
          const seen = area.read ? [...new Set((await page.locator(area.read).allInnerTexts()).map(x => x.trim()).filter(Boolean))].slice(0, 40) : [];
          const id = 'E' + ++n;
          findings.push({ id, feature: `${area.name}: ${name}`, status: 'seen', claim: seen.length ? `${area.name} "${name}" shows: ${seen.join('; ')}.` : `"${name}" appears under ${area.name}.`, note: 'Seen in the interface; not exercised.', screenshots: [await shot(id)], steps: [] });
        } catch (e) { note(`Explore: could not open "${name}": ${e.message.split('\n')[0]}`); }
      }
      note(`Explored ${area.name}: ${names.length} entries`);
    } catch (e) { note(`Explore ${area.name} failed: ${e.message.split('\n')[0]}`); }
  }

  for (const [kind, list] of [['documented', plan.documented], ['demonstration', plan.demonstrations], ['unverified', plan.unverified]]) {
    for (const d of list ?? []) findings.push({ id: `${kind[0].toUpperCase()}${findings.length + 1}`, feature: d.feature, status: kind, claim: d.claim, note: d.note ?? '', source: d.source, screenshots: [], steps: [] });
  }
  
} catch (e) {
  access = 'blocked'; accessNote = e.message.split('\n')[0];
  note('Access failed: ' + accessNote);
} finally {
  await browser?.close().catch(() => {});
  if (child) try { process.kill(-child.pid, 'SIGKILL'); } catch {}
}

const record = {
  version: 1, product: plan.product, developer: plan.developer, appVersion: plan.appVersion ?? '', mode: plan.mode,
  researchDate: new Date().toISOString().slice(0, 10), environment: plan.environment ?? '', access, accessNote,
  officialSources: plan.officialSources ?? [], findings, strengths: plan.strengths ?? [], limitations: plan.limitations ?? [],
  improvements: plan.improvements ?? [], competitors: plan.competitors ?? [], log,
};
files['investigation.json'] = strToU8(JSON.stringify(record, null, 2));
writeFileSync(out, zipSync(files));
rmSync(work, { recursive: true, force: true });
const count = s => findings.filter(f => f.status === s).length;
console.log(`\n${out}: ${count('tested')} tested, ${count('seen')} seen, ${count('documented')} documented, ${count('unverified')} unverified. Access: ${access}`);
process.exit(access === 'accessed' ? 0 : 1);
