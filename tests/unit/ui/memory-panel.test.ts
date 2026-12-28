import { expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { addCoreNote } from '@/ui/setting/mcp-config/memory-logic';
import { createMockClient } from '../../helpers/mock-client';

const id = (n: number) => '20261220000000-000000' + n;
const binding = { notebookId: id(1), rootId: id(2), core: id(3), projects: id(4), handoffs: id(5), entries: [] };

it('separates the memory page and its workspace summary from features and user rules', () => {
    const source = readFileSync('src/ui/setting/mcp-config.svelte', 'utf8');
    expect(source.match(/id: MEMORY_GROUP_KEY,/g)).toHaveLength(1);
    expect(source).toMatch(/focusGroup === MEMORY_GROUP_KEY[^}]*}\s*<MemoryPanel/);
    expect(source).toMatch(/focusGroup === MEMORY_GROUP_KEY}\s*<details[^]*?display workspaceOnly/);
    expect(source).toMatch(/focusGroup === FEATURE_GROUP_KEY[^}]*}\s*<FeaturesPanel/);
});

it.each(['readonly', 'moved', 'duplicate', 'ambiguous', 'valid'])('checks manual creation with %s storage', async mode => {
    const folder = '/' + id(2) + '/' + id(3);
    const client = createMockClient({request: async (endpoint: string, args: any) => {
        if (endpoint.endsWith('getPathByID')) return { notebook: mode === 'moved' ? id(9) : id(1),
            path: folder + (args.id === id(3) ? '' : '/' + id(6)) + '.sy' };
        if (endpoint.endsWith('getHPathByID')) return '/AI 记忆/核心';
        if (endpoint.endsWith('getIDsByHPath')) return args.path.endsWith('核心')
            ? mode === 'ambiguous' ? [id(3), id(9)] : [id(3)] : mode === 'duplicate' ? [id(7)] : [];
        if (endpoint.endsWith('createDocWithMd')) return id(6);
        throw new Error(endpoint);
    }});
    const result = addCoreNote(client, binding, () => mode !== 'readonly', '偏好', '先讲结论');
    if (mode === 'valid') {
        await expect(result).resolves.toBe(id(6));
        expect(client.requestWrite).toHaveBeenCalledWith('/api/filetree/createDocWithMd',
            { notebook: id(1), path: '/AI 记忆/核心/偏好', markdown: '先讲结论' });
    } else {
        await expect(result).rejects.toThrow();
        expect(client.requestWrite).not.toHaveBeenCalled();
    }
});

it('keeps memory layout classes separate from SiYuan global styles such as the fixed-height status bar', () => {
    const markup = readFileSync('src/ui/setting/mcp-config/MemoryPanel.svelte', 'utf8');
    for (const [, names] of markup.matchAll(/class="([^"]+)"/g)) {
        for (const name of names.split(/\s+/)) expect(name).toMatch(/^(sisy-memory-|b3-)/);
    }
});
