import { createRequire } from 'node:module';
import { expect, it } from 'vitest';
import { buildDefaultToolConfig, normalizeToolConfig } from '@/core/config';
import { previewMemory, bindMemory } from '@/core/memory-setup';
import { callMemoryTool } from '@/tools/memory';
import { listAllTools } from '@/mcp/tool-registry';
import { createMockClient } from '../../helpers/mock-client';
import { createMockPermissionManager } from '../../helpers/mock-permissions';
import { parseResult } from '../../helpers/parse-result';
import { measureApproxText } from '@/shared/token-estimate';
import { orderedMemoryKernel } from '../../helpers/memory-kernel';

const id = (n: number) => '20261220000000-' + String(n).padStart(7, '0');
const notebookId = id(1);
const binding = { notebookId, rootId: id(2), core: id(3), projects: id(4), handoffs: id(5),
    entries: [{ name: 'A', project: id(6), handoff: id(7) }, { name: 'AA', project: id(8), handoff: id(9) }] };
const config = normalizeToolConfig({ memory: { enabled: true, binding } });

it('keeps memory opt-in and round trips validated bindings', () => {
    expect(listAllTools(buildDefaultToolConfig()).some(t => t.name === 'memory')).toBe(false);
    expect(listAllTools(config).some(t => t.name === 'memory')).toBe(true);
    expect(config.memory.binding).toEqual(binding);
    expect(normalizeToolConfig({ memory: { binding: { ...binding, core: binding.projects } } }).memory.binding).toBeUndefined();
});

it('previews without writing, creates only missing paths and reuses a completed tree read-only', async () => {
    const docs = new Map([['/Root', id(2)]]);
    const client = createMockClient({ request: async (endpoint: string, args: { path: string }) => {
        if (endpoint.endsWith('getIDsByHPath')) return docs.has(args.path) ? [docs.get(args.path)] : [];
        expect(endpoint).toBe('/api/filetree/createDocWithMd');
        expect(docs.has(args.path)).toBe(false);
        docs.set(args.path, id(docs.size + 2));
        return docs.get(args.path);
    } });
    const preview = () => previewMemory(client, notebookId, '/Root', ['A', 'AA']);
    const plan = await preview();
    expect(client.requestWrite).not.toHaveBeenCalled();
    await expect(bindMemory(client, plan, () => false)).rejects.toThrow('Write permission');
    const space = await bindMemory(client, plan, () => true);
    expect(space.entries.map(e => e.name)).toEqual(['A', 'AA']);
    expect(await bindMemory(client, await preview(), () => false)).toEqual(space);
    expect(client.requestWrite).toHaveBeenCalledTimes(9);
    await expect(bindMemory(client, plan, () => true)).rejects.toThrow('Tree changed');
});

it('blocks ambiguity before creating any paths', async () => {
    const client = createMockClient({ request: async () => [id(2), id(3)] });
    await expect(previewMemory(client, notebookId, '/Root', [])).rejects.toThrow('Ambiguous');
    expect(client.requestWrite).not.toHaveBeenCalled();
});

it('rejects revoked permissions, unbound spaces and unknown projects without searching', async () => {
    const client = createMockClient();
    for (const [project, canRead, bound] of [['B', true, true], ['A', false, true], ['A', true, false]] as const) {
        const result = await callMemoryTool(client, { action: 'boot', project }, bound ? config.memory :
            { ...buildDefaultToolConfig().memory, enabled: true }, createMockPermissionManager({ canRead: () => canRead }));
        expect(result.isError).toBe(true);
    }
    expect(client.request).not.toHaveBeenCalled();
});

it('executes scoped SQL for core, latest handoff and literal recall, then rechecks live paths', async () => {
    const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite');
    const db = new DatabaseSync(':memory:');
    db.exec('CREATE TABLE blocks (id TEXT PRIMARY KEY, root_id, box, path, type, content, updated, sort)');
    db.exec('CREATE TABLE refs (box, root_id, def_block_root_id)');
    const paths = new Map<string, string>();
    const bodies = new Map<string, string>();
    function add(n: number, folder: number[], title: string, count = 1) {
        const path = '/' + [2, ...folder, n].map(id).join('/') + '.sy';
        paths.set(id(n), path);
        const body = Array.from({length: count}, (_, i) => "O'Brien 发布 " + i).join('\n\n');
        bodies.set(id(n), body);
        const insert = db.prepare('INSERT INTO blocks VALUES(?,?,?,?,?,?,?,?)');
        insert.run(id(n), id(n), notebookId, path, 'd', title, n, 0);
        for (let i = 0; i < count; i++) insert.run(id(n * 100 + i), id(n), notebookId, path, 'p', "O'Brien 发布 " + i, n, i);
    }
    add(10, [3], 'core');
    add(11, [4, 6], 'decision');
    add(12, [4, 8], 'other');
    add(13, [5, 7], 'old');
    add(14, [5, 7], 'latest');
    add(15, [20], 'archive');
    add(16, [21], 'pending');
    add(17, [3], 'long', 80);
    add(18, [3, 17], 'nested');
    db.prepare('INSERT INTO refs VALUES(?,?,?)').run(notebookId,id(11),id(10));
    db.prepare('INSERT INTO refs VALUES(?,?,?)').run(notebookId,id(11),id(12));
    const client = createMockClient({ request: async (endpoint: string, args: any) => {
        if (endpoint.endsWith('semanticSearchBlock')) return {blocks:[{id:id(1000)},{id:id(1200)},{id:id(1500)}]};
        if (endpoint === '/api/query/sql') return db.prepare(args.stmt).all();
        if (endpoint === '/api/block/getBlockKramdown') return { id: args.id, kramdown: bodies.get(args.id) };
        expect(endpoint).toBe('/api/filetree/getPathByID');
        return { notebook: notebookId, path: args.id === id(3) ? '/' + id(2) + '/' + id(3) + '.sy' : paths.get(args.id) };
    } });
    async function titles(args: Record<string, unknown>) {
        const result = await callMemoryTool(client, args, config.memory, createMockPermissionManager());
        expect(result.isError, JSON.stringify(result)).not.toBe(true);
        return parseResult(result).items.map((item: any) => item.title);
    }
    expect(await titles({ action: 'boot' })).toEqual(['long', 'core']);
    expect(await titles({ action: 'boot', project: 'A' })).toEqual(['latest', 'long', 'core']);
    expect(await titles({ action: 'recall', project: 'A', query: "O'Brien" })).toEqual(['decision', 'long', 'core', 'latest', 'old']);
    expect(await titles({ action: 'recall', project: 'A', query: "x' OR 1=1 --" })).toEqual([]);
    expect(await titles({action:'recall',project:'A',query:'decision',linked:true})).toEqual(['decision','core']);
    expect(await titles({action:'recall',project:'A',query:'synonym',semantic:true})).toEqual(['core']);
    db.exec("ALTER TABLE blocks ADD COLUMN hash TEXT DEFAULT 'rev1'");
    const review = await callMemoryTool(client, {action:'review',queue:'active'}, {
        ...config.memory, actions:{...config.memory.actions, review:true}
    }, createMockPermissionManager());
    expect(parseResult(review).items.map((item:any) => item.title)).toEqual(['long','core']);
    expect(parseResult(review).items[0]).toMatchObject({truncated: true});
    expect(parseResult(review).items[1]).toMatchObject({truncated: false, excerpt: "O'Brien 发布 0"});
    paths.set(id(11), paths.get(id(11))!.replace(id(6), id(8)));
    expect(await titles({ action: 'recall', project: 'A', query: 'decision' })).toEqual([]);
    expect(client.requestWrite).not.toHaveBeenCalled();
    db.close();
});

it('boots with headings and multiple paragraphs in kernel order', async () => {
    const body = '先交代背景。\n\n## 决定\n\n接口统一走 v2。\n\n## 下一步\n\n补充测试。';
    const {db, client, documentID} = orderedMemoryKernel(body);
    try {
        const result = await callMemoryTool(client, {action: 'boot'}, config.memory, createMockPermissionManager());
        expect(parseResult(result)).toMatchObject({
            items: [{documentID, excerpt: body}], truncated: false,
        });
    } finally { db.close(); }
});

it('omits kernel block metadata and preserves the same syntax in a code block', async () => {
    const literal = '{: id="20261220000000-0000100"}';
    const body = '## 决定\n\n' + '```text\n' + literal + '\n```';
    const kramdown = body.replace('## 决定', '## 决定\n{: id="20261220000000-0000200" memo="inline metadata"}');
    const {db, client} = orderedMemoryKernel(body, binding.core, kramdown);
    try {
        const result = await callMemoryTool(client, {action: 'boot'}, config.memory, createMockPermissionManager());
        expect(parseResult(result)).toMatchObject({ items: [{excerpt: body}], truncated: false });
    } finally { db.close(); }
});

it('uses the boot budget for a document prefix and reports omitted text', async () => {
    const body = '## 决定\n\n' + '接口使用新版。'.repeat(1000) + '\n\n## 下一步';
    const {db, client} = orderedMemoryKernel(body);
    try {
        const data = parseResult(await callMemoryTool(client, {action: 'boot'}, config.memory, createMockPermissionManager()));
        expect(data.truncated).toBe(true);
        expect(body.startsWith(data.items[0].excerpt)).toBe(true);
        expect(data.items[0].excerpt.length).toBeGreaterThan(2800);
        expect(measureApproxText(JSON.stringify(data)).approxTokens).toBeLessThanOrEqual(800);
    } finally { db.close(); }
});

it('keeps core preferences when a long handoff borrows their unused budget', async () => {
    const project = binding.entries[0];
    const handoff = '项目进展。'.repeat(800);
    const {db, client, addDocument} = orderedMemoryKernel('回答先给结论。');
    try {
        addDocument({documentID: id(11), title: '第二条偏好', body: '检查结论。'});
        addDocument({documentID: id(12), title: '项目交接', body: handoff, sectionID: binding.handoffs, projectID: project.handoff});
        const data = parseResult(await callMemoryTool(client, {action: 'boot', project: project.name}, config.memory, createMockPermissionManager()));
        expect(data.items).toMatchObject([
            {documentID: id(12), source: 'handoff'},
            {documentID: id(10), excerpt: '回答先给结论。'},
            {documentID: id(11), excerpt: '检查结论。'},
        ]);
        expect(data.items[0].excerpt.length).toBeGreaterThan(2500);
        expect(handoff.startsWith(data.items[0].excerpt)).toBe(true);
        expect(data.truncated).toBe(true);
        expect(measureApproxText(JSON.stringify(data)).approxTokens).toBeLessThanOrEqual(800);
    } finally { db.close(); }
});

it('keeps other core notes when a long core note borrows an unused handoff budget', async () => {
    const project = binding.entries[0];
    const {db, client, addDocument} = orderedMemoryKernel('核心正文。'.repeat(900));
    try {
        addDocument({documentID: id(11), title: '第二条偏好', body: '先验证再汇报。'});
        addDocument({documentID: id(12), title: '项目交接', body: '继续测试。', sectionID: binding.handoffs, projectID: project.handoff});
        const data = parseResult(await callMemoryTool(client, {action: 'boot', project: project.name}, config.memory, createMockPermissionManager()));
        expect(data.items).toMatchObject([
            {documentID: id(12), excerpt: '继续测试。'},
            {documentID: id(10)},
            {documentID: id(11), excerpt: '先验证再汇报。'},
        ]);
        expect(data.items[1].excerpt.length).toBeGreaterThan(2500);
        expect(data.truncated).toBe(true);
        expect(measureApproxText(JSON.stringify(data)).approxTokens).toBeLessThanOrEqual(800);
    } finally { db.close(); }
});

it('shares the boot budget between long handoff and core notes', async () => {
    const project = binding.entries[0];
    const {db, client, addDocument} = orderedMemoryKernel('核心一。'.repeat(1000));
    try {
        addDocument({documentID: id(11), title: '另一条长期偏好', body: '核心二。'.repeat(1000)});
        addDocument({documentID: id(12), title: '项目交接', body: '项目进展。'.repeat(800), sectionID: binding.handoffs, projectID: project.handoff});
        const result = await callMemoryTool(client, {action: 'boot', project: project.name}, config.memory, createMockPermissionManager());
        const data = parseResult(result);
        const lengths = data.items.map(item => item.excerpt.length);
        expect(lengths).toHaveLength(3);
        expect(lengths[0]).toBeGreaterThan(1200);
        expect(lengths[1]).toBeGreaterThan(600);
        expect(Math.abs(lengths[1] - lengths[2])).toBeLessThanOrEqual(1);
        expect(data.truncated).toBe(true);
        expect(measureApproxText(result.content[0].text).approxTokens).toBeLessThanOrEqual(800);
    } finally { db.close(); }
});

it('skips semantic and link expansion when literal recall fills all five slots', async () => {
    const {db, client, addDocument} = orderedMemoryKernel('命中词');
    try {
        for (let n = 11; n <= 14; n++) addDocument({documentID: id(n), title: '记忆', body: '命中词'});
        const run = async (options: Record<string, boolean>) => parseResult(await callMemoryTool(client,
            {action: 'recall', query: '命中词', ...options}, config.memory, createMockPermissionManager()));
        expect(await run({})).toMatchObject({items: Array(5).fill(expect.objectContaining({excerpt: '命中词'})), truncated: false});
        client.requestRead.mockClear();
        const data = await run({semantic: true, linked: true});
        expect(client.requestRead.mock.calls.some(([endpoint, args]) =>
            endpoint.endsWith('semanticSearchBlock') || args?.stmt?.includes('FROM refs'))).toBe(false);
        expect(data).toMatchObject({items: Array(5).fill(expect.objectContaining({excerpt: '命中词'})), truncated: true});
    } finally { db.close(); }
});

it('reports recall excerpts that omit surrounding blocks or start mid-block', async () => {
    for (const body of ['## 其他\n\n这里有命中词。', '前'.repeat(200) + '命中词' + '后'.repeat(50)]) {
        const {db, client} = orderedMemoryKernel(body);
        try {
            const result = await callMemoryTool(client, {action: 'recall', query: '命中词'}, config.memory, createMockPermissionManager());
            const data = parseResult(result);
            expect(data.items[0].excerpt).toContain('命中词');
            expect(data.truncated).toBe(true);
        } finally { db.close(); }
    }
});

it('never reads boot bodies without notebook access or when the live path leaves the binding', async () => {
    const {db, client, documentID, livePaths} = orderedMemoryKernel('不应读取。');
    try {
        const denied = await callMemoryTool(client, {action:'boot'}, config.memory, createMockPermissionManager({canRead: () => false}));
        expect(denied.isError).toBe(true);
        livePaths.set(documentID, '/' + [binding.rootId, binding.projects, documentID].join('/') + '.sy');
        const moved = await callMemoryTool(client, {action:'boot'}, config.memory, createMockPermissionManager());
        expect(parseResult(moved).items).toEqual([]);
        expect(client.requestRead).not.toHaveBeenCalledWith('/api/block/getBlockKramdown', expect.anything(), expect.anything());
    } finally { db.close(); }
});
