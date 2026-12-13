import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

/**
 * Starting other programs the same way on Windows, macOS and Linux. Windows runs neither
 * bash scripts nor node_modules/.bin shims from Node, has npm only as npm.cmd, and has no
 * zip, unzip or process groups, so every script goes through these helpers.
 */

const isWindows = process.platform === 'win32';

/**
 * The bundled playwright-cli, as Node and its script.
 *
 * @param {string} root the plugin folder, or a workspace whose node_modules links to it
 * @returns {[string, string]}
 */
export function playwrightCli(root) {
    return [process.execPath, join(root, 'node_modules', '@playwright', 'cli', 'playwright-cli.js')];
}

/**
 * The bundled Playwright test runner, as Node and its script.
 *
 * @param {string} root the plugin folder, or a workspace whose node_modules links to it
 * @returns {[string, string]}
 */
export function playwright(root) {
    return [process.execPath, join(root, 'node_modules', '@playwright', 'test', 'cli.js')];
}

/**
 * Runs the bundled playwright-cli and waits for it.
 *
 * @param {string} root
 * @param {string[]} args
 * @param {import('node:child_process').SpawnSyncOptions} [options]
 */
export function runPlaywrightCli(root, args, options = {}) {
    const [command, script] = playwrightCli(root);
    return spawnSync(command, [script, ...args], { encoding: 'utf8', windowsHide: true, ...options });
}

/**
 * Options for starting npm: on Windows it is npm.cmd, which Node starts only through a shell.
 * Only fixed arguments are ever passed, so the shell sees no outside text.
 *
 * @param {NodeJS.Platform} [platform]
 * @returns {{ shell: boolean, windowsHide: boolean }}
 */
export function npmOptions(platform = process.platform) {
    return { shell: platform === 'win32', windowsHide: true };
}

/**
 * Runs npm with fixed arguments and waits for it.
 *
 * @param {string[]} args
 * @param {import('node:child_process').SpawnSyncOptions} [options]
 */
export function runNpm(args, options = {}) {
    return spawnSync('npm', args, { ...options, ...npmOptions() });
}

/**
 * The kind of folder link to make: Windows makes a junction without admin rights,
 * while a directory symlink needs them.
 *
 * @param {NodeJS.Platform} [platform]
 * @returns {'junction' | 'dir'}
 */
export function linkType(platform = process.platform) {
    return platform === 'win32' ? 'junction' : 'dir';
}

/**
 * The last part of a path written with either slash.
 *
 * @param {string} path
 * @returns {string}
 */
export function fileName(path) {
    return path.split(/[\\/]/).at(-1) ?? path;
}

/**
 * Stops a process and everything it started. Elsewhere a detached child leads its own
 * process group; Windows has none, so taskkill stops the tree.
 *
 * @param {number | undefined} pid
 */
export function killTree(pid) {
    if (!pid) {
        return;
    }
    if (isWindows) {
        spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
        return;
    }
    try {
        process.kill(-pid, 'SIGTERM');
    } catch {
        try {
            process.kill(pid, 'SIGTERM');
        } catch {
            // Already gone.
        }
    }
}

/**
 * Windows' own tar (bsdtar), which reads and writes zip files. Git Bash puts its GNU tar,
 * which cannot, earlier on the PATH, so it is named by its full path.
 *
 * @returns {string}
 */
function windowsTar() {
    return join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe');
}

/**
 * Packs entries of a folder into a zip.
 *
 * @param {{ cwd: string, target: string, entries: string[], exclude?: string[] }} options
 *   entries and exclude patterns are relative to cwd, written with forward slashes
 * @returns {string | null} an error message, or null on success
 */
export function zipFolder({ cwd, target, entries, exclude = [] }) {
    const result = isWindows
        ? spawnSync(windowsTar(), ['-a', '-c', '-f', target, ...exclude.flatMap((pattern) => ['--exclude', pattern]), ...entries], {
              cwd,
              encoding: 'utf8',
              windowsHide: true,
          })
        : spawnSync('zip', ['-qr', target, ...entries, ...(exclude.length > 0 ? ['-x', ...exclude] : [])], { cwd, encoding: 'utf8' });
    if (result.error || result.status !== 0) {
        const tool = isWindows ? "Windows' tar" : 'the "zip" command (is it installed?)';
        return `Could not create the zip with ${tool}: ${result.error?.message ?? result.stderr}`;
    }
    return null;
}

/**
 * The file names inside a zip, or null if it cannot be read.
 *
 * @param {string} path
 * @returns {string[] | null}
 */
export function listZip(path) {
    const result = isWindows
        ? spawnSync(windowsTar(), ['-t', '-f', path], { encoding: 'utf8', windowsHide: true })
        : spawnSync('unzip', ['-Z1', path], { encoding: 'utf8' });
    if (result.error || result.status !== 0) {
        return null;
    }
    return result.stdout.split(/\r?\n/).filter(Boolean);
}

/**
 * One file from a zip, as text.
 *
 * @param {string} path
 * @param {string} entry
 * @returns {string}
 */
export function readZipEntry(path, entry) {
    const options = { encoding: /** @type {const} */ ('utf8'), maxBuffer: 32 * 1024 * 1024, windowsHide: true };
    const result = isWindows ? spawnSync(windowsTar(), ['-x', '-O', '-f', path, entry], options) : spawnSync('unzip', ['-p', path, entry], options);
    return result.stdout ?? '';
}
