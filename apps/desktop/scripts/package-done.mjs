#!/usr/bin/env node
// Says where the application just built is, and what is left to do with it
// on this platform. Nothing is installed or changed here.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const release = fileURLToPath(new URL('../release', import.meta.url));
const repository = fileURLToPath(new URL('../../..', import.meta.url));
/** From the repository's root, where the user ran the command. */
const shown = (file) => path.relative(repository, file);

const lines = [];
if (process.platform === 'win32') {
  const installer = readdirSync(release).find((f) => f.endsWith('.exe'));
  if (installer === undefined) throw new Error(`No installer in ${release}.`);
  lines.push(`Built: ${shown(path.join(release, installer))}`);
  lines.push('Run it to install Dranops for your account. Windows may warn that it is not signed.');
} else if (process.platform === 'darwin') {
  const folder = readdirSync(release).find((f) => existsSync(path.join(release, f, 'Dranops.app')));
  if (folder === undefined) throw new Error(`No application in ${release}.`);
  lines.push(`Built: ${shown(path.join(release, folder, 'Dranops.app'))}`);
  lines.push('Move it to /Applications, or open it where it is.');
} else {
  const executable = path.join(release, 'linux-unpacked', 'dranops');
  if (!existsSync(executable)) throw new Error(`No application at ${executable}.`);
  lines.push(`Built: ${shown(executable)}`);
  let restricted = '';
  try {
    restricted = readFileSync(
      '/proc/sys/kernel/apparmor_restrict_unprivileged_userns',
      'utf8',
    ).trim();
  } catch {
    // No such rule on this system.
  }
  if (restricted === '1') {
    lines.push(
      'This system restricts user namespaces (Ubuntu 24.04 and later): once, allow them to Dranops',
      "for Electron's sandbox, then start it:",
      '  node apps/desktop/scripts/linux-apparmor.mjs | sudo tee /etc/apparmor.d/dranops',
      '  sudo apparmor_parser -r /etc/apparmor.d/dranops',
    );
  }
}
console.log(`\n${lines.join('\n')}`);
