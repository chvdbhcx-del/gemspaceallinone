// Playwright from the repo's node_modules (CI: npm install --no-save playwright@<pinned>) or a global install.
'use strict';
try { module.exports = require('playwright'); } catch (e) {
  const { execSync } = require('child_process');
  module.exports = require(require('path').join(execSync('npm root -g').toString().trim(), 'playwright'));
}
