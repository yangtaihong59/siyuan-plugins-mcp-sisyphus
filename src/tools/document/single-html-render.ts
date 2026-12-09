import { parseFragment, type DefaultTreeAdapterTypes } from 'parse5';
import type { SiYuanClient } from '../../api/client';
import { getConf } from '../../api/system';
import {
    attr, dataUrl, elements, escapeHtml, isElement, loadCodeHighlighter, loadMath, localAssetPath, packAttachment, resourceMime, textContent,
    MAX_HTML_EXPORT_BYTES, type createAssetReader, type HtmlElement,
} from './single-html-assets';

type Node = DefaultTreeAdapterTypes.ChildNode;
type ResourceIssue = { kind: string; source: string; reason: string };

const PAGE_CSS = `
:root{color-scheme:light;font:16px/1.65 system-ui,sans-serif;color:#1f2730;background:#fff}
*{box-sizing:border-box}
main{max-width:1060px;margin:auto;padding:clamp(20px,5vw,60px)}
h1,h2,h3,h4,h5,h6{line-height:1.25;overflow-wrap:anywhere}h1:first-child{margin-top:0}
p,li{overflow-wrap:anywhere}a{color:#205a87}code,pre{font-family:ui-monospace,monospace}
pre{white-space:pre;overflow-x:auto;background:#f4f6f8;padding:12px;border-radius:5px;tab-size:4}
.hljs-comment,.hljs-quote{color:#596a75}.hljs-keyword,.hljs-selector-tag,.hljs-literal{color:#a12549}
.hljs-string,.hljs-regexp,.hljs-attr{color:#166446}.hljs-number,.hljs-built_in,.hljs-variable{color:#75409b}
.hljs-title,.hljs-section,.hljs-symbol{color:#175889}
blockquote{margin-left:0;padding-left:12px;border-left:3px solid #bfc9d3}
.callout{--accent:#2d6291;--fill:#edf5fc;margin-block:1rem;padding:.75rem 1rem;border-left:4px solid var(--accent);border-radius:5px;background:var(--fill)}
.callout[data-kind=tip]{--accent:#2a7554;--fill:#eaf6ef}
.callout[data-kind=important]{--accent:#6947a3;--fill:#f2eef9}
.callout[data-kind=warning]{--accent:#956300;--fill:#fff6e3}
.callout[data-kind=caution]{--accent:#a92d45;--fill:#fdeef1}
.callout-info{display:flex;gap:.5rem;align-items:baseline;font-weight:700;color:var(--accent)}
.callout-content>:first-child{margin-top:.35rem}.callout-content>:last-child{margin-bottom:0}
img{max-width:100%;height:auto;vertical-align:middle}
.table-scroll,.equation-block{max-width:100%;overflow:auto;margin-block:1rem}
table{width:100%;border-collapse:collapse}th,td{border:1px solid #ccd3da;padding:.4em .6em;text-align:left}th{background:#eff3f7}
iframe{display:block;width:100%;border:1px solid #ccd3da;border-radius:5px;margin-block:1rem}
.unavailable{color:#694b37}hr{border:0;border-top:1px solid #ccd3da}
`;
function contentSecurityPolicy(hasAttachment: boolean): string {
    // Chromium applies the parent's policy to data frames. The renderer strips
    // active markup from the note, while isolated attachments keep inline scripts.
    const scripts = hasAttachment ? "data: blob: 'unsafe-inline'" : 'data:';
    return "default-src 'none'; script-src " + scripts + "; style-src 'unsafe-inline' data:; img-src data: blob:; " +
        "font-src data: blob:; frame-src data:; media-src data: blob:; worker-src data: blob:; base-uri 'none'; form-action 'none'";
}
const TEXT_TAGS = new Set('div p span section article aside b i em strong u s del sub sup h1 h2 h3 h4 h5 h6 ol ul li blockquote code pre figure figcaption table caption thead tbody tfoot tr th td mark kbd details summary'.split(' '));
const DROP_TAGS = new Set('script style link meta base object embed form input button textarea select template noscript svg math'.split(' '));
const MARKS = new Set('em strong s u code sup sub mark kbd'.split(' '));
const STATIC_BLOCKS: Record<string, string> = { NodeParagraph: 'p', NodeBlockquote: 'blockquote', NodeListItem: 'li' };
const FRONTEND_BLOCKS = new Set(['NodeBlockQueryEmbed', 'NodeBlockEmbed', 'NodeWidget', 'NodeAttributeView', 'NodeHTMLBlock']);
const IMAGE_DATA = /^data:image\/[a-z0-9.+-]+[;,]/i;
const MAX_ISSUES = 100;
const utf8 = new TextEncoder();
const CODE_HIGHLIGHT_BOOTSTRAP = `if (typeof hljs !== 'undefined') {
    for (const code of document.querySelectorAll('pre code[data-language]')) {
        if (hljs.getLanguage(code.dataset.language)) hljs.highlightElement(code);
    }
}`;

function hasClass(el: HtmlElement, name: string): boolean {
    return attr(el, 'class').split(/\s+/).includes(name);
}

function anchor(href: string, label: string, id = ''): string {
    if (!/^(https?:\/\/|mailto:|siyuan:\/\/blocks\/|#|\/?assets\/)/i.test(href) || /[\\\x00-\x1f\x7f]/.test(href)) {
        return label;
    }
    return '<a' + id + ' href="' + escapeHtml(href) + '">' + label + '</a>';
}

function pixelHeight(...values: string[]): number {
    for (const value of values) {
        const match = /^(\d+(?:\.\d+)?)(?:px)?$/i.exec(value.trim());
        if (match && Number(match[1]) > 0 && Number(match[1]) <= 16000) return Math.ceil(Number(match[1]));
    }
    return 740;
}
const styleHeight = (style: string) => /(?:^|;)\s*height\s*:\s*([^;]+)/i.exec(style)?.[1] ?? '';

function mathBootstrap(macros: Record<string, string>): string {
    const source = `for (const el of document.querySelectorAll('[data-tex]')) {
        try {
            katex.render(el.dataset.tex, el, {displayMode:el.classList.contains('equation-block'),
                trust:false, strict:'ignore', throwOnError:false, macros:${JSON.stringify(macros)}});
        } catch (_) { /* Keep the visible TeX fallback. */ }
    }`;
    return dataUrl('text/javascript;charset=utf-8', source);
}

export async function renderSingleHtml(input: {
    client: SiYuanClient; readAsset: ReturnType<typeof createAssetReader>;
    dom: string; title: string; id: string; cover?: string;
}) {
    const { client, readAsset, dom, title, id, cover } = input;
    const baseUrl = client.getBaseUrl();
    const fragment = parseFragment(dom);
    const failed: ResourceIssue[] = [], skipped: ResourceIssue[] = [];
    const stats = { images: 0, equations: 0, katexFonts: 0, interactiveAttachments: 0, attachmentDependencies: 0, failed: 0, skipped: 0 };
    let inlineBytes = 0;
    let highlightCode = false;
    const attachmentCache = new Map<string, ReturnType<typeof packAttachment>>();

    function issue(list: 'failed' | 'skipped', kind: string, source: string, reason: string) {
        stats[list]++;
        const issues = list === 'failed' ? failed : skipped;
        if (issues.length < MAX_ISSUES) issues.push({ kind, source: source.slice(0, 300), reason });
    }
    function reserveInlineBytes(size: number): boolean {
        // Leave room for the serialized body and the offline KaTeX package.
        if (size + inlineBytes > MAX_HTML_EXPORT_BYTES - 1024 * 1024) return false;
        inlineBytes += size;
        return true;
    }

    const label = (value: string) => '<span class="unavailable">' + escapeHtml(value) + '</span>';
    const localIds = new Set([id, ...[...elements(fragment)].map(node => attr(node, 'data-node-id') || attr(node, 'id')).filter(Boolean)]);

    async function image(src: string, alt: string): Promise<string> {
        let data = src;
        const path = localAssetPath(src, baseUrl);
        if (!IMAGE_DATA.test(src)) {
            if (!path || !resourceMime(path).startsWith('image/')) {
                issue('skipped', 'image', src, path ? 'Unsupported image media type' : 'Image is outside workspace assets');
                return anchor(src, label(alt || 'Image unavailable'));
            }
            try { data = dataUrl(resourceMime(path), await readAsset(path)); }
            catch {
                issue('failed', 'image', src, 'Could not read image within the export size budget');
                return label(alt || 'Image unavailable');
            }
        }
        if (!reserveInlineBytes(utf8.encode(data).byteLength)) {
            issue('skipped', 'image', src, 'Image exceeds the remaining export size budget');
            return label(alt || 'Image unavailable');
        }
        stats.images++;
        return '<img src="' + escapeHtml(data) + '" alt="' + escapeHtml(alt) + '">';
    }

    async function attachment(src: string, name: string, height: number): Promise<string> {
        const path = localAssetPath(src, baseUrl);
        if (!path || !/\.html?$/i.test(path)) {
            issue('skipped', 'attachment', src, 'Only embedded workspace HTML attachments can run offline');
            return anchor(src, label(name || 'Attachment'));
        }
        try {
            let pending = attachmentCache.get(path);
            if (!pending) {
                pending = packAttachment(readAsset, baseUrl, path);
                attachmentCache.set(path, pending);
            }
            const packed = await pending;
            if (!reserveInlineBytes(packed.src.length)) {
                issue('skipped', 'attachment', src, 'Attachment exceeds the remaining export size budget');
                return anchor(src, label(name || 'Attachment unavailable'));
            }
            stats.interactiveAttachments++;
            stats.attachmentDependencies += packed.dependencies;
            return '<iframe sandbox="allow-scripts" referrerpolicy="no-referrer" title="' +
                escapeHtml(name || packed.title || 'Interactive attachment') + '" height="' + height + '" src="' + packed.src + '"></iframe>';
        } catch (error) {
            // Use budget/validation errors from the packer without exposing transport paths or bodies.
            const reason = error instanceof Error && !('kind' in error)
                ? error.message.slice(0, 200) : 'Could not read an attachment resource';
            issue('failed', 'attachment', src, reason);
            return anchor(src, label(name || 'Attachment unavailable'));
        }
    }

    async function children(nodes: Node[], owner?: HtmlElement): Promise<string> {
        const result: string[] = [];
        for (const node of nodes) result.push(await visit(node, owner));
        return result.join('');
    }

    async function visit(el: Node, owner?: HtmlElement): Promise<string> {
        if (el.nodeName === '#text' && 'value' in el) return escapeHtml(el.value.replace(/\u200b/g, ''));
        if (!isElement(el)) return '';
        const original = el.tagName;
        const type = attr(el, 'data-type');
        const subtype = attr(el, 'data-subtype');
        const marks = type.split(/\s+/);
        const classes = attr(el, 'class').split(/\s+/);
        if (DROP_TAGS.has(original) || classes.some(c => c === 'protyle-attr' || c.startsWith('protyle-action') || c.startsWith('table__'))) return '';
        const nodeId = attr(el, 'data-node-id') || attr(el, 'id');
        const idAttr = nodeId ? ' id="' + escapeHtml(nodeId) + '"' : '';
        if (attr(el, 'data-node-id')) owner = el;
        if (FRONTEND_BLOCKS.has(type)) {
            issue('skipped', 'block', nodeId, type + ' has no static document representation');
            return '<div' + idAttr + '>' + label('Block unavailable offline') + '</div>';
        }
        if (type === 'NodeCodeBlock') {
            const descendants = [...elements(el)];
            const languageNode = descendants.find(node => hasClass(node, 'protyle-action__language'));
            const language = languageNode ? textContent(languageNode).trim().toLowerCase() : '';
            const container = descendants.find(node => hasClass(node, 'hljs'));
            const code = (container && [...elements(container)].find(node => attr(node, 'contenteditable') === 'true'))
                ?? descendants.find(node => node.tagName === 'code');
            if (code) {
                const highlight = /^(?!no-?highlight$|plain(?:text)?$|text$)[a-z0-9_+#.-]{1,40}$/.test(language);
                highlightCode ||= highlight;
                const codeAttributes = highlight ? ' class="language-' + language + '" data-language="' + language + '"' : '';
                return '<pre' + idAttr + '><code' + codeAttributes + '>' + escapeHtml(textContent(code)) + '</code></pre>';
            }
        }
        if (type === 'NodeMathBlock' || marks.includes('inline-math')) {
            const tex = escapeHtml(attr(el, 'data-content'));
            const block = type === 'NodeMathBlock';
            const tag = block ? 'div' : 'span';
            stats.equations++;
            return '<' + tag + idAttr + ' class="' + (block ? 'equation-block' : 'equation-inline') +
                '" data-tex="' + tex + '"><code>' + tex + '</code></' + tag + '>';
        }
        if (original === 'img') return image(attr(el, 'data-src') || attr(el, 'src'), attr(el, 'alt'));
        if (original === 'iframe') return attachment(attr(el, 'src'), attr(el, 'title'),
            pixelHeight(styleHeight(attr(el, 'style')), attr(el, 'height'), owner ? styleHeight(attr(owner, 'style')) : ''));
        if (original === 'video' || original === 'audio') {
            const source = el.childNodes.filter(isElement).find(node => node.tagName === 'source');
            const src = attr(el, 'src') || (source ? attr(source, 'src') : '');
            issue('skipped', original, src, 'Media is available as a link');
            return anchor(src, label(attr(el, 'title') || original));
        }
        if (original === 'br' || original === 'hr') return '<' + original + idAttr + '>';
        const content = await children(el.childNodes, owner);
        if (original === 'a' || marks.includes('a') || marks.includes('block-ref')) {
            const href = attr(el, 'href') || attr(el, 'data-href') ||
                (attr(el, 'data-id') ? 'siyuan://blocks/' + attr(el, 'data-id') : '');
            const local = /^siyuan:\/\/blocks\/([a-z0-9-]+)$/i.exec(href);
            return anchor(local && localIds.has(local[1]) ? '#' + local[1] : href, content, idAttr);
        }
        let tag = STATIC_BLOCKS[type] || original;
        let attributes = idAttr;
        let prefix = '';
        if (type === 'NodeCallout') {
            const kind = subtype.toLowerCase();
            const known = /^(note|tip|important|warning|caution)$/.test(kind);
            return '<aside' + idAttr + ' class="callout"' + (known ? ' data-kind="' + kind + '"' : '') + '>' + content + '</aside>';
        }
        if (owner && attr(owner, 'data-type') === 'NodeCallout' && original === 'div') {
            const section = classes.find(c => c === 'callout-info' || c === 'callout-content');
            if (section) return '<div class="' + section + '">' + content + '</div>';
        }
        if (type === 'NodeHeading') tag = /^h[1-6]$/.test(subtype) ? subtype : 'h2';
        if (type === 'NodeList') tag = subtype === 'o' ? 'ol' : 'ul';
        if (type === 'NodeListItem') {
            if (subtype === 't') prefix = classes.includes('protyle-task--done') ? '☑ ' : '☐ ';
            const marker = /^(\d{1,9})[.)]$/.exec(attr(el, 'data-marker'));
            if (marker) attributes += ' value="' + marker[1] + '"';
        }
        if (type === 'NodeTable') attributes += ' class="table-scroll"';
        if (tag === 'th' || tag === 'td') {
            for (const name of ['colspan', 'rowspan']) {
                const value = attr(el, name);
                if (/^[1-9]\d{0,2}$/.test(value)) attributes += ' ' + name + '="' + value + '"';
            }
            const alignment = /(?:^|;)\s*text-align\s*:\s*(left|center|right)\b/i.exec(attr(el, 'style'));
            if (alignment) attributes += ' style="text-align:' + alignment[1] + '"';
        }
        if (tag === 'details' && el.attrs.some(a => a.name === 'open')) attributes += ' open';
        if (tag === 'span' && marks.some(mark => MARKS.has(mark))) {
            return marks.filter(mark => MARKS.has(mark)).reduce((inner, mark) => '<' + mark + '>' + inner + '</' + mark + '>', content);
        }
        if ((tag === 'div' && !nodeId && el.attrs.some(a => a.name === 'contenteditable')) || !TEXT_TAGS.has(tag)) return content;
        return '<' + tag + attributes + '>' + prefix + content + '</' + tag + '>';
    }

    const coverHtml = cover ? await image(cover, '') : '';
    const body = await children(fragment.childNodes);
    let css = PAGE_CSS, scripts = '';
    if (stats.equations) {
        try {
            const math = await loadMath(client);
            stats.katexFonts = math.fonts;
            css += math.css;
            let macros: Record<string, string> = {};
            try {
                const result = await getConf(client) as { conf?: { editor?: { katexMacros?: unknown } } };
                const raw = result?.conf?.editor?.katexMacros;
                const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
                if (parsed && typeof parsed === 'object') {
                    for (const [key, value] of Object.entries(parsed)) {
                        if (/^\\[a-z]+$/i.test(key) && typeof value === 'string') macros[key] = value;
                    }
                }
            } catch {
                issue('failed', 'math', 'editor.katexMacros', 'Could not read custom math macros');
            }
            scripts = '<script src="' + math.script + '"></script><script src="' + mathBootstrap(macros) + '"></script>';
        } catch {
            issue('failed', 'math', 'KaTeX', 'Could not load offline KaTeX assets; formulas are included as TeX');
        }
    }
    let html = '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
        '<meta http-equiv="Content-Security-Policy" content="' + escapeHtml(contentSecurityPolicy(stats.interactiveAttachments > 0)) + '"><title>' + escapeHtml(title) +
        '</title><style>' + css + '</style></head><body><main>' + coverHtml + '<h1 id="' + escapeHtml(id) + '">' +
        escapeHtml(title) + '</h1>' + body + '</main>' + scripts;
    const end = '</body></html>';
    if (highlightCode) {
        try {
            const engine = await loadCodeHighlighter(client);
            const bootstrap = dataUrl('text/javascript;charset=utf-8', CODE_HIGHLIGHT_BOOTSTRAP);
            const highlight = '<script src="' + engine + '"></script><script src="' + bootstrap + '"></script>';
            if (utf8.encode(html).byteLength + highlight.length + end.length <= MAX_HTML_EXPORT_BYTES) html += highlight;
            else issue('skipped', 'code_highlight', 'Highlight.js', 'Syntax highlighting exceeds the remaining export size budget');
        } catch {
            issue('failed', 'code_highlight', 'Highlight.js', 'Could not load offline syntax highlighting; code is included as plain text');
        }
    }
    return { html: html + end, stats, skipped, failed };
}
