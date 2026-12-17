// Builds web/dist for Cloudflare Pages: the worker as _worker.js, the shell in hovi/, and the shared scripts
// of Hovi Space (../shared, the same files Windows and Android inject) in hovi/shared/.
import { cpSync, mkdirSync, rmSync, copyFileSync, readdirSync } from 'node:fs';
const here = new URL('.', import.meta.url).pathname;
const dist = here + 'dist/';
rmSync(dist, { recursive: true, force: true });
mkdirSync(dist + 'hovi/shared', { recursive: true });
copyFileSync(here + 'worker.js', dist + '_worker.js');
cpSync(here + 'hovi', dist + 'hovi', { recursive: true });
for (const f of readdirSync(here + '../shared')) if (f.endsWith('.js')) copyFileSync(here + '../shared/' + f, dist + 'hovi/shared/' + f);
console.log('built', dist);
