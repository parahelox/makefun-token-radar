// Token Launch Radar (peer-hazard-v10) — Node 22 entrypoint, standard library only.
// Runs the exact dashboard/model.js, audit.js and farm.js shipped to /output/dashboard/, so board.json,
// data.js and the static page share one source of truth. Output is byte-identical run to run.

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

const startedAt = performance.now();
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

function summary(dossierNote: string): string {
  const c = radar.counts, va = radar.val_audit, oa = radar.odds_audit, cov = va.coverage, ig = radar.integrity;
  const pct = (v: number) => `${(v * 100).toFixed(1)}%`;
  return [
    `token-radar ${radar.model_meta.version}: ${c.total} protocols -> ${c.board} ranked (${c.watchlist} watchlist + ${c.early} early), ` +
      `${c.live_total} live (${c.live_clean_priced} clean priced peers), ${c.excluded_total} excluded (${c.rule_excluded} rule + ${c.parent_held} parent-linked)`,
    `  value: Huber ridge on ${va.n_peers} clean peers, 7d carry ${va.carry}w | RMSE 10-CV ${va.rmse_10} 5-CV ${va.rmse_5} | ` +
      `expanding walk-forward (n=${va.n_wf_test}) ${va.rmse_wf} (${va.med_x_wf}x vs starter ${va.starter_rmse_wf} / ${va.starter_med_x_wf}x)`,
    `  bands: split-conformal, nested OOF coverage P25-P75 ${pct(cov.cov50)} (${cov.hits50}/${cov.n}) | P10-P90 ${pct(cov.cov80)} (${cov.hits80}/${cov.n})`,
    `  odds:  penalized logit survival (tau=${radar.odds_model.tau}d) on ${oa.n_clean} clean | Brier 10-CV ${oa.brier_10} 5-CV ${oa.brier_5} | ` +
      `AUC ${oa.auc_10}/${oa.auc_5} | walk-forward AUC ${oa.auc_wf} | ECE ${pct(oa.ece_10)}`,
    `  farm @ $${radar.farm_defaults.deposit_usd} / ${radar.farm_defaults.airdrop_pct}% drop / ${radar.farm_defaults.hurdle_apr}% T-bill / ` +
      `${radar.farm_defaults.hold_days}d hold / $${radar.farm_defaults.min_hourly_usd}/h: ${c.verdicts.farm} farm, ${c.verdicts.selective} selective, ${c.verdicts.pass} pass`,
    `  integrity: ${ig.row_count} rows, digest ${ig.board_digest}, implied sum $${ig.implied_sum_usd}`,
    `  dashboard=${dashFiles.length} files, screenshots=${shotFiles.length}, ${dossierNote}, ${Math.round(performance.now() - startedAt)} ms`,
  ].join('\n') + '\n';
}

if (shotFiles.length < 3) {
  if (process.argv.includes('--allow-no-screenshots')) {
    process.stdout.write(summary('dossier skipped (no screenshots)'));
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
process.stdout.write(summary(`dossier=${dossierBytes.length} bytes`));
