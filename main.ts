// Token Radar's entrypoint: one sealed snapshot in, one scored board and one static dashboard out.
//
//   node main.ts --input input/snapshot.json
//
// The snapshot is the sealed DefiLlama protocol index the grader places at the --input path; it is
// not part of this repository. The output directory comes from MAKEFUN_OUTPUT_DIR, or --output, and
// defaults to "out". Everything the entry hands in is written under it:
//
//   board.json    the ranked board as {"rows": [...]}, strongest implied value first
//   data.js       the same board, compact, as window.RADAR for the dashboard
//   dashboard/    the static page, copied from this repository's dashboard/
//   screenshots/  the screenshots the dossier carries, copied from screenshots/
//   dossier.json  make.fun's dossier of the dashboard, built by vendor/makefun-board.ts
//
// The scoring lives in lib/model.ts and the dossier in vendor/makefun-board.ts; this file only
// carries data between them, and it refuses to hand in a board the gate rejects.

import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { boardIssue, buildRadar, dataScript, parseSnapshot } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const TEXT_MAX_BYTES = 65_536;
const DOSSIER_MAX_BYTES = 1_500_000;

const DEFAULT_INPUT = 'input/snapshot.json';
const DEFAULT_OUTPUT = 'out';

function die(message: string): never {
  console.error(`main.ts: ${message}`);
  process.exit(1);
}

interface Args {
  input: string;
  output: string;
}

function parseArgs(argv: string[]): Args {
  let input = DEFAULT_INPUT;
  let output = process.env.MAKEFUN_OUTPUT_DIR ?? DEFAULT_OUTPUT;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    const take = (name: string): string => {
      const eq = arg.indexOf('=');
      if (eq >= 0) return arg.slice(eq + 1);
      const next = argv[i + 1];
      if (next === undefined) die(`${name} needs a value`);
      i++;
      return next;
    };
    if (arg === '--input' || arg.startsWith('--input=')) input = take('--input');
    else if (arg === '--output' || arg.startsWith('--output=')) output = take('--output');
    else if (arg === '--help' || arg === '-h') {
      console.log('usage: node main.ts [--input <snapshot.json>] [--output <dir>]');
      console.log('  --input   the sealed snapshot (default input/snapshot.json)');
      console.log('  --output  the output directory (default $MAKEFUN_OUTPUT_DIR or out)');
      process.exit(0);
    } else die(`unknown argument: ${arg}`);
  }
  return { input, output };
}

function copyDir(from: string, to: string, what: string): void {
  if (!existsSync(from)) die(`missing ${what} directory: ${from}`);
  mkdirSync(to, { recursive: true });
  cpSync(from, to, { recursive: true });
}

function mustExist(paths: string[], what: string): void {
  for (const p of paths) {
    if (!existsSync(p)) die(`missing ${what} file after the copy: ${p}`);
  }
}

function main(): void {
  const { input, output } = parseArgs(process.argv.slice(2));
  const inputPath = resolve(input);
  const outDir = resolve(output);
  let text: string;
  try {
    text = readFileSync(inputPath, 'utf8');
  } catch {
    die(`cannot read the snapshot at ${inputPath}: the grader places the sealed snapshot there`);
  }
  const snapshot = parseSnapshot(text);
  const { board, radar } = buildRadar(snapshot);
  const issue = boardIssue(board, snapshot);
  if (issue !== null) die(`the board fails its gate: ${issue}`);
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, 'board.json'), JSON.stringify({ rows: board }));
  writeFileSync(join(outDir, 'data.js'), dataScript(radar));
  copyDir('dashboard', join(outDir, 'dashboard'), 'dashboard');
  copyDir('screenshots', join(outDir, 'screenshots'), 'screenshots');
  mustExist(['index.html', 'app.css', 'app.js'].map((f) => join(outDir, 'dashboard', f)), 'dashboard');
  mustExist(['1-board.png', '2-detail.png', '3-filtered.png'].map((f) => join(outDir, 'screenshots', f)), 'screenshots');
  const dossier = buildDossier(outDir, { text_max_bytes: TEXT_MAX_BYTES });
  if (dossier.length > DOSSIER_MAX_BYTES) die(`the dossier is ${dossier.length} bytes, over the ${DOSSIER_MAX_BYTES} it may hold`);
  writeFileSync(join(outDir, 'dossier.json'), dossier);
  const top = board.slice(0, 3).map((r) => `${r.slug} ${r.implied_value_usd}`).join(', ');
  console.log(`board: ${board.length} rows (watchlist ${radar.watchlist_size}, early ${radar.early_size}), top: ${top}`);
  console.log(`wrote ${outDir}/board.json, data.js, dashboard/, screenshots/, dossier.json (${dossier.length} bytes)`);
}

try {
  main();
} catch (err) {
  die(err instanceof Error ? err.message : String(err));
}
