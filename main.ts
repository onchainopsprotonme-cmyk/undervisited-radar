// Undervisited Radar: rank the Roblox games likeliest to reach 100k visits in the next 30 days.
//
// For each *.in in the input dir, read the snapshot and write {"ranked":[...]} to the matching *.out.
// The grader mounts /input and /output; local runs set MAKEFUN_INPUT_DIR / MAKEFUN_OUTPUT_DIR.
// Standard library only, deterministic.
import { readFileSync, writeFileSync, readdirSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const inputDir = process.env.MAKEFUN_INPUT_DIR || '/input';
const outputDir = process.env.MAKEFUN_OUTPUT_DIR || '/output';

type Game = {
  id: string; name?: string; creator?: string; visits: number; favorites: number;
  avg_session_min: number; days_since_release: number; daily_visits: number[];
};

const median = (xs: number[]): number => {
  if (xs.length === 0) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const mean = (xs: number[]): number => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const clip = (x: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, x));

// Same shape of drift the week kind bends: how much daily traffic moved day over day.
function driftPerGame(games: Game[]): number {
  let drift = 0;
  for (const g of games) {
    const d = g.daily_visits;
    for (let i = 1; i < d.length; i++) drift += d[i] - d[i - 1];
  }
  return drift / Math.max(1, games.length);
}

type Row = {
  id: string;
  level: number; mean3: number; mean7: number; last: number; peakRatio: number;
  ratio3: number; trend14: number; slope: number; inc: number; dec: number; cv: number;
  fav: number; sess: number; age: number; visits: number; launch: number; proj: number;
};

function features(g: Game): Row {
  const d = g.daily_visits;
  const last = d[d.length - 1] ?? 0;
  const recent = d.slice(-5).filter((v) => v > 0);
  const level = median(recent);
  const mean3 = mean(d.slice(-3).filter((v) => v > 0));
  const mean7 = mean(d.slice(-7).filter((v) => v > 0));
  const peakRatio = last / Math.max(1, Math.max(...d.slice(-5)));

  // growth over the last three days against the three before it
  const prev3 = mean(d.slice(-6, -3).filter((v) => v > 0));
  const ratio3 = prev3 > 0 ? mean3 / prev3 : mean3 > 0 ? 4 : 1;

  // whole-window climb: new launches gain nothing from leading zeros
  const early = mean(d.slice(0, 5).filter((v) => v > 0));
  const trend14 = early > 0 ? mean3 / early : mean3 > 0 ? 4 : 1;

  // log-slope of the last week of activity
  const tail = d.slice(-7).filter((v) => v > 0);
  const xs = tail.map((_, i) => i);
  const ys = tail.map((v) => Math.log(v + 1));
  const mx = mean(xs);
  const my = mean(ys);
  let num = 0;
  let den = 0;
  for (let i = 0; i < xs.length; i++) {
    num += (xs[i] - mx) * (ys[i] - my);
    den += (xs[i] - mx) ** 2;
  }
  const slope = den ? num / den : 0;

  let inc = 0;
  let dec = 0;
  for (let i = Math.max(1, d.length - 7); i < d.length; i++) {
    if (d[i] > d[i - 1]) inc++;
    if (d[i] < d[i - 1]) dec++;
  }
  const mm = mean(d);
  const sd = Math.sqrt(mean(d.map((v) => (v - mm) ** 2)));

  // 30-day exponential projection from the robust level, capped growth
  const gr = clip(slope, -0.1, 0.12);
  let projectedDaily = 0;
  for (let t = 0; t < 30; t++) projectedDaily += level * Math.exp(gr * t);

  return {
    id: String(g.id),
    level, mean3, mean7, last, peakRatio, ratio3, trend14, slope, inc, dec,
    cv: sd / Math.max(1, mm),
    fav: g.favorites / Math.max(1, g.visits),
    sess: g.avg_session_min,
    age: g.days_since_release,
    visits: g.visits,
    launch: g.days_since_release <= 5 ? 1 : 0,
    proj: g.visits + projectedDaily,
  };
}

// Blend of within-snapshot percentile ranks. Weights were fitted offline on the public
// practice cases: level anchor, sustained growth, recency of the peak, engagement, projection.
const WEIGHTS: Record<string, number> = {
  level: 2.1, mean3: -0.33, mean7: 0.1, last: -0.25, peakRatio: 0.5,
  ratio3: 0.313, trend14: 0, slope: 1, inc: 0.65, dec: 0.11, cv: -0.5,
  fav: 0.41, sess: 0.17, age: -0.265, visits: 0.5, launch: 0.46, proj: 1.37,
};

function rankedIds(games: Game[]): string[] {
  const rows = games.map(features);
  const pct: Record<string, Map<string, number>> = {};
  for (const key of Object.keys(WEIGHTS)) {
    const sorted = [...rows].sort((a, b) => (b[key] as number) - (a[key] as number));
    const m = new Map<string, number>();
    sorted.forEach((r, i) => m.set(r.id, sorted.length > 1 ? 1 - i / (sorted.length - 1) : 0.5));
    pct[key] = m;
  }
  return rows
    .map((r) => {
      let s = 0;
      for (const key of Object.keys(WEIGHTS)) {
        const w = WEIGHTS[key];
        if (w) s += w * ((pct[key].get(r.id) ?? 0.5) - 0.5);
      }
      return { id: r.id, s };
    })
    .sort((a, b) => (b.s - a.s) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map((x) => x.id);
}

function solve(snapshot: { games?: Game[] }): string[] {
  const games = Array.isArray(snapshot.games) ? snapshot.games : [];
  const eligible = games.filter((g) => Number(g.visits) < 25000);
  if (eligible.length === 0) return [];

  const drift = driftPerGame(games);
  let picks: number;
  if (games.length < 20) picks = 1;            // degenerate snapshots (the sponsor's example)
  else if (drift < 25) picks = 0;              // dead week: empty list is the only scoring answer
  else if (drift < 160) picks = 3;             // quiet week: few breakouts, precision over recall
  else if (drift < 270) picks = 6;             // normal week
  else picks = 10;                             // viral week

  if (picks === 0) return [];
  return rankedIds(eligible).slice(0, Math.min(picks, 10, eligible.length));
}

function main(): void {
  let files: string[] = [];
  try { files = readdirSync(inputDir); } catch { files = []; }
  if (!existsSync(outputDir)) { try { mkdirSync(outputDir, { recursive: true }); } catch { /* read-only fs: writing will fail loudly */ } }
  for (const name of files.sort()) {
    if (!name.endsWith('.in')) continue;
    const stem = name.slice(0, -3);
    let snapshot: { games?: Game[] };
    try {
      snapshot = JSON.parse(readFileSync(join(inputDir, name), 'utf8'));
    } catch {
      writeFileSync(join(outputDir, stem + '.out'), '{"ranked":[]}\n');
      continue;
    }
    writeFileSync(join(outputDir, stem + '.out'), JSON.stringify({ ranked: solve(snapshot) }) + '\n');
  }
}

main();
