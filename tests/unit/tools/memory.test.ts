import { createRequire } from 'node:module';
import { expect, it } from 'vitest';
import { buildDefaultToolConfig, normalizeToolConfig } from '@/core/config';
import { previewMemory, bindMemory } from '@/core/memory-setup';
import { callMemoryTool } from '@/tools/memory';
import { listAllTools } from '@/mcp/tool-registry';
import { createMockClient } from '../../helpers/mock-client';
import { createMockPermissionManager } from '../../helpers/mock-permissions';
import { parseResult } from '../../helpers/parse-result';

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
    function add(n: number, folder: number[], title: string, count = 1) {
        const path = '/' + [2, ...folder, n].map(id).join('/') + '.sy';
        paths.set(id(n), path);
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
    expect(parseResult(review).items[1].suggestions).toContainEqual({kind:'similar_excerpt',otherID:id(17)});
    paths.set(id(11), paths.get(id(11))!.replace(id(6), id(8)));
    expect(await titles({ action: 'recall', project: 'A', query: 'decision' })).toEqual([]);
    expect(client.requestWrite).not.toHaveBeenCalled();
    db.close();
});
