import { expect, it } from 'vitest';
import { reviewMemory } from '@/core/memory-review';
import { binding, orderedMemoryKernel } from '../../helpers/memory-kernel';
import { createMockPermissionManager } from '../../helpers/mock-permissions';

it('returns a complete review excerpt with headings and paragraphs in kernel order', async () => {
    const body = '先给出背景。\n\n## 回答偏好\n\n我喜欢先看结论。\n\n请保留这一段。';
    const {db, client, documentID} = orderedMemoryKernel(body, binding.pending);
    try {
        expect((await reviewMemory(client, createMockPermissionManager(), binding, {})).items).toMatchObject([
            {documentID, excerpt: body, truncated: false},
        ]);
    } finally { db.close(); }
});

it('marks review excerpts that exceed the preview budget', async () => {
    const body = '## 回答偏好\n\n' + '我喜欢先看结论。'.repeat(50) + '\n\n请保留这一段。';
    const {db, client} = orderedMemoryKernel(body, binding.pending);
    try {
        const [item] = (await reviewMemory(client, createMockPermissionManager(), binding, {})).items;
        expect(item.excerpt).toBe(body.slice(0, 320));
        expect(item.truncated).toBe(true);
    } finally { db.close(); }
});

it('never reads review bodies without notebook access or when the live path leaves the queue', async () => {
    const {db, client, documentID, livePaths} = orderedMemoryKernel('不应读取。', binding.pending);
    try {
        await expect(reviewMemory(client, createMockPermissionManager({canRead: () => false}), binding, {}))
            .rejects.toThrow('not readable');
        livePaths.set(documentID, '/' + [binding.rootId, binding.core, documentID].join('/') + '.sy');
        expect((await reviewMemory(client, createMockPermissionManager(), binding, {})).items).toEqual([]);
        expect(client.requestRead.mock.calls.some(([endpoint]) => endpoint === '/api/block/getBlockKramdown')).toBe(false);
    } finally { db.close(); }
});
