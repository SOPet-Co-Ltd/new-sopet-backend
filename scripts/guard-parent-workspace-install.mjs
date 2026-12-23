import { existsSync, readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const parentPkgPath = join(repoRoot, '..', 'package.json');

function workspacePatterns(pkg) {
  const ws = pkg.workspaces;
  if (!ws) return [];
  if (Array.isArray(ws)) return ws;
  if (typeof ws === 'object' && Array.isArray(ws.packages)) return ws.packages;
  return [];
}

function directoryMatchesWorkspace(dirName, pattern) {
  if (pattern === dirName) return true;
  if (pattern.endsWith(`/${dirName}`)) return true;
  if (pattern.includes('*')) {
    const re = new RegExp(
      `^${pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`,
    );
    return re.test(dirName);
  }
  return false;
}

function isListedWorkspaceMember(pkg, dirName) {
  const patterns = workspacePatterns(pkg);
  if (patterns.length === 0) return false;
  return patterns.some((pattern) => directoryMatchesWorkspace(dirName, pattern));
}

if (!existsSync(parentPkgPath)) {
  process.exit(0);
}

let pkg;
try {
  pkg = JSON.parse(readFileSync(parentPkgPath, 'utf8'));
} catch {
  process.exit(0);
}

const dirName = basename(repoRoot);
if (!isListedWorkspaceMember(pkg, dirName)) {
  process.exit(0);
}

console.error(`Do not run yarn install in this app while it is a Yarn workspace under the new-sopet app root.
Hoisting into the parent node_modules can break the NestJS backend (duplicate typeorm).

From the new-sopet app directory (parent of this repo), run:

  yarn install:apps

If you cloned only this repository, yarn install here is unchanged — this guard does not apply.
`);
process.exit(1);
