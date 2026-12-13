import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const pluginRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const skill = (name) => readFileSync(join(pluginRoot, 'skills', name, 'SKILL.md'), 'utf8');

describe('skills: long commands', () => {
    // A run looked stuck for 7 minutes: Claude waited for a finished rerun with
    // `until ! pgrep -f "qa-pilot rerun"`, which matched its own command line.
    for (const name of ['test-feature', 'rerun']) {
        it(`${name} says how to wait for a long command`, () => {
            const text = skill(name);
            assert.match(text, /Bash timeout of 600000 ms/);
            assert.match(text, /completion notice/);
            assert.match(text, /never wait with `pgrep`/i);
        });
    }
});

describe('skills: bugs that show up only sometimes', () => {
    // 20 minutes went on four rounds of fixing tests for a timing-dependent bug.
    it('test-feature gives an intermittent bug one round of test fixes', () => {
        const text = skill('test-feature');
        assert.match(text, /only sometimes/);
        assert.match(text, /one round/);
    });
});

describe('plugin layout: installable from the desktop app and claude.ai', () => {
    // Settings → Plugins refused 1.1.2: "claude.ai refuses a plugin with files in its bin/ folder".
    const skillFiles = () =>
        readdirSync(join(pluginRoot, 'skills'), { recursive: true })
            .filter((file) => String(file).endsWith('.md'))
            .map((file) => [String(file), readFileSync(join(pluginRoot, 'skills', String(file)), 'utf8')]);

    it('has no bin/ folder', () => {
        assert.equal(existsSync(join(pluginRoot, 'bin')), false);
    });

    it('runs its commands from cli/ through Node', () => {
        const qaPilot = spawnSync(process.execPath, [join(pluginRoot, 'cli', 'qa-pilot.mjs'), 'version'], { encoding: 'utf8' });
        assert.equal(qaPilot.status, 0, qaPilot.stderr);
        const cli = spawnSync(process.execPath, [join(pluginRoot, 'cli', 'playwright-cli.mjs'), '--version'], { encoding: 'utf8' });
        assert.equal(cli.status, 0, cli.stderr);
    });

    it('no skill points at bin/', () => {
        for (const [name, text] of skillFiles()) {
            assert.doesNotMatch(text, /\/bin\//, `${name} still points at bin/`);
        }
    });

    it('every skill that runs qa-pilot says how to start it, since it is not on PATH', () => {
        for (const name of readdirSync(join(pluginRoot, 'skills'))) {
            const text = skill(name);
            if (/`qa-pilot /.test(text)) {
                assert.match(text, /node "\$\{CLAUDE_PLUGIN_ROOT\}\/cli\/qa-pilot\.mjs"/, `${name} runs qa-pilot without saying how`);
            }
        }
    });

    it('run start tells Claude to drive the browser through cli/playwright-cli.mjs', () => {
        const source = readFileSync(join(pluginRoot, 'scripts', 'run.mjs'), 'utf8');
        assert.match(source, /cli\/playwright-cli\.mjs/);
    });
});
