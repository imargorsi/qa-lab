import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { evaluate, fromGitBash } from '../scripts/guard.mjs';
import {
    fileName,
    killTree,
    linkType,
    listZip,
    npmOptions,
    playwright,
    playwrightCli,
    readZipEntry,
    runPlaywrightCli,
    zipFolder,
} from '../scripts/lib/commands.mjs';

const pluginRoot = dirname(dirname(fileURLToPath(import.meta.url)));

describe('Windows: starting tools through Node', () => {
    it('starts playwright-cli and playwright as Node scripts, never as shell scripts or .bin shims', () => {
        const [cliCommand, cliScript] = playwrightCli(pluginRoot);
        assert.equal(cliCommand, process.execPath);
        assert.ok(existsSync(cliScript), cliScript);
        const [command, script] = playwright(pluginRoot);
        assert.equal(command, process.execPath);
        assert.ok(existsSync(script), script);
    });

    it('runs the bundled playwright-cli', () => {
        const result = runPlaywrightCli(pluginRoot, ['--version']);
        assert.equal(result.status, 0, result.stderr);
        assert.match(result.stdout.trim(), /^\d+\.\d+\.\d+/);
    });

    it('no script starts a bash wrapper, a .bin shim or a Unix-only command', () => {
        const folders = [join(pluginRoot, 'scripts'), join(pluginRoot, 'scripts', 'lib')];
        for (const folder of folders) {
            for (const name of readdirSync(folder).filter((file) => file.endsWith('.mjs') && file !== 'commands.mjs')) {
                const source = readFileSync(join(folder, name), 'utf8');
                assert.doesNotMatch(source, /'bin',\s*'playwright-cli'/, `${name} starts bin/playwright-cli`);
                assert.doesNotMatch(source, /'\.bin'/, `${name} starts a node_modules/.bin shim`);
                assert.doesNotMatch(source, /spawnSync\('(?:zip|unzip|npm)'/, `${name} starts zip, unzip or npm directly`);
                assert.doesNotMatch(source, /process\.kill\(-/, `${name} kills a process group, which Windows cannot`);
            }
        }
    });

    it('runs npm through the shell only on Windows, where npm is npm.cmd', () => {
        assert.equal(npmOptions('win32').shell, true);
        assert.equal(npmOptions('linux').shell, false);
    });

    it('links the workspace to the plugin with a junction on Windows, which needs no admin rights', () => {
        assert.equal(linkType('win32'), 'junction');
        assert.equal(linkType('linux'), 'dir');
    });

    it('names a file from a path with either slash', () => {
        assert.equal(fileName('qa\\tests\\checkout\\pay.spec.ts'), 'pay.spec.ts');
        assert.equal(fileName('qa/tests/checkout/pay.spec.ts'), 'pay.spec.ts');
    });
});

describe('Windows: zip files without the zip command', () => {
    it('packs a folder, leaves out what is excluded, and reads an entry back', () => {
        const base = mkdtempSync(join(tmpdir(), 'qa-pilot-zip-'));
        const folder = join(base, 'run-1');
        mkdirSync(join(folder, 'test-results'), { recursive: true });
        writeFileSync(join(folder, 'report.html'), '<p>hello</p>');
        writeFileSync(join(folder, 'explore.log'), 'noise');
        writeFileSync(join(folder, 'test-results', 'x.txt'), 'noise');
        const target = join(base, 'run-1.zip');

        const error = zipFolder({ cwd: base, target, entries: ['run-1'], exclude: ['run-1/test-results/*', 'run-1/explore.log'] });
        assert.equal(error, null);

        const entries = listZip(target);
        assert.ok(entries.includes('run-1/report.html'), entries.join(', '));
        assert.ok(!entries.some((entry) => entry.includes('explore.log') || entry.includes('x.txt')), entries.join(', '));
        assert.equal(readZipEntry(target, 'run-1/report.html'), '<p>hello</p>');
    });
});

describe('Windows: stopping a browser', () => {
    it('kills a detached process and the processes it started', async () => {
        const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { detached: true, stdio: 'ignore', windowsHide: true });
        const exited = new Promise((resolve) => child.on('exit', resolve));
        killTree(child.pid);
        await exited;
    });
});

describe('Windows: the guard keeps saved logins private', () => {
    const authDirectories = ['C:\\Users\\Tester\\AppData\\plugin-data\\auth'];

    it('catches the Git Bash spelling of the login folder', () => {
        const reason = evaluate({ tool_name: 'Bash', tool_input: { command: 'cat /c/Users/Tester/AppData/plugin-data/auth/app/local/owner.json' } }, { authDirectories });
        assert.match(reason ?? '', /saved logins private/);
    });

    it('catches forward slashes and another letter case', () => {
        const reason = evaluate({ tool_name: 'Bash', tool_input: { command: 'type c:/users/tester/appdata/plugin-data/auth/app/owner.json' } }, { authDirectories });
        assert.match(reason ?? '', /saved logins private/);
    });

    it('catches a Read of a login file in another letter case', () => {
        const reason = evaluate(
            { tool_name: 'Read', tool_input: { file_path: 'c:\\users\\tester\\AppData\\plugin-data\\auth\\app\\owner.json' } },
            { authDirectories },
        );
        assert.match(reason ?? '', /saved logins private/);
    });

    it('reads a Git Bash cd as the Windows folder it names', () => {
        assert.equal(fromGitBash('/c/Users/Tester/app', 'win32'), 'C:/Users/Tester/app');
        assert.equal(fromGitBash('/d', 'win32'), 'D:/');
        assert.equal(fromGitBash('/c/Users/Tester/app', 'linux'), '/c/Users/Tester/app');
        assert.equal(fromGitBash('/tmp/app', 'win32'), '/tmp/app');
    });

    it('catches a session file named with backslashes', () => {
        const reason = evaluate({ tool_name: 'Bash', tool_input: { command: 'cat .qa-lab\\auth\\owner.json' } }, { authDirectories: [] });
        assert.match(reason ?? '', /saved logins private/);
    });
});
