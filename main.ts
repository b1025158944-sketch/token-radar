// Token Radar's entrypoint: the program the grader runs.
//
//   node main.ts [--input <snapshot.json>] [--out <dir>]
//
// It reads the sealed DefiLlama snapshot from input/snapshot.json (the path the rules give; --input
// overrides it), scores every protocol with lib/model.ts and writes the output directory, which is
// $MAKEFUN_OUTPUT_DIR when set, else --out, else ./out:
//
//   board.json    the ranked board: {"rows": [...]} with 200 rows, each with its implied value and farm steps
//   data.js       the dashboard's dataset as one script (window.RADAR), so the page needs no fetch
//   dashboard/    the static page, copied from this repository's dashboard/
//   screenshots/  the three screenshots, copied from this repository's screenshots/
//   dossier.json  the dossier the judge reads, built by make.fun's vendored library from the two above
//
// Node.js 22.18+ runs this file as-is (erasable TypeScript), standard library only, no install.

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { SnapshotError, boardIssue, buildRadar, dataScript, parseSnapshot } from './lib/model.ts';
import { DossierError, buildDossier } from './vendor/makefun-board.ts';

/** This repository's root: main.ts sits at it. */
const ROOT = dirname(fileURLToPath(import.meta.url));

/** The default input path the bounty's rules name. */
const DEFAULT_INPUT = 'input/snapshot.json';

/** The cap on the dossier's text, in UTF-8 bytes, that the bounty sets. */
const TEXT_MAX_BYTES = 65_536;

interface Options {
  input: string;
  out: string;
}

/** A command line this program cannot run: detail says why, or null when help was asked for. */
class UsageError extends Error {
  readonly detail: string | null;
  constructor(detail: string | null) {
    super(detail ?? 'usage');
    this.detail = detail;
  }
}

/** The command line, read into options; unknown flags are refused rather than ignored. */
function parseArgs(argv: string[]): Options {
  let input = DEFAULT_INPUT;
  let out: string | null = null;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    const next = (): string => {
      const v = argv[++i];
      if (v === undefined || v.startsWith('--')) throw new UsageError(`${arg} needs a value`);
      return v;
    };
    if (arg === '--input') input = next();
    else if (arg.startsWith('--input=')) input = arg.slice('--input='.length);
    else if (arg === '--out') out = next();
    else if (arg.startsWith('--out=')) out = arg.slice('--out='.length);
    else if (arg === '--help' || arg === '-h') throw new UsageError(null);
    else throw new UsageError(`unknown argument ${arg}`);
  }
  const envOut = process.env.MAKEFUN_OUTPUT_DIR;
  const outDir = envOut !== undefined && envOut !== '' ? envOut : out ?? 'out';
  return { input: resolve(input), out: resolve(outDir) };
}

/** Copy every plain file of one directory of this repository into the output, one level deep. */
function copyDir(name: string, outDir: string): void {
  const from = join(ROOT, name);
  const to = join(outDir, name);
  mkdirSync(to, { recursive: true });
  for (const entry of readdirSync(from).sort()) {
    if (entry.startsWith('.')) continue;
    const src = join(from, entry);
    if (statSync(src).isFile()) copyFileSync(src, join(to, entry));
  }
}

/** The snapshot file's text, or a SnapshotError that names the path and what to do when it is not there. */
function readSnapshotText(path: string): string {
  if (!existsSync(path)) {
    throw new SnapshotError(`no snapshot at ${path}: place the sealed snapshot at ${DEFAULT_INPUT} or pass --input <file>`);
  }
  if (!statSync(path).isFile()) throw new SnapshotError(`${path} is not a file`);
  return readFileSync(path, 'utf8');
}

function run(opts: Options): void {
  const snapshot = parseSnapshot(readSnapshotText(opts.input));
  const { board, radar } = buildRadar(snapshot);

  const issue = boardIssue(board, snapshot);
  if (issue !== null) throw new Error(`the board fails its own gate: ${issue}`);

  mkdirSync(opts.out, { recursive: true });
  writeFileSync(join(opts.out, 'board.json'), JSON.stringify({ rows: board }));
  writeFileSync(join(opts.out, 'data.js'), dataScript(radar));
  copyDir('dashboard', opts.out);
  copyDir('screenshots', opts.out);

  const dossier = buildDossier(opts.out, { text_max_bytes: TEXT_MAX_BYTES });
  writeFileSync(join(opts.out, 'dossier.json'), dossier);

  const top = board
    .slice(0, 3)
    .map((r) => `${r.slug} ${r.implied_value_usd}`)
    .join(', ');
  console.log(`board: ${board.length} rows (watchlist ${radar.watchlist_size}, early ${radar.early_size}), top: ${top}`);
  console.log(`wrote ${join(opts.out, 'board.json')}, data.js, dashboard/, screenshots/, dossier.json (${dossier.byteLength} bytes)`);
}

try {
  run(parseArgs(process.argv.slice(2)));
} catch (err) {
  if (err instanceof UsageError) {
    if (err.detail !== null) console.error(`main.ts: ${err.detail}`);
    console.error('usage: node main.ts [--input <snapshot.json>] [--out <dir>]   (MAKEFUN_OUTPUT_DIR overrides --out)');
    process.exit(err.detail === null ? 0 : 2);
  }
  if (err instanceof SnapshotError || err instanceof DossierError) {
    console.error(`main.ts: ${err.message}`);
    process.exit(1);
  }
  throw err;
}
