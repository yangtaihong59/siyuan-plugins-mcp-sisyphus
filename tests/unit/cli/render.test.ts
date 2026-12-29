import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ToolResult } from '@/tools/internal/shared';
import { extractPaginationInfo, renderCliError, renderToolResult, summarizeSqlScope } from '@/cli/render';

it('allows continuing a filtered page with an unknown total', () => {
    const result: ToolResult = { content: [{ type: 'text', text: JSON.stringify({ data: [], total: null, page: 1, pageCount: 3, hasNextPage: true }) }] };
    expect(extractPaginationInfo(result)).toEqual({ page: 1, pageCount: 3, hasNextPage: true });
});

function captureStdIO() {
    let stdout = '';
    let stderr = '';

    const stdoutSpy = vi.spyOn(process.stdout, 'write').mockImplementation(((chunk: string | Uint8Array) => {
        stdout += String(chunk);
        return true;
    }) as typeof process.stdout.write);

    const stderrSpy = vi.spyOn(process.stderr, 'write').mockImplementation(((chunk: string | Uint8Array) => {
        stderr += String(chunk);
        return true;
    }) as typeof process.stderr.write);

    return {
        get stdout() { return stdout; },
        get stderr() { return stderr; },
        restore() {
            stdoutSpy.mockRestore();
            stderrSpy.mockRestore();
        },
    };
}

describe('cli/render', () => {
    const stdoutTTY = Object.getOwnPropertyDescriptor(process.stdout, 'isTTY');
    const stderrTTY = Object.getOwnPropertyDescriptor(process.stderr, 'isTTY');

    beforeEach(() => {
        Object.defineProperty(process.stdout, 'isTTY', { configurable: true, value: false });
        Object.defineProperty(process.stderr, 'isTTY', { configurable: true, value: false });
    });

    afterEach(() => {
        if (stdoutTTY) Object.defineProperty(process.stdout, 'isTTY', stdoutTTY);
        if (stderrTTY) Object.defineProperty(process.stderr, 'isTTY', stderrTTY);
    });

    it.each([
        ['a'.repeat(118) + '😀tail', 'a'.repeat(118) + '…', -1000001],
        ['a'.repeat(117) + '😀tail', 'a'.repeat(117) + '😀…', 999999],
        ['a'.repeat(119) + '😀tail', 'a'.repeat(119) + '…', 1000000],
        ['a'.repeat(118) + '😀', 'a'.repeat(118) + '😀', 1000001],
        ['a'.repeat(120), 'a'.repeat(120), -1],
        ['a'.repeat(121), 'a'.repeat(119) + '…', 0],
        ['a'.repeat(1000), 'a'.repeat(119) + '…', 1000000000],
        ['ab😀', 'ab😀', 42],
    ])('truncates rendered names without splitting a code point', (name, expected, count) => {
        const io = captureStdIO();
        try {
            const result: ToolResult = {
                content: [{ type: 'text', text: JSON.stringify([{ name, count }]) }],
            };
            expect(renderToolResult(result, { json: false, debug: false })).toBe(0);
            expect(io.stdout).toBe(`• 1 item\n\nItems\n  • Name: ${expected} · Count: ${count}\n`);
        } finally {
            io.restore();
        }
    });

    it('keeps --json output compact for script usage', () => {
        const io = captureStdIO();
        const result: ToolResult = {
            content: [{ type: 'text', text: '{\n  "ok": true,\n  "count": 2\n}' }],
        };

        const code = renderToolResult(result, { json: true, debug: false });

        expect(code).toBe(0);
        expect(io.stdout).toBe('{"ok":true,"count":2}\n');
        expect(io.stderr).toBe('');
        io.restore();
    });

    it('shows image metadata by default without printing Base64', () => {
        const io = captureStdIO();
        const result: ToolResult = {
            content: [
                { type: 'text', text: JSON.stringify({ documentID: 'doc-1', path: 'assets/image.png', mimeType: 'image/png', bytes: 7 }) },
                { type: 'image', data: 'BASE64_SENTINEL', mimeType: 'image/png' },
            ],
        };

        expect(renderToolResult(result, { json: false, debug: false })).toBe(0);
        expect(io.stdout).toContain('assets/image.png');
        expect(io.stdout).toContain('image/png');
        expect(io.stdout).not.toContain('BASE64_SENTINEL');
        io.restore();
    });

    it('includes non-text image content for explicit --json output', () => {
        const io = captureStdIO();
        const result: ToolResult = {
            content: [
                { type: 'text', text: JSON.stringify({ documentID: 'doc-1', path: 'assets/image.png' }) },
                { type: 'image', data: 'BASE64_SENTINEL', mimeType: 'image/png' },
            ],
        };

        expect(renderToolResult(result, { json: true, debug: false })).toBe(0);
        expect(JSON.parse(io.stdout)).toEqual({
            documentID: 'doc-1',
            path: 'assets/image.png',
            content: [{ type: 'image', data: 'BASE64_SENTINEL', mimeType: 'image/png' }],
        });
        io.restore();
    });

    it('renders paginated data as summary plus list', () => {
        const io = captureStdIO();
        const result: ToolResult = {
            content: [{
                type: 'text',
                text: JSON.stringify({
                    data: [
                        { id: 'doc-1', title: 'Daily Note', path: '/Daily Note' },
                        { id: 'doc-2', title: 'Weekly Note', path: '/Weekly Note' },
                    ],
                    total: 5,
                    page: 1,
                    pageCount: 3,
                    pageSize: 2,
                    hasNextPage: true,
                }),
            }],
        };

        const code = renderToolResult(result, { json: false, debug: false });

        expect(code).toBe(0);
        expect(io.stdout).toContain('✓ 2 of 5 items · page 1/3');
        expect(io.stdout).toContain('Page Size');
        expect(io.stdout).toContain('Has Next Page');
        expect(io.stdout).toContain(': 2');
        expect(io.stdout).toContain(': true');
        expect(io.stdout).toContain('Items');
        expect(io.stdout).toContain('ID: doc-1 · Title: Daily Note · Path: /Daily Note');
        expect(io.stdout).toContain('Next Step');
        expect(io.stdout).toContain('Enter/n for next page');
        io.restore();
    });

    it('shows the full MCP page for paginated output', () => {
        const io = captureStdIO();
        const data = Array.from({ length: 12 }, (_, index) => ({
            id: `doc-${index + 1}`,
            title: `Doc ${index + 1}`,
            path: `/Doc ${index + 1}`,
        }));
        const result: ToolResult = {
            content: [{
                type: 'text',
                text: JSON.stringify({
                    data,
                    total: 24,
                    page: 1,
                    pageCount: 2,
                    pageSize: 12,
                    hasNextPage: true,
                }),
            }],
        };

        const code = renderToolResult(result, { json: false, debug: false });

        expect(code).toBe(0);
        expect(io.stdout).toContain('ID: doc-12 · Title: Doc 12 · Path: /Doc 12');
        expect(io.stdout).not.toContain('more item(s) not shown');
        io.restore();
    });

    it('extracts pagination metadata from tool results', () => {
        const result: ToolResult = {
            content: [{
                type: 'text',
                text: JSON.stringify({
                    data: [{ id: 'doc-1' }],
                    total: 3,
                    page: 2,
                    pageCount: 3,
                    pageSize: 1,
                    hasNextPage: true,
                }),
            }],
        };

        expect(extractPaginationInfo(result)).toEqual({
            page: 2,
            pageCount: 3,
            hasNextPage: true,
        });
    });

    it('formats structured help payloads for terminal reading', () => {
        const io = captureStdIO();
        const result: ToolResult = {
            content: [{
                type: 'text',
                text: JSON.stringify({
                    tool: 'document',
                    action: 'create',
                    hint: 'Use notebook + path + markdown, then verify with document(action="resolve", id="...", include=["path"]).',
                    shapes: ['notebook + path + markdown'],
                    requiredFields: ['notebook', 'path', 'markdown'],
                    example: { action: 'create', notebook: 'nb', path: '/Inbox/Test', markdown: 'Hello' },
                    guidance: ['Auto-creates missing parents. Use document(action="resolve", notebook="nb", hpath="/Inbox/Test", include=["ids"]) to resolve IDs.'],
                    requiresConfirmation: false,
                    fullDocResource: 'siyuan://help/action/document/create',
                }),
            }],
        };

        renderToolResult(result, { json: false, debug: false });

        expect(io.stdout).toContain('document create');
        expect(io.stdout).toContain('Use --notebook + --path + --markdown');
        expect(io.stdout).toContain(`siyuan-sisyphus document resolve --id ... --include-json '["path"]'`);
        expect(io.stdout).toContain('Accepted Shapes');
        expect(io.stdout).toContain('--notebook + --path + --markdown');
        expect(io.stdout).toContain('Required Fields');
        expect(io.stdout).toContain('--notebook, --path, --markdown');
        expect(io.stdout).toContain('siyuan-sisyphus document create --notebook nb --path /Inbox/Test --markdown Hello');
        expect(io.stdout).toContain(`siyuan-sisyphus document resolve --notebook nb --hpath /Inbox/Test --include-json '["ids"]'`);
        expect(io.stdout).toContain('Resource: siyuan-sisyphus help document create');
        io.restore();
    });

    it('renders alternative required shapes once, as "one of"', () => {
        const io = captureStdIO();
        try {
            renderToolResult({ content: [{ type: 'text', text: JSON.stringify({
                tool: 'document', action: 'remove', shapes: ['id', 'notebook + path'], requiredFields: [['id'], ['notebook', 'path']],
                example: { action: 'remove', id: 'd1' }, requiresConfirmation: true, fullDocResource: 'siyuan://help/action/document/remove',
                oneStep: { tier: 3, rule: 'Enabled, but this write always uses the two steps (not on the one-step list).' },
            }) }] }, { json: false, debug: false });
            renderToolResult({ content: [{ type: 'text', text: JSON.stringify({
                tool: 'block', action: 'update', shapes: ['id + dataType + data'], requiredFields: [['id', 'dataType', 'data'], ['items']],
                example: { action: 'update', id: 'b1' }, fullDocResource: 'siyuan://help/action/block/update',
                oneStep: { tier: 2, rule: 'Enabled: may commit without validateOnly only with ifMatch from a fresh read of the target; otherwise use the two steps.', ifMatchReads: ['block get-kramdown --id'] },
            }) }] }, { json: false, debug: false });
        } finally {
            io.restore();
        }
        expect(io.stdout).toContain('one of: --id | --notebook + --path');
        expect(io.stdout).toContain('one of: --id + --data-type + --data | --items');
        expect(io.stdout).not.toContain('Accepted Shapes');
        expect(io.stdout).not.toContain('none fixed by the schema');
        expect(io.stdout).toContain('always uses the two steps');
        expect(io.stdout).toContain('If Match (from a read of this exact target id/path) is printed by: siyuan-sisyphus block get-kramdown --id');
    });

    it('formats curated help examples for terminal reading', () => {
        const io = captureStdIO();
        const result: ToolResult = {
            content: [{
                type: 'text',
                text: JSON.stringify({
                    tool: 'document',
                    action: 'create',
                    shapes: ['notebook'],
                    requiredFields: ['notebook'],
                    example: { action: 'create', notebook: 'nb' },
                    examples: [
                        {
                            title: 'Create a child document by notebook-local hpath (recommended)',
                            description: 'The path is inside the notebook. Do not include the notebook name, and do not pass a .sy storage path here.',
                            mcp: {
                                action: 'create',
                                notebook: 'nb',
                                path: '/Folder/Parent/New Child',
                                markdown: 'Body',
                            },
                        },
                        {
                            title: 'Create with a storage parent path returned by lookup',
                            description: 'Only parentPath accepts this .sy storage path form; path does not.',
                            mcp: {
                                action: 'create',
                                notebook: 'nb',
                                parentPath: '/20240318112233-abc123.sy',
                                title: 'New Child',
                            },
                        },
                    ],
                    guidance: [],
                    requiresConfirmation: false,
                }),
            }],
        };

        renderToolResult(result, { json: false, debug: false });

        expect(io.stdout).toContain('Examples');
        expect(io.stdout).toContain('Create a child document by notebook-local hpath (recommended)');
        expect(io.stdout).toContain('Do not include the notebook name');
        expect(io.stdout).toContain('siyuan-sisyphus document create --notebook nb --path "/Folder/Parent/New Child" --markdown Body');
        expect(io.stdout).toContain('Create with a storage parent path returned by lookup');
        expect(io.stdout).toContain('siyuan-sisyphus document create --notebook nb --parent-path /20240318112233-abc123.sy --title "New Child"');
        expect(io.stdout).not.toContain('siyuan-sisyphus document create --notebook nb\n');
        io.restore();
    });

    it('renders validation errors with fields and hints', () => {
        const io = captureStdIO();
        const result: ToolResult = {
            isError: true,
            content: [{
                type: 'text',
                text: JSON.stringify({
                    error: {
                        type: 'validation',
                        message: 'Invalid arguments.',
                        fields: [
                            { path: 'query', message: 'query is required.' },
                            { path: 'pageSize', message: 'must be positive.' },
                        ],
                        hint: 'Verify the block ID with block(action="info", id="...") or locate it via search(action="fulltext", query="...").',
                        details: 'Expected query/pageSize to be valid.',
                    },
                }),
            }],
        };

        const code = renderToolResult(result, { json: false, debug: false });

        expect(code).toBe(1);
        expect(io.stderr).toContain('✗ [validation] Invalid arguments.');
        expect(io.stderr).toContain('Fields');
        expect(io.stderr).toContain('query — query is required.');
        expect(io.stderr).toContain('pageSize — must be positive.');
        expect(io.stderr).toContain('Hint');
        expect(io.stderr).toContain('siyuan-sisyphus block info --id ...');
        expect(io.stderr).toContain('siyuan-sisyphus search fulltext --query ...');
        expect(io.stderr).toContain('Details');
        expect(io.stderr).toContain('query/pageSize');
        io.restore();
    });

    it('emits translated JSON for CLI help payloads', () => {
        const io = captureStdIO();
        const result: ToolResult = {
            content: [{
                type: 'text',
                text: JSON.stringify({
                    tool: 'block',
                    commonActions: ['append'],
                    advancedActions: [],
                    guidance: ['block(action="append") with a document ID targets the document end.'],
                    actionSummaries: {
                        append: 'requires: dataType, data, parentID',
                    },
                    detailsHint: 'Call block(action="help", topic="<actionName>") for required fields.',
                }),
            }],
        };

        renderToolResult(result, { json: true, debug: false });

        expect(JSON.parse(io.stdout)).toMatchObject({
            guidance: ['siyuan-sisyphus block append with a document ID targets the document end.'],
            actionSummaries: {
                append: 'requires: --data-type, --data, --parent-id',
            },
            detailsHint: 'Call siyuan-sisyphus help block <action-name> for required fields.',
        });
        io.restore();
    });

    it('uses the shared CLI error renderer for plain failures', () => {
        const io = captureStdIO();

        renderCliError(new Error('Unknown action "oops".'));

        expect(io.stderr).toContain('✗ Unknown action "oops".');
        io.restore();
    });
});

describe('flattenAvRowCells', () => {
    it('labels AV query cells with column names for human output', async () => {
        const { flattenAvRowCells } = await import('@/cli/render');
        const payload = {
            rows: [{ rowID: 'r1', cells: {
                c1: { type: 'block', value: '原则', formatted: '原则' },
                c2: { type: 'select', value: ['读完'], formatted: '读完' },
                c3: { type: 'number', value: 9, formatted: '9' },
                c4: { type: 'select', value: [], formatted: '' },
            } }],
            columns: [{ name: '书名', columnID: 'c1' }, { name: '状态', columnID: 'c2' }, { name: '评分', columnID: 'c3' }, { name: '单选', columnID: 'c4' }],
        };
        expect((flattenAvRowCells(payload) as any).rows).toEqual(['Row ID: r1 · 书名: 原则 · 状态: 读完 · 评分: 9']);
    });

    it('leaves payloads without AV rows untouched', async () => {
        const { flattenAvRowCells } = await import('@/cli/render');
        const payload = { rows: [{ id: 1 }] };
        expect(flattenAvRowCells(payload)).toBe(payload);
    });
});

describe('cli/render read metadata and guidance', () => {
    const scope = {
        mode: 'restricted', readableNotebooks: ['a', 'b'], excludedNotebooks: 2,
        readable: [{ id: 'a', name: 'Research', closed: true }, { id: 'b', name: 'Lab' }],
        excluded: [{ id: 'c', name: 'Private' }, { id: 'd', name: '私密' }],
        hint: 'long hint '.repeat(40),
    };
    const run = (payload: unknown, isError = false, json = false) => {
        const io = captureStdIO();
        try {
            renderToolResult({ content: [{ type: 'text', text: JSON.stringify(payload) }], ...(isError ? { isError: true } : {}) }, { json, debug: false });
        } finally {
            io.restore();
        }
        return io;
    };

    it('collapses a restricted SQL scope and readInfo to one line each in human output', () => {
        const io = run({ data: [{ id: 'x' }], total: 1, scope, readInfo: { scope: 'sql_query', representation: 'sql_rows', coverage: 'partial', limitations: ['notebook_scoped'] } });
        expect(io.stdout).toContain('Restricted: covers 1 readable open notebook(s): Lab; unreadable, excluded: 2 (Private, 私密); closed, not indexed: 1 (Research)');
        expect(io.stdout).toContain('sql_query as sql_rows · coverage partial · limits: notebook_scoped');
        expect(io.stdout).not.toContain('readableNotebooks');
        expect(io.stdout).not.toContain('long hint');
        // The data comes before the metadata.
        expect(io.stdout.indexOf('ID: x')).toBeLessThan(io.stdout.indexOf('Restricted:'));
    });

    it('reads closed notebooks from the separate closed list', () => {
        const current = { mode: 'restricted', readableNotebooks: ['a', 'b'], excludedNotebooks: 1,
            readable: [{ id: 'b', name: 'Lab' }], closed: [{ id: 'a', name: 'Research' }], excluded: [{ id: 'c', name: 'Private' }] };
        expect(summarizeSqlScope(current)).toContain('covers 1 readable open notebook(s): Lab; unreadable, excluded: 1 (Private); closed, not indexed: 1 (Research)');
    });

    it('caps covered notebook names and separates unreadable from closed', () => {
        const many = { mode: 'restricted', readableNotebooks: [], excludedNotebooks: 0,
            readable: Array.from({ length: 7 }, (_, i) => ({ id: `n${i}`, name: `N${i}` })), excluded: [] };
        expect(summarizeSqlScope(many)).toBe('Restricted: covers 7 readable open notebook(s): N0, N1, N2, N3, N4, +2 more; unreadable, excluded: 0; tables: blocks, spans, attributes, assets, refs, file_annotation_refs (--json for the full scope).');
    });

    it('prints get_attrs keys verbatim and drops uiRefresh from human output', () => {
        const io = captureStdIO();
        try {
            renderToolResult({ content: [{ type: 'text', text: JSON.stringify({ id: 'b1', 'custom-status': 'done', updated: '20261029' }) }] }, { json: false, debug: false, rawKeys: true });
            renderToolResult({ content: [{ type: 'text', text: JSON.stringify({ success: true, avID: 'a1', uiRefresh: { attempted: true } }) }] }, { json: false, debug: false });
        } finally {
            io.restore();
        }
        expect(io.stdout).toContain('custom-status: done');
        expect(io.stdout).not.toContain('Custom Status');
        expect(io.stdout).not.toContain('Ui Refresh');
    });

    it('keeps the full scope in --json output', () => {
        expect(JSON.parse(run({ data: [], total: 0, scope }, false, true).stdout).scope).toEqual(scope);
    });

    it('prints warnings and hints untruncated', () => {
        const warning = `Closed notebooks are skipped by SiYuan (${'X, '.repeat(60)}); open them with notebook set_open_state`;
        expect(run({ success: true, warning }).stdout).toContain('notebook set_open_state');
    });

    it('turns a state_changed error into a CLI rerun instruction', () => {
        const io = run({ success: false, error: { code: 'state_changed', message: 'The target changed after it was read. No write was attempted.', revalidateRequired: true, hint: 'Rerun the validateOnly preflight' } }, true);
        expect(io.stderr).toContain('Rerun the command with --validate-only');
        expect(io.stderr).not.toContain('validateOnly preflight');
    });

    it('turns a stale ifMatch into a re-read instruction', () => {
        const io = run({ success: false, error: { code: 'state_changed', message: 'The target changed since the read that produced ifMatch. No write was attempted.', expectedField: 'ifMatch', revalidateRequired: true } }, true);
        expect(io.stderr).toContain('Read the target again');
        expect(io.stderr).toContain('--if-match');
        expect(io.stderr).not.toContain('--validate-only');
    });

    it('prints the one-step rule in action help only when the server sent it', () => {
        const help = { tool: 'block', action: 'update', writeWorkflow: ['x'], example: { action: 'update' } };
        expect(run(help).stdout).not.toContain('One-step');
        const io = run({ ...help, oneStep: { tier: 2, rule: 'Enabled: may commit without validateOnly only with ifMatch from a fresh read of the target; otherwise use the two steps.' } });
        expect(io.stdout).toContain('without --validate-only only with --if-match');
    });
});
