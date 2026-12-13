import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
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
