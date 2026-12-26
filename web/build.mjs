// Builds web/dist for Cloudflare Pages: the worker as _worker.js/ (index.js, proxy.js, ai.js), the shell in hovi/, and the shared scripts
// of Hivo Space (../shared, the same files Windows and Android inject) in hovi/shared/.
import { cpSync, mkdirSync, rmSync, copyFileSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
const here = new URL('.', import.meta.url).pathname;
const dist = here + 'dist/';
rmSync(dist, { recursive: true, force: true });
mkdirSync(dist + 'hovi/shared', { recursive: true });
mkdirSync(dist + '_worker.js', { recursive: true }); // a folder: the worker and its proxy client
copyFileSync(here + 'worker.js', dist + '_worker.js/index.js');
for (const f of ['proxy.js', 'ai.js']) copyFileSync(here + f, dist + '_worker.js/' + f);
cpSync(here + 'hovi', dist + 'hovi', { recursive: true });
// the version the settings show and the sign-in report carries: the build's date and commit
const version = new Date().toISOString().slice(0, 10).replaceAll('-', '.') + (process.env.GITHUB_SHA ? ' (' + process.env.GITHUB_SHA.slice(0, 7) + ')' : '');
const app = readFileSync(here + 'hovi/app.js', 'utf8');
if (!app.includes("var VERSION = 'dev'")) throw new Error('hovi/app.js: VERSION not found');
writeFileSync(dist + 'hovi/app.js', app.replace("var VERSION = 'dev'", "var VERSION = '" + version + "'"));
mkdirSync(dist + 'hovi/fonts', { recursive: true });
copyFileSync(here + '../desktop/ui/fonts/Nunito.woff2', dist + 'hovi/fonts/Nunito.woff2');
// «По номерам»: the same rules as in the Windows rail
copyFileSync(here + '../desktop/ui/numbers.js', dist + 'hovi/numbers.js');
for (const f of readdirSync(here + '../shared')) if (f.endsWith('.js')) copyFileSync(here + '../shared/' + f, dist + 'hovi/shared/' + f);
console.log('built', dist);
