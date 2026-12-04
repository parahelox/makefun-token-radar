// Token Launch Radar — Node 22 entrypoint (standard library only).
// Executes the exact dashboard/model.js and dashboard/farm.js modules shipped to /output/dashboard/
// so board.json, data.js, and the static browser page share one single source of truth.

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boardIssue, buildRadar, parseSnapshot } from './lib/pipeline.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const here = fileURLToPath(new URL('.', import.meta.url));

const TEXT_MAX_BYTES = 65_536;
const SCREENSHOT_CAPS = { max: 4, max_bytes: 524_288 };
const DASHBOARD_CAPS = { max_files: 400, max_bytes: 4_194_304 };
const IMAGE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const prefix = `--${name}=`;
  const hit = process.argv.find((a) => a.startsWith(prefix));
  return hit === undefined ? fallback : hit.slice(prefix.length);
}

const inputArg = arg('input', '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) {
  process.stderr.write(`token-radar: missing snapshot at ${inputFile}\n`);
  process.exit(2);
}

const outDir = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');
const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const { board, radar } = buildRadar(snapshot);

const issue = boardIssue(board, snapshot);
if (issue !== null) {
  process.stderr.write(`token-radar: gate violation: ${issue}\n`);
  process.exit(1);
}

mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, 'board.json'), `${JSON.stringify({ rows: board })}\n`);
writeFileSync(join(outDir, 'data.js'), `window.RADAR=${JSON.stringify(radar)};\n`);

function copyPlainFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from).sort()) {
    if (name.startsWith('.')) continue;
    const src = join(from, name);
    if (!statSync(src).isFile()) continue;
    copyFileSync(src, join(to, name));
    copied.push(name);
  }
  return copied;
}

const dashFiles = copyPlainFiles(join(here, 'dashboard'), join(outDir, 'dashboard'));
const shotFiles = copyPlainFiles(join(here, 'screenshots'), join(outDir, 'screenshots'));

if (shotFiles.length < 3) {
  if (process.argv.includes('--allow-no-screenshots')) {
    process.stdout.write(`token-radar: wrote board.json (${board.length} rows) & data.js (screenshots deferred)\n`);
    process.exit(0);
  }
  process.stderr.write(`token-radar: screenshots/ has ${shotFiles.length} file(s); need 3 to 4 PNG/JPEG captures\n`);
  process.exit(1);
}

for (const name of shotFiles) {
  if (!IMAGE_NAME.test(name)) {
    process.stderr.write(`token-radar: invalid screenshot name screenshots/${name}\n`);
    process.exit(1);
  }
}

const dossierBytes = buildDossier(outDir, {
  text_max_bytes: TEXT_MAX_BYTES,
  screenshots: SCREENSHOT_CAPS,
  dashboard: DASHBOARD_CAPS,
});
writeFileSync(join(outDir, 'dossier.json'), dossierBytes);

const farmable = board.filter((r: { farm_verdict: string }) => r.farm_verdict === 'farm').length;
process.stdout.write(
  `token-radar: ${radar.counts.total} protocols -> ${radar.counts.board} ranked (${radar.counts.watchlist} WL + ${radar.counts.early} early), ` +
    `${radar.counts.live_total} live, ${radar.counts.excluded_total} excluded | +EV@$2.5k: ${farmable}\n` +
    `token-radar: dashboard=${dashFiles.length} files, screenshots=${shotFiles.length}, dossier=${dossierBytes.length} bytes\n`,
);
