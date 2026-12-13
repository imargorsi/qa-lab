#!/usr/bin/env node
// QA Pilot's PreToolUse guard. It keeps Claude away from saved logins and stops explicit
// navigation away from the app under test. The browser enforces the same origins itself
// (templates/workspace/fixtures.ts); this catches the attempt before it is made and tells
// Claude why. It never blocks anything outside QA Pilot's concerns and fails open on errors.
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

/** playwright-cli commands that would hand Claude cookies or a whole session. */
const SECRET_COMMANDS = ['state-save', 'state-load', 'cookie-list', 'cookie-get'];
/** Ways around the browser's delete protection, refused while a live site is tested. */
const LIVE_BYPASSES = [
    { pattern: /\brequest\s*(?:\(\s*\))?\s*(?:\?\.|\.|\[)/, why: 'a direct request' },
    { pattern: /\bunroute/i, why: 'removing request rules' },
    { pattern: /\bnewContext\b|\.browser\s*\(/, why: 'opening another browser' },
    { pattern: /\bplaywright-cli\b[^;&|]*\sopen(?:\s|$)/, why: 'opening another browser' },
    { pattern: /\.(?:requestSubmit|submit)\s*\(/, why: 'submitting a form by script' },
    { pattern: /\brun-code\b[^;&|]*--filename/, why: 'code from a file' },
];
/** playwright-cli commands that take a URL to open. */
const NAVIGATION_COMMANDS = ['open', 'goto', 'tab-new'];

/**
 * @param {{ tool_name?: string, tool_input?: Record<string, any>, cwd?: string }} input
 * @param {{ authDirectories: string[] }} context
 * @returns {string | null} the reason to deny, or null to let the call through
 */
export function evaluate(input, { authDirectories }) {
    const toolInput = input.tool_input ?? {};
    const authForms = authDirectories.flatMap(directoryForms);

    if (input.tool_name === 'Read' || input.tool_name === 'Edit' || input.tool_name === 'Write') {
        const paths = typeof toolInput.file_path === 'string' ? [comparable(toolInput.file_path), comparable(absolute(toolInput.file_path))] : [];
        if (paths.some((path) => authForms.some((form) => path.startsWith(form)))) {
            return 'QA Pilot keeps saved logins private: Claude never reads or changes session files. Use qa-pilot login or qa-pilot session instead.';
        }
        return null;
    }

    if (input.tool_name !== 'Bash' || typeof toolInput.command !== 'string') {
        return null;
    }
    const command = toolInput.command;

    const commandText = comparable(command);
    const touchesAuthDirectory = authForms.some((form) => commandText.includes(form));
    const looksLikeSessionFile = /qa-(?:pilot|lab)/.test(command) && /[\\/]auth[\\/]\S+\.json/.test(command);
    if (touchesAuthDirectory || looksLikeSessionFile) {
        return 'QA Pilot keeps saved logins private: commands must not touch session files. Use qa-pilot login or qa-pilot session instead.';
    }

    if (!/\bplaywright-cli\b/.test(command)) {
        return null;
    }

    const words = command.split(/\s+/);
    const activeRun = readActiveRun([...cdTargets(command, input.cwd), input.cwd]);
    if (activeRun?.live) {
        const around = LIVE_BYPASSES.find(({ pattern }) => pattern.test(command));
        if (around) {
            return `This run tests a live site, so ${around.why} is refused: it could get around the delete protection. Act through the page with click, fill and select.`;
        }
    }
    const secret = SECRET_COMMANDS.find((name) => words.includes(name));
    if (secret) {
        return `QA Pilot blocks "playwright-cli ${secret}": it would expose the tester's session. The browser is already logged in; check login state through the page instead.`;
    }

    if (!NAVIGATION_COMMANDS.some((name) => words.includes(name))) {
        return null;
    }
    const run = activeRun;
    for (const match of command.matchAll(/https?:\/\/[^\s'"`)]+/g)) {
        let url;
        try {
            url = new URL(match[0]);
        } catch {
            continue;
        }
        if (run && isForbiddenHost(url.hostname, run.forbiddenHosts ?? [])) {
            return `${url.hostname} is on this app's never-test list (forbidden_hosts in qa-pilot.yml). QA Pilot never opens it.`;
        }
        if (run && Array.isArray(run.allowedOrigins) && run.allowedOrigins.length > 0 && !run.allowedOrigins.includes(url.origin)) {
            return (
                `${url.origin} is outside the app being tested (${run.allowedOrigins.join(', ')}). ` +
                'Stay within the app, or ask the tester to add the site to allowed_origins in qa-pilot.yml.'
            );
        }
    }
    return null;
}

/**
 * Text made comparable across Windows spellings: forward slashes, lower case. Lower case
 * on every system only blocks more, never less.
 *
 * @param {string} text
 * @returns {string}
 */
function comparable(text) {
    return text.replaceAll('\\', '/').toLowerCase();
}

/**
 * A path made absolute, keeping a Windows drive path as it is on any system.
 *
 * @param {string} path
 * @returns {string}
 */
function absolute(path) {
    return /^[A-Za-z]:[\\/]/.test(path) ? path : resolve(path);
}

/**
 * A Git Bash drive path (/c/Users/...) as Windows writes it (C:/Users/...). Claude Code on
 * Windows runs commands in Git Bash, so a cd names folders that way. Other paths, and every
 * path on other systems, are left as they are.
 *
 * @param {string} path
 * @param {NodeJS.Platform} [platform]
 * @returns {string}
 */
export function fromGitBash(path, platform = process.platform) {
    const drive = /^\/([A-Za-z])(\/.*)?$/.exec(path);
    return platform === 'win32' && drive ? `${drive[1].toUpperCase()}:${drive[2] ?? '/'}` : path;
}

/**
 * Every way a command may spell a folder: as given, and on Windows also as Git Bash
 * (/c/Users/...) and WSL (/mnt/c/Users/...) write it. All comparable().
 *
 * @param {string} directory
 * @returns {string[]}
 */
export function directoryForms(directory) {
    const plain = comparable(directory);
    const drive = /^([a-z]):\/(.*)$/.exec(plain);
    return drive ? [plain, `/${drive[1]}/${drive[2]}`, `/mnt/${drive[1]}/${drive[2]}`] : [plain];
}

/**
 * The folders a command changes into with cd, so the guard finds the run the command acts
 * on even when Claude Code was started somewhere else.
 *
 * @param {string} command
 * @param {string | undefined} cwd
 * @returns {string[]}
 */
export function cdTargets(command, cwd) {
    const targets = [];
    for (const match of command.matchAll(/(?:^|[;&|]\s*|\s)cd\s+("[^"]+"|'[^']+'|[^\s;&|]+)/g)) {
        const raw = match[1].replace(/^["']|["']$/g, '');
        const expanded = raw === '~' || raw.startsWith('~/') ? join(homedir(), raw.slice(1)) : fromGitBash(raw);
        targets.push(resolve(cwd ?? process.cwd(), expanded));
    }
    return targets.reverse();
}

/**
 * The open run for the first of these folders that is inside a QA Pilot app folder, looking
 * in each folder and the ones above it.
 *
 * @param {(string | undefined)[]} folders
 * @returns {Record<string, any> | null}
 */
function readActiveRun(folders) {
    for (const start of folders) {
        if (!start) {
            continue;
        }
        let folder = resolve(start);
        while (true) {
            for (const candidate of [join(folder, 'qa', '.active-run.json'), join(folder, '.active-run.json')]) {
                try {
                    return JSON.parse(readFileSync(candidate, 'utf8'));
                } catch {
                    // Try the next place.
                }
            }
            const parent = dirname(folder);
            if (parent === folder) {
                break;
            }
            folder = parent;
        }
    }
    return null;
}

/**
 * @param {string} hostname
 * @param {string[]} forbiddenHosts
 * @returns {boolean}
 */
function isForbiddenHost(hostname, forbiddenHosts) {
    const host = hostname.toLowerCase();
    return forbiddenHosts.some((forbidden) => {
        const blocked = String(forbidden).toLowerCase().replace(/^\*\./, '');
        return host === blocked || host.endsWith(`.${blocked}`);
    });
}

/**
 * @returns {string[]}
 */
function authDirectoriesFromEnvironment() {
    const directories = [join(homedir(), '.qa-pilot', 'auth')];
    for (const base of [process.env.CLAUDE_PLUGIN_DATA, process.env.QA_PILOT_DATA]) {
        if (base) {
            directories.push(join(resolve(base), 'auth'));
        }
    }
    return directories;
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith('guard.mjs')) {
    let raw = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (chunk) => (raw += chunk));
    process.stdin.on('end', () => {
        try {
            const reason = evaluate(JSON.parse(raw), { authDirectories: authDirectoriesFromEnvironment() });
            if (reason) {
                process.stdout.write(
                    JSON.stringify({
                        hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason },
                    }),
                );
            }
        } catch {
            // Fail open: the guard must never break unrelated work.
        }
        process.exit(0);
    });
}
