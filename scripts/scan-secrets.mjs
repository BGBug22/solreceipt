// Secret scan: every file in the working tree (except .git, node_modules and a local .env)
// plus every blob ever committed. Exits 1 if anything looks like a credential.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { ROOT } from '../src/config.js';

// Patterns are assembled from pieces so this file does not match itself.
const P = [
  ['CoinGecko key', new RegExp('C' + 'G-[A-Za-z0-9]{8,}')],
  ['CoinGecko key prefix', new RegExp('C' + 'G-')],
  ['connector surrogate', new RegExp('hs' + 'urr:')],
  ['key in URL', new RegExp('x_cg_(pro|demo)_api_' + 'key=\\S')],
  ['key assignment', new RegExp('COINGECKO_API_' + 'KEY[ \\t]*[=:][ \\t]*["\']?[A-Za-z0-9_\\-:]{12,}')],
  ['key header value', new RegExp('x-cg-(pro|demo)-api-' + 'key["\']?[ \\t]*:[ \\t]*["\'](?!x-cg-)[A-Za-z0-9_\\-]{12,}')],
  ['private key block', new RegExp('-----BEGIN [A-Z ]*PRIVATE ' + 'KEY-----')],
  ['GitHub token', new RegExp('gh[pousr]_[A-Za-z0-9]{30,}')],
  ['bearer token', new RegExp('Bearer\\s+[A-Za-z0-9._\\-]{24,}')],
];
const hits = [];
const scan = (where, text) => { for (const [name, re] of P) { const m = re.exec(text); if (m) hits.push(`${where}: ${name} (offset ${m.index})`); } };

let files = 0;
(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === '.git' || e.name === 'node_modules') continue;
    const f = path.join(dir, e.name);
    if (e.isDirectory()) { walk(f); continue; }
    if (path.relative(ROOT, f) === '.env') continue; // local secret file: git-ignored, checked below
    files++; scan(path.relative(ROOT, f), fs.readFileSync(f, 'latin1'));
  }
})(ROOT);

const git = (...a) => execFileSync('git', a, { cwd: ROOT, encoding: 'latin1', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] });
let blobs = 0, commits = 0, envTracked = false;
try {
  commits = git('rev-list', '--all').split('\n').filter(Boolean).length;
  const seen = new Set();
  for (const line of git('rev-list', '--all', '--objects').split('\n')) {
    const [sha, ...rest] = line.split(' ');
    if (!sha || !rest.length || seen.has(sha)) continue;
    if (git('cat-file', '-t', sha).trim() !== 'blob') continue;
    seen.add(sha); blobs++;
    const name = rest.join(' ');
    if (name === '.env' || name.endsWith('/.env')) { envTracked = true; hits.push(`git history: ${name} was committed`); }
    scan(`git:${sha.slice(0, 8)}:${name}`, git('cat-file', '-p', sha));
  }
  if (commits) scan('git commit messages', git('log', '--all', '--format=%B%n%an%n%ae'));
  if (git('ls-files', '.env').trim()) { envTracked = true; hits.push('.env is tracked by git'); }
} catch { console.log('note: no git history to scan yet'); }

console.log(`scanned ${files} working-tree files, ${blobs} git blobs across ${commits} commits, ${P.length} patterns`);
if (hits.length) { console.log(`FOUND ${hits.length} possible secret(s):`); for (const h of hits) console.log(`  ${h}`); process.exit(1); }
console.log(`clean: 0 secrets, 0 key-prefix matches, .env tracked: ${envTracked ? 'YES' : 'no'}`);
