import { expect, it, vi } from 'vitest';
import { isReadableMemoryDocument } from '../../../src/core/memory-scope';
import { createMockClient } from '../../helpers/mock-client';

const [notebookId, rootId, sectionId, projectId, doc, other] =
    Array.from({ length: 6 }, (_, i) => `20261220000000-abcdef${i}`);
const scope = { notebookId, rootId, sectionId, projectId };
const path = `/${rootId}/${sectionId}/${projectId}/${doc}.sy`;
const allowed = { canRead: () => true };

it('uses IDs alone, allowing renamed documents and nested roots', async () => {
    const client = createMockClient();
    client.request.mockResolvedValueOnce({ box: notebookId, path: '/' + other + path })
        .mockResolvedValueOnce({ notebook: notebookId, path: path.replace('/' + projectId, '') });
    expect(await isReadableMemoryDocument(client, allowed, scope, doc)).toBe(true);
    expect(await isReadableMemoryDocument(client, allowed, { notebookId, rootId, sectionId }, doc)).toBe(true);
    expect(client.requestRead).toHaveBeenCalledWith('/api/filetree/getPathByID', { id: doc });
    expect(client.requestWrite).not.toHaveBeenCalled();
});

it.each([
    { box: other, path },
    { box: notebookId, path: path.replace(rootId, other) },
    { box: notebookId, path: path.replace(sectionId, other) },
    { box: notebookId, path: path.replace(projectId, other) },
    { box: notebookId, path: path.replace(doc, other) },
    { box: notebookId, path: path.replace(projectId, '../' + projectId) },
    { box: notebookId, path: path.replace('/' + projectId, '') },
])('rejects out-of-scope or malformed locations %o', async location => {
    const client = createMockClient();
    client.request.mockResolvedValue(location);
    expect(await isReadableMemoryDocument(client, allowed, scope, doc)).toBe(false);
});

it('checks before requesting metadata and again after the await', async () => {
    const client = createMockClient();
    const canRead = vi.fn().mockReturnValue(false);
    expect(await isReadableMemoryDocument(client, { canRead }, scope, doc)).toBe(false);
    expect(client.request).not.toHaveBeenCalled();
    canRead.mockReturnValueOnce(true);
    client.request.mockResolvedValue({ box: notebookId, path });
    expect(await isReadableMemoryDocument(client, { canRead }, scope, doc)).toBe(false);
});
