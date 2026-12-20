#!/usr/bin/env node
// Ubuntu 24.04 and later keep programs from making user namespaces unless an
// AppArmor profile allows it, and Electron's sandbox needs them: the built
// application then stops at once ("The SUID sandbox helper binary was found,
// but is not configured correctly"). This prints the profile that allows it
// for the application built in release/linux-unpacked, to be installed once:
//
//   node apps/desktop/scripts/linux-apparmor.mjs | sudo tee /etc/apparmor.d/dranops
//   sudo apparmor_parser -r /etc/apparmor.d/dranops
//
// The sandbox stays on; only the user namespaces it needs are allowed.

import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const executable = fileURLToPath(new URL('../release/linux-unpacked/dranops', import.meta.url));
if (!existsSync(executable)) {
  console.error(`No application at ${executable}: build it first with npm run package.`);
  process.exit(1);
}
if (/["\n]/.test(executable)) {
  console.error(`An AppArmor profile cannot name this path: ${executable}`);
  process.exit(1);
}

let restricted;
try {
  restricted = readFileSync(
    '/proc/sys/kernel/apparmor_restrict_unprivileged_userns',
    'utf8',
  ).trim();
} catch {
  restricted = 'absent';
}
if (restricted !== '1') {
  console.error(
    `This system does not restrict user namespaces (${restricted}): the profile is not needed, and harmless.`,
  );
}

process.stdout.write(
  [
    'abi <abi/4.0>,',
    'include <tunables/global>',
    '',
    `profile dranops "${executable}" flags=(unconfined) {`,
    '  userns,',
    '  include if exists <local/dranops>',
    '}',
    '',
  ].join('\n'),
);
