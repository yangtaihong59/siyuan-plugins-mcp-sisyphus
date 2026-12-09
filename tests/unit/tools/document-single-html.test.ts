import { describe, expect, it, vi } from 'vitest';
import { callDocumentTool } from '@/tools/document';
import { buildDefaultToolConfig } from '@/core/config';
import { SiYuanRequestError } from '@/api/errors';
import { HttpSiYuanClient } from '@/api/client';
import { createMockClient } from '../../helpers/mock-client';
import { parseResult } from '../../helpers/parse-result';

const id = '20261208000100-aaaaaaa';
const otherId = '20261208000100-bbbbbbb';
const dir = '/temp/export';
const site = 'http://test-siyuan.local';
const bytes = (value: string) => Buffer.from(value, 'utf8');
const config = buildDefaultToolConfig().document;
const missing = () => new SiYuanRequestError('api', 'Test fixture file absent', { status: 202, apiCode: 404 });

function fixture(options: { dom?: string; canRead?: boolean; files?: Record<string, string>; mathUnavailable?: boolean; highlightUnavailable?: boolean; unknownWrite?: boolean } = {}) {
    const saved = new Map<string, string>();
    const resources = new Map(Object.entries(options.files ?? {}));
    const permMgr = { reload: vi.fn(), canRead: vi.fn(() => options.canRead ?? true), canWrite: vi.fn(() => false), get: () => 'none' };
    const client = createMockClient({
        getBaseUrl: () => site,
        request: vi.fn(async (endpoint: string) => {
            if (endpoint === '/api/query/sql') return [{ id, root_id: id, box: 'notebook', path: '/' + id + '.sy', content: '示例' }];
            if (endpoint === '/api/block/getBlockDOM') return { id, dom: options.dom ?? '<p>Export fixture</p>' };
            if (endpoint === '/api/attr/getBlockAttrs') return { title: '示例' };
            if (endpoint === '/api/system/getConf') return { conf: { editor: { katexMacros: '{"\\\\foo":"x"}' } } };
            if (endpoint === '/api/file/readDir') {
                if (!saved.size) throw missing();
                return [...saved.keys()].map(path => ({ name: path.slice(dir.length + 1) }));
            }
            throw new Error('Unexpected endpoint: ' + endpoint);
        }),
        readFileBinary: vi.fn(async (path: string) => {
            if (!resources.has(path)) throw missing();
            return bytes(resources.get(path)!);
        }),
        requestResource: vi.fn(async (path: string) => {
            if (path.endsWith('highlight.min.js')) {
                return options.highlightUnavailable
                    ? new Response(null, { status: 404 })
                    : new Response('window.hljs = { highlightElement: () => {} };');
            }
            if (options.mathUnavailable) return new Response(null, { status: 404 });
            if (path.endsWith('katex.min.css')) return new Response('@font-face{font-family:KaTeX;src:url(fonts/Math.woff2),url(fonts/Math.woff)}');
            if (path.endsWith('katex.min.js')) return new Response('window.katex = { renderToString: () => "", render: () => {} };');
            if (path.endsWith('fonts/Math.woff2')) return new Response('wOF2font');
            throw new Error('Unexpected resource: ' + path);
        }),
        writeFile: vi.fn(async (path: string, html: string) => {
            saved.set(path, html);
            if (options.unknownWrite && saved.size === 1) throw new Error('write status unknown');
        }),
    });
    const run = async (filename?: string) => parseResult(await callDocumentTool(
        client, { action: 'export_single_html', id, ...(filename === undefined ? {} : { filename }) }, config, permMgr as never,
    ));
    return { run, saved, client, permMgr };
}

describe('document.export_single_html', () => {
    it('packs an image, tables, math and a sandboxed local frame while preserving ordinary links', async () => {
        const { run, saved, client, permMgr } = fixture({
            dom: '<div data-type="NodeParagraph" data-node-id="local"><div contenteditable="true">正文' +
                '<span data-type="a" data-href="siyuan://blocks/' + otherId + '">other note</span>' +
                '<a href="https://example.test/reference?a=1&amp;b=2">website</a>' +
                '<span data-type="block-ref" data-id="local">local block</span>' +
                '<img data-src="/assets/a.png" alt="A"><img src="assets/a.png"><span data-type="inline-math" data-content="x &lt; y"></span></div></div>' +
                '<div data-type="NodeTable"><table><tr><td colspan="2">Column</td></tr></table></div>' +
                '<div data-type="NodeIFrame" data-node-id="frame" style="height: 240px"><iframe title="A widget" src="assets/sub/app.html"></iframe></div>' +
                '<a href="assets/sub/app.html">ordinary HTML link</a>',
            files: {
                '/data/assets/a.png': 'PNG fixture',
                '/data/notebook/assets/sub/app.html': '<title>Widget</title><link rel=stylesheet href=style.css><script src=script.js defer></script><img src=../cover.png>',
                '/data/notebook/assets/sub/style.css': 'body {background:url(../cover.png)}',
                '/data/notebook/assets/sub/script.js': 'document.body.dataset.ready = "true";',
                '/data/notebook/assets/cover.png': 'Another PNG fixture',
            },
        });
        const result = await run();
        expect(result).toMatchObject({ success: true, path: dir + '/示例.html', stats: {
            images: 2, equations: 1, katexFonts: 1, interactiveAttachments: 1, attachmentDependencies: 3, failed: 0, skipped: 0,
        }, failed: [], skipped: [] });
        expect(permMgr.canWrite).not.toHaveBeenCalled();
        expect(result).not.toHaveProperty('html');
        const html = saved.get(result.path)!;
        expect(result.bytes).toBe(Buffer.byteLength(html));
        expect(html).toContain('正文');
        expect(html).toContain('data:image/png;base64,' + bytes('PNG fixture').toString('base64'));
        expect(html).toContain('<td colspan="2">Column</td>');
        expect(html).toContain('data-tex="x &lt; y"');
        expect(html).toContain('data:font/woff2;base64,');
        expect(html).toContain('href="siyuan://blocks/' + otherId + '"');
        expect(html).toContain('href="#local"');
        expect(html).toContain('href="https://example.test/reference?a=1&amp;b=2"');
        expect(html).toContain('href="assets/sub/app.html">ordinary HTML link');
        expect(html).toContain('sandbox="allow-scripts" referrerpolicy="no-referrer" title="A widget" height="240"');
        const data = /data:text\/html;charset=utf-8;base64,([^"]+)/.exec(html)![1];
        const frame = Buffer.from(data, 'base64').toString('utf8');
        expect(frame).toContain('Content-Security-Policy');
        expect(frame).toContain('data:text/javascript;charset=utf-8;base64,');
        expect(frame.match(/data:image\/png;base64,/g)).toHaveLength(2);
        expect(client.readFileBinary.mock.calls.filter(([path]) => path === '/data/assets/a.png')).toHaveLength(1);
    });

    it('degrades missing and unsupported resources without loading remote or unsafe paths', async () => {
        const { run, saved, client } = fixture({
            dom: '<p>Still there</p><img src="assets/missing.png" alt="Missing image">' +
                '<img src="https://example.test/remote.png" alt="External image">' +
                '<img src="assets/%2e%2e/conf/example.png"><iframe src="assets/bad.html" title="Interactive"></iframe>' +
                '<span data-type="inline-math" data-content="x^2"></span><script>window.evil = true</script>',
            files: { '/data/assets/bad.html': '<link rel="stylesheet" href="https://example.test/style.css">' },
            mathUnavailable: true,
        });
        const result = await run();
        expect(result.stats).toMatchObject({ images: 0, interactiveAttachments: 0, skipped: 2, failed: 3 });
        expect(result.failed).toEqual(expect.arrayContaining([
            expect.objectContaining({ kind: 'image', source: 'assets/missing.png' }),
            expect.objectContaining({ kind: 'attachment', source: 'assets/bad.html' }),
            expect.objectContaining({ kind: 'math', source: 'KaTeX' }),
        ]));
        expect(saved.get(result.path)).toContain('<code>x^2</code>');
        expect(saved.get(result.path)).toContain('Missing image');
        expect(saved.get(result.path)).not.toContain('window.evil');
        expect(client.readFileBinary.mock.calls.every(([path]) => path.includes('/assets/') && !path.includes('/conf/'))).toBe(true);
    });

    it('numbers existing and concurrent filenames in the workspace export directory', async () => {
        const { run, saved } = fixture();
        saved.set(dir + '/REPORT.html', 'Existing file');
        const results = await Promise.all([run('report.html'), run('report')]);
        expect(results.map(result => result.path)).toEqual([dir + '/report-2.html', dir + '/report-3.html']);
        expect(saved.get(dir + '/REPORT.html')).toBe('Existing file');
    });

    it('sanitizes kernel-reserved punctuation and bounds a UTF-8 filename', async () => {
        const { run } = fixture();
        const result = await run("报告试验(甲)&夏[乙]~");
        expect(result.path).toBe(dir + '/报告试验_甲__夏_乙__.html');
        const long = await run('🧪'.repeat(55));
        expect(long.path).toBe(dir + '/' + '🧪'.repeat(40) + '.html');
    });

    it('computes UTF-8 sizes without the missing goja Buffer.byteLength method', async () => {
        const { run, saved } = fixture({ dom: '<p>现场记录 🧪</p>' });
        const byteLength = vi.spyOn(Buffer, 'byteLength').mockImplementation(() => {
            throw new Error("Object has no member 'byteLength'");
        });
        let result: Awaited<ReturnType<typeof run>>;
        try {
            result = await run('测线记录 🧪');
        } finally {
            byteLength.mockRestore();
        }
        expect(result.path).toBe(dir + '/测线记录 🧪.html');
        expect(result.bytes).toBe(Buffer.byteLength(saved.get(result.path)!));
    });

    const codeAndCallout = '<div data-type="NodeCodeBlock" data-node-id="sample">' +
        '<div class="protyle-action"><span class="protyle-action__language">Python</span></div>' +
        '<div class="hljs"><div></div><div contenteditable="true">if x &lt; 2:\n    print("&lt;b&gt;")\n</div></div></div>' +
        '<div data-type="NodeCallout" data-subtype="IMPORTANT" data-node-id="notice">' +
        '<div class="callout-info" contenteditable="false">Important</div>' +
        '<div class="callout-content"><div data-type="NodeParagraph">Recheck the baseline.</div></div></div>';

    it('retains code whitespace and callout structure and embeds the offline highlighter', async () => {
        const { run, saved, client } = fixture({ dom: codeAndCallout });
        const result = await run();
        const html = saved.get(result.path);
        expect(result.failed).toEqual([]);
        expect(client.requestResource).toHaveBeenCalledWith('/stage/protyle/js/highlight.js/highlight.min.js');
        expect(html).toContain('<pre id="sample"><code class="language-python" data-language="python">if x &lt; 2:\n    print(&quot;&lt;b&gt;&quot;)\n</code></pre>');
        expect(html).toContain('<aside id="notice" class="callout" data-kind="important"><div class="callout-info">Important</div><div class="callout-content"><p>Recheck the baseline.</p></div></aside>');
        expect(html).toContain('<script src="data:text/javascript;charset=utf-8;base64,');
    });

    it('keeps readable code when the offline highlighter is unavailable', async () => {
        const { run, saved } = fixture({ dom: codeAndCallout, highlightUnavailable: true });
        const result = await run();
        expect(result.failed).toEqual([expect.objectContaining({ kind: 'code_highlight', source: 'Highlight.js' })]);
        expect(saved.get(result.path)).toContain('if x &lt; 2:\n    print');
        expect(saved.get(result.path)).not.toContain('<script');
    });

    it('checks source read permission and rejects a filename containing a directory', async () => {
        const { run, client, saved } = fixture({ canRead: false });
        await run();
        expect(client.request.mock.calls.map(([endpoint]) => endpoint)).toEqual(['/api/query/sql']);
        expect(saved.size).toBe(0);
        const permitted = fixture();
        await permitted.run('../outside.html');
        expect(permitted.client.request).not.toHaveBeenCalled();
        expect(permitted.saved.size).toBe(0);
    });

    it('uses the next name if an unacknowledged write created a file', async () => {
        const { run, saved, client } = fixture({ unknownWrite: true });
        await run('receipt');
        const acknowledged = await run('receipt');
        expect(acknowledged.path).toBe(dir + '/receipt-2.html');
        expect(client.writeFile).toHaveBeenCalledTimes(2);
        expect(saved.size).toBe(2);
    });

    it('recognizes a missing streamed asset from the getFile 202 envelope', async () => {
        vi.stubGlobal('fetch', vi.fn(async () => Response.json({ code: 404, msg: 'File missing' }, { status: 202 })));
        const client = new HttpSiYuanClient({ baseUrl: site });
        const consume = vi.fn();
        await expect(client.streamFile!('/data/assets/missing.png', consume)).rejects.toMatchObject({ apiCode: 404, status: 202 });
        expect(consume).not.toHaveBeenCalled();
    });
});
