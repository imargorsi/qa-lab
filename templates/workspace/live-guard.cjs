// Managed by QA Lab: rewritten at the start of every run, so changes here are lost.
// doc: .docs/modules/delete-protection.md
// Keeps tests of a live site from deleting anything: deleteReason() judges each request, and
// liveClickScript() runs inside the page and stops delete buttons, for apps whose delete
// requests can't be recognised (such as Next.js server actions).

/** A word that starts with a delete verb, but not its past tense ("deleted-items" is a page). */
const DELETE_WORD = /^(?:bulk|mass|force|soft|hard|batch|multi)?(?:delete(?!d)|destroy(?!ed)|remove(?!d)|purge(?!d)|erase(?!d)|wipe(?!d)|deactivate(?!d)|trash(?!ed))/;
/** Fields that name what a request does. Other fields are content, which may mention deleting. */
const ACTION_FIELDS = /^(?:_?method|_?action|action2|op|operation|operationname|intent|command|cmd)$/i;
const PASSIVE_TYPES = ['image', 'stylesheet', 'script', 'font', 'media', 'manifest'];

/** @param {unknown} value */
function namesDelete(value) {
    const words = String(value)
        .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
        .split(/[^A-Za-z0-9]+/)
        .map((word) => word.toLowerCase());
    return words.some((word) => DELETE_WORD.test(word));
}

/** @param {any} data @param {number} [depth] @returns {string | null} */
function findDeleteAction(data, depth = 0) {
    if (!data || typeof data !== 'object' || depth > 12) {
        return null;
    }
    for (const [key, value] of Object.entries(data)) {
        if (typeof value === 'string') {
            if (ACTION_FIELDS.test(key) && value.length < 80 && namesDelete(value)) {
                return `${key}=${value}`;
            }
            if (key === 'query' && /\bmutation\b/.test(value)) {
                // Text arguments are content; what's left is the mutation's own names.
                const names = value.replace(/"(?:\\.|[^"\\])*"/g, '').match(/\w+/g) ?? [];
                const name = names.find(namesDelete);
                if (name) {
                    return `GraphQL ${name}`;
                }
            }
        }
        const found = findDeleteAction(value, depth + 1);
        if (found) {
            return found;
        }
    }
    return null;
}

/**
 * Why a request looks like a delete, or null when it doesn't.
 *
 * @param {{ method: string, url: string, body?: string | null, headers?: Record<string, string>, resourceType?: string }} request
 * @returns {string | null}
 */
function deleteReason({ method, url, body, headers = {}, resourceType }) {
    const verb = method.toUpperCase();
    if (verb === 'DELETE') {
        return 'DELETE method';
    }
    const isReading = verb === 'GET' || verb === 'HEAD' || verb === 'OPTIONS';
    if (verb === 'OPTIONS' || (isReading && PASSIVE_TYPES.includes(resourceType ?? ''))) {
        return null;
    }
    const override = Object.entries(headers).find(([name]) => /^x-http-method(-override)?$|^x-method-override$/i.test(name));
    if (override && /^delete$/i.test(override[1])) {
        return 'DELETE method override';
    }
    const { pathname, searchParams } = new URL(url);
    if (pathname.split('/').some(namesDelete)) {
        return `address ${pathname}`;
    }
    for (const [key, value] of searchParams) {
        if (ACTION_FIELDS.test(key) && namesDelete(value)) {
            return `${key}=${value}`;
        }
    }
    if (isReading || !body) {
        return null;
    }
    const text = body.trim();
    if (/^[[{]/.test(text)) {
        try {
            return findDeleteAction(JSON.parse(text));
        } catch {
            return null;
        }
    }
    for (const match of text.matchAll(/name="([^"]+)"(?:\r?\n[^\r\n]+)*\r?\n\r?\n([^\r\n]{0,80})/g)) {
        if (ACTION_FIELDS.test(match[1]) && namesDelete(match[2])) {
            return `${match[1]}=${match[2]}`;
        }
    }
    if (!text.startsWith('--')) {
        for (const [key, value] of new URLSearchParams(text)) {
            if (ACTION_FIELDS.test(key) && namesDelete(value)) {
                return `${key}=${value}`;
            }
        }
    }
    return null;
}

/** Runs inside every page: stops clicks and key presses on anything that looks like a delete button. */
function liveClickScript() {
    if (window.__qaLabLive) {
        return;
    }
    window.__qaLabLive = true;
    const VERBS = /\b(?:delete|destroy|erase|purge|remove|wipe|trash|deactivate|terminate)\b|\b(?:close|cancel)\s+(?:my\s+)?(?:account|subscription)\b|\bclear all\b|حذف|احذف|إزالة|امسح|مسح|إلغاء تنشيط|مٹا|ہٹا/i;
    const LEADING_VERB = /^\W*(?:delete|destroy|erase|purge|remove|wipe|trash|deactivate)\b|^\s*(?:حذف|احذف|إزالة)/i;
    const SAFE = /^\W*(?:cancel|close|no|keep|back|dismiss|never ?mind|إلغاء|إغلاق|لا|رجوع)\b|^\s*(?:إلغاء|إغلاق|لا|رجوع)\s*$/i;
    const CONTROL = 'button,a,summary,[role="button"],[role="menuitem"],[role="option"],[role="link"],input[type="submit"],input[type="button"],input[type="image"],[onclick]';
    const nameOf = (element) =>
        [element.getAttribute('aria-label'), element.getAttribute('title'), element instanceof HTMLInputElement ? element.value : element.innerText]
            .filter(Boolean)
            .join(' ')
            .trim();
    const blockedName = (element) => {
        const name = nameOf(element);
        const isPlainLink = element.tagName === 'A' && element.hasAttribute('href') && !element.hasAttribute('role') && !/^(?:#|javascript:)/.test(element.getAttribute('href'));
        if (isPlainLink ? name.length <= 40 && LEADING_VERB.test(name) : name.length <= 80 && VERBS.test(name) && !/^\W*cancel\W*$/i.test(name)) {
            return name;
        }
        const icon = element.querySelector('[class*="trash" i],[class*="delete" i],[data-icon*="trash" i],[data-testid*="delete" i]');
        if (!element.innerText?.trim() && (icon || /trash|delete/i.test(element.className?.toString() ?? ''))) {
            return name || 'delete icon';
        }
        const dialog = element.closest('[role="dialog"],[role="alertdialog"],dialog');
        if (dialog && element.matches('button,[role="button"],input')) {
            const title = dialog.getAttribute('aria-label') || dialog.querySelector('h1,h2,h3,h4,[role="heading"]')?.innerText || (dialog.innerText ?? '').slice(0, 120);
            if (VERBS.test(title) && !SAFE.test(name)) {
                return `${name} (in "${title.trim().slice(0, 60)}")`;
            }
        }
        return null;
    };
    const stop = (event) => {
        if (event.type.startsWith('key') && event.key !== 'Enter' && event.key !== ' ') {
            return;
        }
        const origin = event.type === 'submit' ? event.submitter : event.composedPath()[0];
        const element = origin instanceof Element ? origin.closest(CONTROL) : null;
        if (!element || (event.type.startsWith('key') && /^(?:INPUT|TEXTAREA|SELECT)$/.test(origin.tagName) && !element.matches('input[type="submit"],input[type="button"]'))) {
            return;
        }
        const name = blockedName(element);
        if (!name) {
            return;
        }
        event.preventDefault();
        event.stopImmediatePropagation();
        if (event.type === 'click' || event.type === 'keydown' || event.type === 'pointerdown') {
            window.__qaLabBlocked?.(name.slice(0, 100), location.href);
        }
    };
    for (const type of ['pointerdown', 'mousedown', 'touchstart', 'pointerup', 'mouseup', 'touchend', 'click', 'dblclick', 'keydown', 'keyup', 'submit']) {
        window.addEventListener(type, stop, { capture: true, passive: false });
    }
}

module.exports = { deleteReason, liveClickScript };
