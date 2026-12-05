const REFERER_RULE_ID = 1;
const DISPOSITION_RULE_MIN = 10;
const DISPOSITION_RULE_MAX = 59;
const MAX_URL_MAP_SIZE = 100;

const refererDomains = new Set(['cldisk.com', 'chaoxing.com']);
const urlFilenameMap = new Map();

function sanitizeFilename(filename) {
    const cleaned = String(filename || '')
        .replace(/[<>:"/\\|?*\x00-\x1f]+/g, ' ')
        .replace(/\s+/g, ' ')
        .replace(/^[.\s]+|[.\s]+$/g, '');
    return cleaned || 'course_ware.pdf';
}

function buildContentDisposition(filename) {
    const safe = sanitizeFilename(filename);
    const encoded = encodeURIComponent(safe)
        .replace(/['()*]/g, (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`);
    const asciiFallback = safe
        .replace(/[^\x20-\x7E]|["\\;]/g, '_')
        .replace(/\s+/g, ' ')
        .trim() || 'course_ware.pdf';
    return `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encoded}`;
}

function getUrlPrefix(rawUrl) {
    try {
        const parsed = new URL(rawUrl);
        return `${parsed.origin}${parsed.pathname}`;
    } catch (error) {
        return '';
    }
}

function setUrlFilename(prefix, safeName) {
    if (urlFilenameMap.has(prefix)) {
        urlFilenameMap.delete(prefix);
    }
    urlFilenameMap.set(prefix, safeName);
    while (urlFilenameMap.size > MAX_URL_MAP_SIZE) {
        const oldestKey = urlFilenameMap.keys().next().value;
        urlFilenameMap.delete(oldestKey);
    }
}

async function registerDownloadRules(items, referer) {
    const targetReferer = (typeof referer === 'string' && /^https?:\/\//i.test(referer))
        ? referer
        : 'https://mooc1.chaoxing.com/';

    const list = Array.isArray(items) ? items : [];
    for (const item of list) {
        if (!item || !item.url) {
            continue;
        }
        try {
            const parsed = new URL(item.url);
            if (parsed.hostname) {
                refererDomains.add(parsed.hostname);
            }
        } catch (error) {
            // Ignore invalid URL
        }
    }

    if (!chrome.declarativeNetRequest || typeof chrome.declarativeNetRequest.updateSessionRules !== 'function') {
        for (const item of list) {
            if (!item || !item.url) continue;
            const prefix = getUrlPrefix(item.url);
            if (prefix) {
                setUrlFilename(prefix, sanitizeFilename(item.filename));
            }
        }
        return;
    }

    const existingRules = await chrome.declarativeNetRequest.getSessionRules();
    const existingByFilter = new Map();
    const usedIds = new Set();

    for (const rule of existingRules) {
        if (rule.id >= DISPOSITION_RULE_MIN && rule.id <= DISPOSITION_RULE_MAX) {
            usedIds.add(rule.id);
            if (rule.condition && rule.condition.urlFilter) {
                existingByFilter.set(rule.condition.urlFilter, rule.id);
            }
        }
    }

    const claimedInBatch = new Set();
    const allocateRuleId = (urlFilter) => {
        const existingId = existingByFilter.get(urlFilter);
        if (existingId !== undefined && !claimedInBatch.has(existingId)) {
            claimedInBatch.add(existingId);
            return existingId;
        }
        for (let id = DISPOSITION_RULE_MIN; id <= DISPOSITION_RULE_MAX; id += 1) {
            if (!usedIds.has(id) && !claimedInBatch.has(id)) {
                usedIds.add(id);
                claimedInBatch.add(id);
                return id;
            }
        }
        for (let id = DISPOSITION_RULE_MIN; id <= DISPOSITION_RULE_MAX; id += 1) {
            if (!claimedInBatch.has(id)) {
                claimedInBatch.add(id);
                return id;
            }
        }
        return DISPOSITION_RULE_MIN;
    };

    const removeIds = new Set([REFERER_RULE_ID]);
    const addRules = [
        {
            id: REFERER_RULE_ID,
            priority: 1,
            action: {
                type: 'modifyHeaders',
                requestHeaders: [
                    {
                        header: 'Referer',
                        operation: 'set',
                        value: targetReferer
                    }
                ]
            },
            condition: {
                requestDomains: Array.from(refererDomains),
                resourceTypes: ['main_frame', 'sub_frame', 'other', 'xmlhttprequest']
            }
        }
    ];

    for (const item of list) {
        if (!item || !item.url) {
            continue;
        }
        const prefix = getUrlPrefix(item.url);
        if (!prefix) {
            continue;
        }

        const safeName = sanitizeFilename(item.filename);
        setUrlFilename(prefix, safeName);

        if (!/[*^|]/.test(prefix)) {
            const urlFilter = `|${prefix}`;
            const ruleId = allocateRuleId(urlFilter);
            removeIds.add(ruleId);
            addRules.push({
                id: ruleId,
                priority: 2,
                action: {
                    type: 'modifyHeaders',
                    responseHeaders: [
                        {
                            header: 'Content-Disposition',
                            operation: 'set',
                            value: buildContentDisposition(safeName)
                        }
                    ]
                },
                condition: {
                    urlFilter,
                    resourceTypes: ['main_frame', 'sub_frame', 'other', 'xmlhttprequest']
                }
            });
        }
    }

    await chrome.declarativeNetRequest.updateSessionRules({
        removeRuleIds: Array.from(removeIds),
        addRules
    });
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (!message || message.type !== 'REGISTER_DOWNLOAD_RULES') {
        return undefined;
    }

    registerDownloadRules(message.items || [], message.referer)
        .then(() => sendResponse({ ok: true }))
        .catch((error) => {
            console.warn('Failed to register download rules:', error);
            sendResponse({
                ok: false,
                error: error && error.message ? error.message : String(error)
            });
        });

    return true;
});

chrome.downloads.onDeterminingFilename.addListener((downloadItem, suggest) => {
    const prefix = getUrlPrefix(downloadItem.finalUrl || downloadItem.url);
    if (!prefix || !urlFilenameMap.has(prefix)) {
        return undefined;
    }

    suggest({
        filename: urlFilenameMap.get(prefix),
        conflictAction: 'uniquify'
    });
    return undefined;
});
