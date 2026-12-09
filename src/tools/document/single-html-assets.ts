import { defaultTreeAdapter, parse, serializeOuter, type DefaultTreeAdapterTypes } from 'parse5';
import type { SiYuanClient } from '../../api/client';
import { isMissingFileError } from '../../api/errors';
import type { ResolvedDocumentContext } from '../internal/context';

type Node = DefaultTreeAdapterTypes.Node;
export type HtmlElement = DefaultTreeAdapterTypes.Element;

export const isElement = defaultTreeAdapter.isElementNode;
export const attr = (element: HtmlElement, name: string) => element.attrs.find(a => a.name === name && !a.prefix)?.value ?? '';
export const setAttr = (element: HtmlElement, name: string, value: string) => {
    element.attrs = element.attrs.filter(a => a.name !== name || a.prefix);
    element.attrs.push({ name, value });
};
export function* elements(root: Node): Generator<HtmlElement> {
    if (isElement(root)) yield root;
    if ('childNodes' in root) for (const child of root.childNodes) yield* elements(child);
    if ('content' in root) yield* elements(root.content as Node);
}
export function textContent(node: Node): string {
    if (node.nodeName === '#text' && 'value' in node) return node.value;
    return 'childNodes' in node ? node.childNodes.map(textContent).join('') : '';
}
export function escapeHtml(value: string): string {
    return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}

const TYPES: Record<string, string> = {
    png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif',
    svg: 'image/svg+xml', avif: 'image/avif', bmp: 'image/bmp', ico: 'image/x-icon', apng: 'image/apng',
    woff2: 'font/woff2', woff: 'font/woff', ttf: 'font/ttf', otf: 'font/otf',
    mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', mp4: 'video/mp4', webm: 'video/webm',
};
const extension = (path: string) => path.split('.').at(-1)?.toLowerCase() ?? '';
export const resourceMime = (path: string) => TYPES[extension(path)] ?? 'application/octet-stream';
export const dataUrl = (mime: string, bytes: Uint8Array | string) =>
    'data:' + mime + ';base64,' + (typeof bytes === 'string' ? Buffer.from(bytes, 'utf8') : Buffer.from(bytes)).toString('base64');

// Keep the export below the kernel's 8 MiB multipart limit, including encoding and framing.
export const MAX_HTML_EXPORT_BYTES = 7 * 1024 * 1024;
const MAX_RESOURCE_BYTES = 4 * 1024 * 1024;

export function localAssetPath(value: string, baseUrl: string, relativeTo?: string): string | undefined {
    const origin = /^https?:\/\/[^/]+/i.exec(baseUrl)?.[0];
    let path = value.trim().split(/[?#]/, 1)[0];
    const absolute = /^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(path);
    if (absolute) {
        if (!origin || !path.toLowerCase().startsWith(origin.toLowerCase() + '/')) return;
        path = path.slice(origin.length);
    }
    if (/[\\\x00-\x1f\x7f]/.test(path)) return;
    const atRoot = absolute || path.startsWith('/') || !relativeTo;
    const segments = atRoot ? [] : relativeTo.split('/').slice(0, -1);
    for (const raw of path.replace(/^\//, '').split('/')) {
        let part: string;
        try { part = decodeURIComponent(raw); } catch { return; }
        if (!part || /[\\/\x00-\x1f\x7f]/.test(part)) return;
        if (part === '..') {
            if (segments.length <= 1) return;
            segments.pop();
        } else if (part !== '.') {
            segments.push(part);
        }
    }
    return segments.length > 1 && segments[0] === 'assets' ? segments.join('/') : undefined;
}

export function createAssetReader(client: SiYuanClient, context: ResolvedDocumentContext) {
    const cache = new Map<string, Promise<Uint8Array>>();
    let totalBytes = 0;
    return (path: string): Promise<Uint8Array> => {
        let resource = cache.get(path);
        if (!resource) {
            resource = (async () => {
                const notebook = '/data/' + context.notebook;
                const roots = new Set([notebook + context.path.replace(/\.sy$/, ''), notebook + context.path.slice(0, context.path.lastIndexOf('/')), notebook, '/data']);
                for (const root of roots) {
                    let bytes: Uint8Array;
                    const file = root + '/' + path;
                    try {
                        if (client.streamFile) {
                            const chunks: Uint8Array[] = [];
                            await client.streamFile(file, async chunk => { chunks.push(chunk); }, { maxBytes: MAX_RESOURCE_BYTES });
                            bytes = Buffer.concat(chunks);
                        } else {
                            bytes = await client.readFileBinary(file);
                        }
                    } catch (error) {
                        if (isMissingFileError(error)) continue;
                        throw error;
                    }
                    if (!bytes.length || bytes.length > MAX_RESOURCE_BYTES || totalBytes + bytes.length > MAX_HTML_EXPORT_BYTES) {
                        throw new Error('Resource exceeds the export size budget or is empty');
                    }
                    totalBytes += bytes.length;
                    return bytes;
                }
                throw new Error('Asset is unavailable in the document, notebook or workspace assets directory');
            })();
            cache.set(path, resource);
        }
        return resource;
    };
}

const CSS_URL = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^\s)'"]+))\s*\)/gi;

async function inlineCss(css: string, resolve: (url: string) => Promise<string>): Promise<string> {
    if (/@import\b/i.test(css) || [...css.matchAll(CSS_URL)].length !== (css.match(/\burl\s*\(/gi) ?? []).length) {
        throw new Error('Stylesheet has an @import or unsupported CSS URL');
    }
    let output = '', end = 0;
    for (const match of css.matchAll(CSS_URL)) {
        const url = match[1] ?? match[2] ?? match[3];
        const inlined = /^(?:data:|#)/i.test(url) ? url : await resolve(url);
        output += css.slice(end, match.index) + 'url("' + inlined.replace(/["\\\n\r]/g, c => '\\' + c.codePointAt(0)!.toString(16) + ' ') + '")';
        end = match.index! + match[0].length;
    }
    return output + css.slice(end);
}
const escapeStyle = (css: string) => css.replace(/<\/style/gi, '<\\/style');

const ATTACHMENT_CSP = "default-src 'none'; script-src 'unsafe-inline' data: blob:; style-src 'unsafe-inline' data:; img-src data: blob:; font-src data: blob:; media-src data: blob:; worker-src data: blob:; form-action 'none'; base-uri 'none'";
const UNSUPPORTED_SCRIPT = /\b(?:fetch|importScripts)\s*\(|\bnew\s+(?:XMLHttpRequest|WebSocket|EventSource|SharedWorker|Worker)\s*\(|\bimport\s*[({"'*]|\bexport\s+[^;\n]*\bfrom\s*["']/m;

export async function packAttachment(
    readAsset: ReturnType<typeof createAssetReader>, baseUrl: string, path: string,
): Promise<{ src: string; title: string; dependencies: number }> {
    const decode = new TextDecoder();
    const doc = parse(decode.decode(await readAsset(path)));
    const nodes = [...elements(doc)];
    const dependencies = new Set<string>();
    let assetBytes = 0;
    function embedded(mime: string, bytes: Uint8Array | string): string {
        assetBytes += typeof bytes === 'string' ? new TextEncoder().encode(bytes).byteLength : bytes.byteLength;
        if (assetBytes > MAX_RESOURCE_BYTES) throw new Error('Inline attachment dependencies exceed the export size budget');
        return dataUrl(mime, bytes);
    }
    const head = nodes.find(el => el.tagName === 'head')!;
    const title = nodes.find(el => el.tagName === 'title');
    function resolve(value: string, base: string): string {
        const resolved = localAssetPath(value, baseUrl, base);
        if (!resolved) throw new Error('Attachment dependency is outside the workspace assets directory');
        dependencies.add(resolved);
        return resolved;
    }
    const embed = async (value: string, base: string) => {
        if (/^(?:data:|#)/i.test(value)) return value;
        const asset = resolve(value, base);
        return embedded(resourceMime(asset), await readAsset(asset));
    };
    for (const el of nodes) {
        const tag = el.tagName.toLowerCase();
        if (['iframe', 'frame', 'frameset', 'base', 'object', 'embed'].includes(tag)
            || (tag === 'meta' && attr(el, 'http-equiv').trim().toLowerCase() === 'refresh')
            || el.attrs.some(a => a.name === 'srcset')) {
            throw new Error('Attachment contains a nested page, redirect, or srcset');
        }
        if (tag === 'script') {
            const src = attr(el, 'src');
            const type = attr(el, 'type').trim().toLowerCase();
            if (type === 'importmap') throw new Error('Attachment contains an import map');
            const source = src ? decode.decode(await readAsset(resolve(src, path))) : textContent(el);
            if ((!type || type === 'module' || /javascript|ecmascript/.test(type)) && UNSUPPORTED_SCRIPT.test(source)) {
                throw new Error('Attachment contains a dynamic request or unbundled script import');
            }
            if (src) {
                setAttr(el, 'src', embedded('text/javascript;charset=utf-8', source));
                el.attrs = el.attrs.filter(a => !['crossorigin', 'integrity'].includes(a.name));
            }
        } else if (tag === 'link') {
            const rel = attr(el, 'rel').toLowerCase().split(/\s+/);
            if (rel.includes('modulepreload')) throw new Error('Attachment contains an unbundled module');
            const href = attr(el, 'href');
            if (rel.includes('stylesheet') && href) {
                const cssPath = resolve(href, path);
                const css = await inlineCss(decode.decode(await readAsset(cssPath)), value => embed(value, cssPath));
                const media = attr(el, 'media');
                el.nodeName = el.tagName = 'style';
                el.attrs = media ? [{ name: 'media', value: media }] : [];
                el.childNodes = [];
                defaultTreeAdapter.insertText(el, escapeStyle(css));
            } else if (rel.includes('icon') && href) {
                setAttr(el, 'href', await embed(href, path));
            } else {
                defaultTreeAdapter.detachNode(el);
            }
        } else if (tag === 'style') {
            const css = await inlineCss(textContent(el), value => embed(value, path));
            el.childNodes = [];
            defaultTreeAdapter.insertText(el, escapeStyle(css));
        } else {
            for (const a of el.attrs) {
                if (a.name === 'src' || a.name === 'poster' || (a.name === 'href' && ['image', 'use', 'feimage'].includes(tag))) {
                    a.value = await embed(a.value, path);
                }
            }
        }
        const style = attr(el, 'style');
        if (style) setAttr(el, 'style', await inlineCss(style, value => embed(value, path)));
    }
    const policy = defaultTreeAdapter.createElement('meta', head.namespaceURI, [
        { name: 'http-equiv', value: 'Content-Security-Policy' }, { name: 'content', value: ATTACHMENT_CSP },
    ]);
    const charset = defaultTreeAdapter.createElement('meta', head.namespaceURI, [{ name: 'charset', value: 'utf-8' }]);
    const first = head.childNodes[0];
    if (first) defaultTreeAdapter.insertBefore(head, policy, first);
    else defaultTreeAdapter.appendChild(head, policy);
    defaultTreeAdapter.insertBefore(head, charset, policy);
    const html = nodes.find(el => el.tagName === 'html')!;

    return {
        src: dataUrl('text/html;charset=utf-8', '<!doctype html>' + serializeOuter(html)),
        title: title ? textContent(title) : '',
        dependencies: dependencies.size,
    };
}

const MATH_ROOT = '/stage/protyle/js/katex/';
export async function loadMath(client: SiYuanClient): Promise<{ css: string; script: string; fonts: number }> {
    async function get(name: string) {
        const response = await client.requestResource(MATH_ROOT + name);
        if (!response.ok) throw new Error('SiYuan KaTeX resource is unavailable (HTTP ' + response.status + ')');
        return response;
    }
    const [style, engine] = await Promise.all([get('katex.min.css'), get('katex.min.js')]);
    const css = await style.text();
    let embedded = '', end = 0, fonts = 0;
    for (const face of css.matchAll(/@font-face\s*\{[^}]+\}/gi)) {
        const file = /url\(\s*["']?(fonts\/[\w.-]+\.woff2)["']?\s*\)/i.exec(face[0])?.[1];
        if (!file) throw new Error('SiYuan KaTeX stylesheet has an unsupported font definition');
        const bytes = new Uint8Array(await (await get(file)).arrayBuffer());
        if (bytes.length < 4 || String.fromCharCode(...bytes.subarray(0, 4)) !== 'wOF2') {
            throw new Error('SiYuan KaTeX font is unavailable or invalid');
        }
        embedded += css.slice(end, face.index) + face[0].replace(/\bsrc\s*:[^;}]+/i, 'src:url("' + dataUrl('font/woff2', bytes) + '") format("woff2")');
        end = face.index! + face[0].length;
        fonts++;
    }
    const script = await engine.text();
    if (!fonts || !script.includes('renderToString')) throw new Error('SiYuan KaTeX stylesheet or engine is unavailable');
    return { css: escapeStyle(embedded + css.slice(end)), script: dataUrl('text/javascript;charset=utf-8', script), fonts };
}

export async function loadCodeHighlighter(client: SiYuanClient): Promise<string> {
    const response = await client.requestResource('/stage/protyle/js/highlight.js/highlight.min.js');
    if (!response.ok) throw new Error('SiYuan Highlight.js resource is unavailable');
    const script = await response.text();
    if (!script.includes('highlightElement') || script.length > 1_250_000) {
        throw new Error('SiYuan Highlight.js resource is invalid or oversized');
    }
    return dataUrl('text/javascript;charset=utf-8', script);
}
