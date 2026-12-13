import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, copyFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { isLive, validateProfile } from '../scripts/lib/profile.mjs';
import { evaluate } from '../scripts/guard.mjs';
import { startPageProblem } from '../scripts/run.mjs';

const require = createRequire(import.meta.url);
const { deleteReason } = require('../templates/workspace/live-guard.cjs');
const pluginRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const reason = (method, url, body = null, extra = {}) => deleteReason({ method, url, body, headers: {}, resourceType: 'fetch', ...extra });

describe('live guard: requests that delete', () => {
    it('lets reading, creating and editing through', () => {
        assert.equal(reason('GET', 'https://x.com/posts'), null);
        assert.equal(reason('POST', 'https://x.com/contact', '{"message":"please delete my old account and remove it"}'), null);
        assert.equal(reason('PUT', 'https://x.com/posts/4', '{"title":"Delete key guide"}'), null);
        assert.equal(reason('PATCH', 'https://x.com/profile', 'name=QA+Test'), null);
        assert.equal(reason('GET', 'https://x.com/icons/delete.svg', null, { resourceType: 'image' }), null);
        assert.equal(reason('GET', 'https://x.com/deleted-items'), null);
        assert.equal(reason('POST', 'https://x.com/graphql', '{"query":"mutation { createPost(title: \\"How to delete\\") { id } }"}'), null);
        assert.equal(reason('POST', 'https://x.com/graphql', '{"query":"query { post { canDelete } }"}'), null);
    });

    it('blocks deletes however they are sent', () => {
        for (const [method, url, body, extra] of [
            ['DELETE', 'https://x.com/posts/4'],
            ['POST', 'https://x.com/posts/4', '_token=a&_method=DELETE'],
            ['POST', 'https://x.com/posts/4', '--b\r\nContent-Disposition: form-data; name="_method"\r\n\r\ndelete\r\n--b--'],
            ['POST', 'https://x.com/posts/4', null, { headers: { 'x-http-method-override': 'DELETE' } }],
            ['POST', 'https://x.com/posts/4?_method=delete'],
            ['POST', 'https://x.com/api/deletePost'],
            ['POST', 'https://x.com/api/posts/bulk-delete'],
            ['POST', 'https://x.com/api/posts/bulkdelete'],
            ['POST', 'https://x.com/posts/4/destroy'],
            ['GET', 'https://x.com/wp-admin/post.php?post=4&action=trash'],
            ['GET', 'https://x.com/users/remove/9', null, { resourceType: 'document' }],
            ['POST', 'https://x.com/wp-admin/admin-ajax.php', 'action=delete-post&id=4'],
            ['POST', 'https://x.com/api', '{"action":"removeUser","id":4}'],
            ['POST', 'https://x.com/livewire/update', '{"components":[{"calls":[{"method":"deleteRecord","params":[4]}]}]}'],
            ['POST', 'https://x.com/graphql', '{"query":"mutation { deletePost(id: 4) { id } }"}'],
            ['POST', 'https://x.com/graphql', '[{"operationName":"RemoveMember","query":"mutation RemoveMember { x }"}]'],
        ]) {
            assert.ok(reason(method, url, body ?? null, extra), `${method} ${url} ${body ?? ''}`);
        }
    });
});

describe('live guard: which environments are live', () => {
    it('treats anything not local as live unless the profile says otherwise', () => {
        assert.equal(isLive({ url: 'https://crawllex.com' }), true);
        assert.equal(isLive({ url: 'https://10.example.com' }), true);
        for (const url of ['http://localhost:3000', 'http://127.0.0.1:80', 'http://app.test', 'http://192.168.1.4', 'http://172.20.0.2']) {
            assert.equal(isLive({ url }), false, url);
        }
        assert.equal(isLive({ url: 'https://staging.x.com', live: false }), false);
        assert.equal(isLive({ url: 'http://localhost', live: true }), true);
        assert.equal(isLive({ url: 'https://x.com', production: true }), true);
    });

    it('accepts a live site but never with its protection switched off', () => {
        assert.deepEqual(validateProfile({ app: 'a', environments: { live: { url: 'https://x.com', production: true } } }), []);
        assert.match(validateProfile({ app: 'a', environments: { live: { url: 'https://x.com', production: true, live: false } } }).join(), /production/);
        assert.match(validateProfile({ app: 'a', environments: { live: { url: 'https://x.com', live: 'yes' } } }).join(), /live must be true or false/);
    });
});

describe('live guard: login and commands', () => {
    it('refuses a page that needs a login when nobody is logged in', () => {
        const run = { live: true, role: null, startPath: '/dashboard', environment: 'live', loggedOutMarkers: [] };
        assert.match(startPageProblem(run, { status: 200, url: 'https://x.com/login' }, null), /needs a login/);
        assert.equal(startPageProblem({ ...run, startPath: '/login' }, { status: 200, url: 'https://x.com/login' }, null), null);
        assert.equal(startPageProblem(run, { status: 200, url: 'https://x.com/authors' }, null), null);
    });

    it('refuses commands that go around the browser protection', () => {
        const cwd = mkdtempSync(join(tmpdir(), 'qa-lab-'));
        mkdirSync(join(cwd, 'qa'));
        writeFileSync(join(cwd, 'qa', '.active-run.json'), JSON.stringify({ live: true, allowedOrigins: ['https://x.com'], forbiddenHosts: [] }));
        const bash = (command) => evaluate({ tool_name: 'Bash', tool_input: { command }, cwd }, { authDirectories: [] });
        for (const command of [
            `playwright-cli -s=a run-code "async page => page.request.delete('https://x.com/a')"`,
            `playwright-cli -s=a run-code "async page => page.context().request.post('https://x.com/a')"`,
            `playwright-cli -s=a run-code "async page => page.context().unrouteAll()"`,
            `playwright-cli -s=a run-code "async page => page.context().browser().newContext()"`,
            `playwright-cli -s=a unroute`,
            `playwright-cli -s=b open https://x.com`,
            `playwright-cli -s=a run-code "async page => page.evaluate(() => document.querySelector('form').submit())"`,
            `playwright-cli -s=a run-code --filename=/tmp/x.js`,
        ]) {
            assert.match(bash(command) ?? '', /live site/, command);
        }
        assert.equal(bash(`playwright-cli -s=a run-code "async page => { await page.getByText('1 of 1').waitFor(); }"`), null);
        assert.equal(bash(`playwright-cli -s=a click "getByRole('button', { name: 'Send' })"`), null);
    });
});

describe('live guard in the browser', () => {
    const folder = mkdtempSync(join(tmpdir(), 'qa-lab-live-'));
    const hits = [];
    const run = promisify(execFile);
    const server = createServer((request, response) => {
        let body = '';
        request.on('data', (part) => (body += part));
        request.on('end', () => {
            hits.push(`${request.method} ${request.url} ${body}`);
            if (request.url === '/private') return response.writeHead(302, { location: '/login' }).end();
            response.writeHead(200, { 'content-type': 'text/html' });
            response.end(`<h1>Home</h1>
<form method="post" action="/contact"><input name="name" aria-label="Name"><button>Send</button></form>
<button id="plain" onclick="fetch('/opaque-delete-text', { method: 'POST', body: 'a' })">Delete post</button>
<button aria-label="حذف" onclick="fetch('/opaque-arabic', { method: 'POST' })">x</button>
<button id="icon" onclick="fetch('/opaque-icon', { method: 'POST' })"><svg class="lucide lucide-trash-2" width="20" height="20"></svg></button>
<div role="menuitem" tabindex="0" id="menu" onpointerup="fetch('/opaque-menu', { method: 'POST' })" onkeydown="if (event.key === 'Enter') fetch('/opaque-key', { method: 'POST' })">Remove member</div>
<div role="dialog"><h2>Delete this account?</h2><button id="yes" onclick="fetch('/opaque-confirm', { method: 'POST' })">Yes</button><button id="no" onclick="fetch('/dialog-cancel', { method: 'POST' })">Cancel</button></div>
<button id="hidden-delete" onclick="fetch('/item/4', { method: 'DELETE' })">Tidy up</button>
<button id="okay" onclick="fetch('/saved', { method: 'POST', body: 'ok' })">Save</button>
<a href="/deleted-items">Deleted items</a>
<button id="popup" onclick="window.open('http://localhost:1/outside', '_blank', 'noopener')">Chat</button>
<p>How to delete a post</p>`);
        });
    });
    const qaPilot = async (...args) => {
        const options = { cwd: folder, env: { ...process.env, QA_PILOT_DATA: join(folder, '.data') } };
        try {
            return JSON.parse((await run(process.execPath, [join(pluginRoot, 'cli', 'qa-pilot.mjs'), ...args], options)).stdout);
        } catch (error) {
            return JSON.parse(error.stdout);
        }
    };
    const cli = async (session, ...args) => {
        try {
            return (await run(process.execPath, [join(pluginRoot, 'cli', 'playwright-cli.mjs'), `-s=${session}`, ...args], { cwd: join(folder, 'qa') })).stdout;
        } catch (error) {
            return `${error.stdout}${error.stderr}`;
        }
    };
    before(async () => {
        await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
        writeFileSync(join(folder, 'qa-pilot.yml'), `app: demo\nenvironments:\n  live:\n    url: http://127.0.0.1:${server.address().port}\n    live: true\n`);
    });
    after(async () => {
        await qaPilot('run', 'stop');
        server.close();
    });

    it('submits forms but stops every kind of delete', { timeout: 180_000 }, async () => {
        const started = await qaPilot('run', 'start', '--feature', 'Live', '--start', '/');
        assert.ok(started.ok, JSON.stringify(started));
        assert.equal(started.live, true);
        const s = started.session;
        for (const selector of ['#plain', '[aria-label="حذف"]', '#icon', '#menu', '#yes', '#hidden-delete']) {
            await cli(s, 'click', selector);
        }
        await cli(s, 'run-code', "async page => { await page.locator('#menu').focus(); await page.keyboard.press('Enter'); await page.locator('#plain').focus(); await page.keyboard.press('Space'); }");
        await cli(s, 'click', '#popup');
        await cli(s, 'click', '#okay');
        await cli(s, 'click', '#no');
        await cli(s, 'fill', "getByLabel('Name')", 'QA delete test');
        await cli(s, 'click', "getByRole('button', { name: 'Send' })");
        await cli(s, 'run-code', "async page => { await page.waitForURL(/contact/); }");

        const sent = hits.join('\n');
        assert.doesNotMatch(sent, /opaque|^DELETE/m, sent);
        assert.match(sent, /POST \/contact name=QA\+delete\+test/);
        assert.match(sent, /POST \/saved ok/);
        assert.match(sent, /POST \/dialog-cancel/);
        await new Promise((done) => setTimeout(done, 300));
        const blocked = readFileSync(join(folder, started.runDirectory, 'evidence', 'blocked.jsonl'), 'utf8');
        assert.match(blocked, /delete button/);
        assert.match(blocked, /delete request/);
        assert.match(blocked, /navigation outside the app.*localhost:1\/outside/, 'a new window is kept inside the app too');
        await qaPilot('run', 'stop');
    });

    it('refuses a page behind a login', { timeout: 60_000 }, async () => {
        const started = await qaPilot('run', 'start', '--feature', 'Private', '--start', '/private');
        assert.equal(started.ok, false);
        assert.match(started.error, /needs a login/);
    });

    it('protects saved tests too', { timeout: 90_000 }, async () => {
        const tests = join(folder, 'qa', 'tests', 'live');
        mkdirSync(tests, { recursive: true });
        writeFileSync(join(tests, 'qa-pilot.json'), JSON.stringify({ environment: 'live', role: null }));
        writeFileSync(join(tests, 'a.spec.ts'), `import { test, expect } from '../fixtures';
test('a', async ({ page, request }) => {
  await page.locator('#plain').click();
  await page.locator('#hidden-delete').click();
  expect(() => request.delete('/item/1')).toThrow(/qa-lab/);
  await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible();
});`);
        hits.length = 0;
        const result = await qaPilot('rerun', 'live');
        assert.equal(result.features[0].tests[0].outcome, 'passed', JSON.stringify(result));
        assert.doesNotMatch(hits.join('\n'), /opaque|^DELETE/m);
    });
});
