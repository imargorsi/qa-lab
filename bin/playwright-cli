#!/usr/bin/env node
// Runs the playwright-cli bundled with qa-pilot, so every tester uses the same version.
// A Node script rather than a shell script, so it runs the same on Windows.
import { spawnSync } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(realpathSync(fileURLToPath(import.meta.url))));
const cli = join(root, 'node_modules', '@playwright', 'cli', 'playwright-cli.js');

if (!existsSync(cli)) {
    console.error("qa-pilot: Playwright isn't installed yet. Run: qa-pilot doctor --fix");
    process.exit(127);
}

const result = spawnSync(process.execPath, [cli, ...process.argv.slice(2)], { stdio: 'inherit', windowsHide: true });
process.exit(result.status ?? 1);
