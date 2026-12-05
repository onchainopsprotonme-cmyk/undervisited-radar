// Offline tuner: runs main.ts exactly as the grader would (one process per case),
// then scores each answer with the pack's formula.
import { readFileSync, writeFileSync, mkdirSync, rmSync, copyFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const K = 'C:/Users/Administrator/.config/freebuff-desktop/local-projects/0fb34060-8bc2-488d-8552-10a8f2c3b114/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4-kit';
const HERE = dirname(fileURLToPath(import.meta.url));
const CASES = ['ex1', 'p01', 'p02', 'p03', 'p04', 'p05', 'p06', 'p07', 'p08', 'p09', 'p10', 'p11', 'p12'];
const verbose = process.argv.includes('-v');

function score(picks, truth) {
  const T = new Set(truth);
  if (picks.length === 0) return T.size === 0 ? 1 : 0;
  const n = Math.max(picks.length, Math.min(T.size, 10));
  let gain = 0, ideal = 0;
  for (let i = 0; i < n; i++) ideal += 1 / Math.log2(i + 2);
  picks.forEach((id, i) => { if (T.has(id)) gain += 1 / Math.log2(i + 2); });
  return gain / ideal;
}

let total = 0, failed = 0;
for (const id of CASES) {
  const dir = join(HERE, '.tune', id);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(join(dir, 'in'), { recursive: true });
  mkdirSync(join(dir, 'out'), { recursive: true });
  copyFileSync(`${K}/examples/input/${id}.in`, join(dir, 'in', id + '.in'));
  const t0 = performance.now();
  const r = spawnSync(process.execPath, [join(HERE, 'main.ts')], {
    env: { ...process.env, MAKEFUN_INPUT_DIR: join(dir, 'in'), MAKEFUN_OUTPUT_DIR: join(dir, 'out') },
    encoding: 'utf8',
  });
  const ms = performance.now() - t0;
  if (r.status !== 0) { console.log(id, 'CRASH', r.status, r.stderr.slice(0, 500)); failed++; continue; }
  const ref = JSON.parse(readFileSync(`${K}/examples/reference/${id}.out`, 'utf8'));
  const truth = ref.breakouts || ref.ranked;
  const bar = typeof ref.pass_at === 'number' ? ref.pass_at : 1;
  let answer;
  try { answer = JSON.parse(readFileSync(join(dir, 'out', id + '.out'), 'utf8')); } catch { answer = null; }
  const picks = Array.isArray(answer) ? answer : (answer && Array.isArray(answer.ranked) ? answer.ranked : []);
  const s = score(picks, truth);
  const pass = s >= bar - 1e-9;
  if (!pass) failed++;
  total += s;
  const hits = picks.filter((p) => truth.includes(p)).length;
  console.log(`${id}: score ${s.toFixed(4)} bar ${bar} ${pass ? 'pass' : 'FAIL'}  picks ${picks.length} hits ${hits}/${truth.length}  ${ms.toFixed(0)}ms`);
  if (verbose) console.log('   picks', JSON.stringify(picks), truth.length ? '\n   truth ' + JSON.stringify(truth) : '');
}
console.log(`\ntotal ${total.toFixed(3)} / ${CASES.length}   failing ${failed}`);
rmSync(join(HERE, '.tune'), { recursive: true, force: true });
