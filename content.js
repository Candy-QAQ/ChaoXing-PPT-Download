// 1. 注入拦截脚本
const script = document.createElement('script');
script.src = chrome.runtime.getURL('injected_spy.js');
script.onload = function() {
    this.remove();
};
(document.head || document.documentElement).appendChild(script);

// 2. 监听消息
window.addEventListener("message", function(event) {
    if (event.source !== window) return;

    if (event.data.type && event.data.type === "CX_PDF_FOUND") {
        showDownloadButton(event.data.data);
    }
});

const KNOWN_DOC_EXT_RE = /(\.(?:pdf|pptx?|docx?|xlsx?|wps|et|dps|rtf|odp|odt|ods|key|pages|numbers|txt|zip|rar|7z))$/i;

function registerRulesWithBackground(options) {
    if (!options || options.length === 0) {
        return;
    }
    try {
        chrome.runtime.sendMessage({
            type: 'REGISTER_DOWNLOAD_RULES',
            items: options.map(({ url, filename }) => ({ url, filename })),
            referer: `${window.location.origin}/`
        }, () => {
            if (chrome.runtime.lastError) {
                console.warn('注册下载规则失败:', chrome.runtime.lastError.message);
            }
        });
    } catch (error) {
        console.warn('注册下载规则异常:', error);
    }
}

// 3. 显示悬浮下载卡片
function showDownloadButton(fileData) {
    const { title, options } = buildDownloadOptions(fileData || {});
    if (options.length === 0) {
        return;
    }

    registerRulesWithBackground(options);

    let panel = document.getElementById('cx-pdf-download-panel');
    if (!panel) {
        panel = document.createElement('div');
        panel.id = 'cx-pdf-download-panel';
        Object.assign(panel.style, {
            position: 'fixed',
            top: '100px',
            right: '20px',
            zIndex: '999999',
            backgroundColor: 'rgba(255, 255, 255, 0.96)',
            color: '#1f2937',
            padding: '12px 14px',
            borderRadius: '8px',
            boxShadow: '0 6px 20px rgba(0, 0, 0, 0.18)',
            border: '1px solid rgba(0, 0, 0, 0.08)',
            fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
            maxWidth: 'min(420px, calc(100vw - 40px))',
            minWidth: '220px'
        });
        document.body.appendChild(panel);
    }

    panel.innerHTML = '';

    const titleEl = document.createElement('div');
    titleEl.innerText = title;
    titleEl.title = title;
    Object.assign(titleEl.style, {
        fontSize: '13px',
        fontWeight: '600',
        color: '#111827',
        marginBottom: '10px',
        lineHeight: '1.4',
        whiteSpace: 'normal',
        overflowWrap: 'anywhere',
        wordBreak: 'break-word'
    });
    panel.appendChild(titleEl);

    const btnRow = document.createElement('div');
    Object.assign(btnRow.style, {
        display: 'flex',
        flexWrap: 'wrap',
        gap: '8px'
    });

    for (const option of options) {
        btnRow.appendChild(createOptionLink(option, options));
    }

    panel.appendChild(btnRow);
}

function createOptionLink(option, allOptions) {
    const isPrimary = option.variant === 'primary';
    const baseBg = isPrimary ? '#1976D2' : '#4CAF50';
    const hoverBg = isPrimary ? '#1565C0' : '#45a049';

    const link = document.createElement('a');
    link.href = option.url;
    link.download = option.filename;
    link.referrerPolicy = 'origin';
    link.dataset.optionKey = option.key;
    link.innerText = option.label;
    link.title = `点击下载：${option.filename}`;

    Object.assign(link.style, {
        flex: '1 1 auto',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        boxSizing: 'border-box',
        textDecoration: 'none',
        border: 'none',
        borderRadius: '5px',
        padding: '9px 14px',
        backgroundColor: baseBg,
        color: '#ffffff',
        fontSize: '13px',
        fontWeight: '600',
        lineHeight: '1.3',
        cursor: 'pointer',
        transition: 'background-color 0.2s, transform 0.2s',
        whiteSpace: 'nowrap'
    });

    link.onmouseenter = () => {
        link.style.backgroundColor = hoverBg;
        link.style.transform = 'translateY(-1px)';
        registerRulesWithBackground(allOptions);
    };
    link.onmouseleave = () => {
        link.style.backgroundColor = baseBg;
        link.style.transform = 'translateY(0)';
    };

    return link;
}

function upgradeDownloadUrl(url) {
    if (!url) {
        return '';
    }
    return String(url).replace(/^http:\/\/([^/]*(?:cldisk\.com|chaoxing\.com))(\/|$)/i, 'https://$1$2');
}

function buildDownloadOptions(fileData) {
    const pdfUrl = upgradeDownloadUrl(fileData.pdfUrl || fileData.url || '');
    const downloadUrl = upgradeDownloadUrl(fileData.downloadUrl || '');
    const cleanOriginal = sanitizeBaseName(decodeSafe(fileData.filename));
    const originalExt = extractExtFromName(cleanOriginal);

    let baseTitle = originalExt
        ? cleanOriginal.slice(0, -originalExt.length).replace(/[.\s]+$/g, '')
        : cleanOriginal;

    if (!baseTitle) {
        const urlName = sanitizeBaseName(decodeSafe(extractNameFromUrl(pdfUrl || downloadUrl)));
        const urlExt = extractExtFromName(urlName);
        baseTitle = (urlExt ? urlName.slice(0, -urlExt.length) : urlName).replace(/[.\s]+$/g, '') || 'course_ware';
    }

    const options = [];

    if (downloadUrl && originalExt !== '.pdf') {
        options.push({
            key: 'original',
            label: originalExt ? `下载原文件 (${originalExt})` : '下载原文件',
            url: downloadUrl,
            filename: originalExt ? `${baseTitle}${originalExt}` : baseTitle,
            variant: 'primary'
        });
    }

    if (pdfUrl) {
        options.push({
            key: 'pdf',
            label: '下载 PDF (.pdf)',
            url: pdfUrl,
            filename: normalizeFilename(fileData.filename, pdfUrl),
            variant: 'pdf'
        });
    } else if (downloadUrl && originalExt === '.pdf') {
        options.push({
            key: 'pdf',
            label: '下载 PDF (.pdf)',
            url: downloadUrl,
            filename: `${baseTitle}.pdf`,
            variant: 'pdf'
        });
    }

    return { title: baseTitle, options };
}

function sanitizeBaseName(rawName) {
    if (!rawName) {
        return '';
    }
    return String(rawName)
        .replace(/[<>:"/\\|?*\x00-\x1f]+/g, ' ')
        .replace(/\s+/g, ' ')
        .replace(/^[.\s]+|[.\s]+$/g, '');
}

function extractExtFromName(name) {
    if (!name) {
        return '';
    }
    const match = String(name).match(KNOWN_DOC_EXT_RE);
    return match ? match[1].toLowerCase() : '';
}

function normalizeFilename(filename, url) {
    const targetExt = extractExtFromUrl(url) || '.pdf';
    const decoded = decodeSafe(filename) || decodeSafe(extractNameFromUrl(url));
    const cleaned = sanitizeBaseName(decoded);

    let baseName = cleaned;
    if (baseName.toLowerCase().endsWith(targetExt.toLowerCase())) {
        baseName = baseName.slice(0, -targetExt.length);
    } else {
        baseName = baseName.replace(/\.(pdf|pptx?|docx?|xlsx?|wps|et|dps|rtf|odp|odt|ods|key|pages|numbers)$/i, '');
    }
    baseName = baseName.replace(/[.\s]+$/g, '');

    return `${baseName || 'course_ware'}${targetExt}`;
}

function extractExtFromUrl(url) {
    const lastSegment = extractNameFromUrl(url);
    const match = lastSegment.match(/(\.[a-z0-9]{2,8})$/i);
    return match ? match[1].toLowerCase() : '';
}

function extractNameFromUrl(url) {
    try {
        const pathname = new URL(url).pathname;
        return pathname.split('/').pop() || '';
    } catch (error) {
        return '';
    }
}

function decodeSafe(value) {
    if (!value) {
        return '';
    }
    try {
        return decodeURIComponent(value);
    } catch (error) {
        return value;
    }
}
