// Builds web/dist for Cloudflare Pages: the worker as _worker.js/ (index.js, proxy.js), the shell in hovi/, and the shared scripts
// of Hivo Space (../shared, the same files Windows and Android inject) in hovi/shared/.
import { cpSync, mkdirSync, rmSync, copyFileSync, readdirSync } from 'node:fs';
const here = new URL('.', import.meta.url).pathname;
const dist = here + 'dist/';
rmSync(dist, { recursive: true, force: true });
mkdirSync(dist + 'hovi/shared', { recursive: true });
mkdirSync(dist + '_worker.js', { recursive: true }); // a folder: the worker and its proxy client
copyFileSync(here + 'worker.js', dist + '_worker.js/index.js');
copyFileSync(here + 'proxy.js', dist + '_worker.js/proxy.js');
cpSync(here + 'hovi', dist + 'hovi', { recursive: true });
mkdirSync(dist + 'hovi/fonts', { recursive: true });
copyFileSync(here + '../desktop/ui/fonts/Nunito.woff2', dist + 'hovi/fonts/Nunito.woff2');
for (const f of readdirSync(here + '../shared')) if (f.endsWith('.js')) copyFileSync(here + '../shared/' + f, dist + 'hovi/shared/' + f);
console.log('built', dist);
