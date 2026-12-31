// Build / pre-flight check for Rate Your Professor.
// There is no bundler: the client is plain HTML/CSS/JS served from public/.
// This script validates syntax of every server module, client module and the
// inline script of the single-file control app, and makes sure the data
// directory can be created. It exits non-zero on any problem.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const failures = [];

function checkFile(filePath) {
  try {
    execFileSync(process.execPath, ['--check', filePath], { stdio: 'pipe' });
    console.log(`  ok   ${path.relative(ROOT, filePath)}`);
  } catch (err) {
    failures.push(`${path.relative(ROOT, filePath)}: ${String(err.stderr || err.message).trim()}`);
  }
}

function list(dir, pattern) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...list(full, pattern));
    else if (pattern.test(entry.name)) out.push(full);
  }
  return out;
}

console.log('Checking JavaScript syntax:');
for (const file of list(path.join(ROOT, 'server'), /\.js$/)) checkFile(file);
for (const file of list(path.join(ROOT, 'public'), /\.mjs$/)) checkFile(file);
for (const file of list(path.join(ROOT, 'tests'), /\.test\.js$/)) checkFile(file);

// Inline script of the single-file control app.
const controlApp = path.join(ROOT, 'public', 'control-app.html');
const html = fs.readFileSync(controlApp, 'utf8');
const match = html.match(/<script>([\s\S]*?)<\/script>/);
if (!match) {
  failures.push('public/control-app.html: inline <script> block not found');
} else {
  const tmp = path.join(os.tmpdir(), `ryp-control-app-check-${process.pid}.js`);
  fs.writeFileSync(tmp, match[1]);
  try {
    execFileSync(process.execPath, ['--check', tmp], { stdio: 'pipe' });
    console.log('  ok   public/control-app.html (inline script)');
  } catch (err) {
    failures.push(`public/control-app.html inline script: ${String(err.stderr || err.message).trim()}`);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

// Required public assets.
const required = [
  'public/index.html',
  'public/app.mjs',
  'public/styles.css',
  'public/admin.html',
  'public/admin.mjs',
  'public/control-app.html',
  'public/api-docs.html',
  'public/favicon.svg',
];
for (const rel of required) {
  if (!fs.existsSync(path.join(ROOT, rel))) failures.push(`missing required asset: ${rel}`);
}

// Data directory must be writable (SQLite store).
const dataDir = process.env.DATA_DIR || path.join(ROOT, 'data');
try {
  fs.mkdirSync(dataDir, { recursive: true });
  const probe = path.join(dataDir, `.write-test-${process.pid}`);
  fs.writeFileSync(probe, 'ok');
  fs.rmSync(probe, { force: true });
  console.log(`  ok   data directory: ${dataDir}`);
} catch (err) {
  failures.push(`data directory not writable (${dataDir}): ${err.message}`);
}

if (failures.length) {
  console.error('\nBuild check failed:');
  for (const f of failures) console.error(` - ${f}`);
  process.exit(1);
}
console.log('\nBuild check passed.');
