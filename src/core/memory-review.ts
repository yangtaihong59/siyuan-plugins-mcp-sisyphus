import { moveDocsByID } from "../api/document";
import { reloadFiletree } from "../api/system";
import type { SiYuanClient } from '../api/client';
import { querySQL, flushTransaction } from '../api/search';
import { isRecord } from '../shared/record';
import { escapeSqlString } from '../shared/sql';
import { memoryFolder, checkMemoryMove, type Folder } from './memory-folders';
import { isReadableMemoryDocument, type MemoryBinding } from './memory-scope';
import type { PermissionManager } from './permissions';
import { memoryExcerptPrefix, readMemoryDocument } from './memory-document';

const REVIEW_EXCERPT_LENGTH = 320;

export async function reviewMemory(client: SiYuanClient, permissions: Pick<PermissionManager, 'canRead'>,
    binding: MemoryBinding, options: { queue?: Folder; project?: string; handoff?: boolean; page?: number }) {
    const queue = options.queue ?? 'pending';
    const page = options.page ?? 1;
    if (!permissions.canRead(binding.notebookId)) throw new Error('Memory notebook is not readable.');
    if (queue !== 'active' && (options.project || options.handoff)) throw new Error('Pending and archive queues are shared. Omit project and handoff.');
    const folder = await memoryFolder(client, binding, queue, options.project, options.handoff);
    const prefix = escapeSqlString(folder.path.slice(0, -3) + '/');
    const rows = await querySQL(client, `SELECT d.id, d.content AS title, d.updated, d.hash
        FROM blocks d WHERE d.type='d' AND d.box='${binding.notebookId}'
        AND d.path LIKE '${prefix}${'_'.repeat(22)}.sy' ORDER BY d.updated DESC,d.id LIMIT 11 OFFSET ${(page - 1) * 10}`);
    const items = [];
    const titles = new Map<string,string>();
    const excerpts = new Map<string,string>();
    for (const row of rows.slice(0, 10)) {
        if (!isRecord(row) || typeof row.id !== 'string') continue;
        const document = await readMemoryDocument(client, permissions, folder.scope, row.id);
        if (!document) continue;
        const title = String(row.title ?? '');
        const excerpt = memoryExcerptPrefix(document.body, REVIEW_EXCERPT_LENGTH);
        const truncated = document.truncated || excerpt.length < document.body.length;
        const normalized = excerpt.toLowerCase().replace(/\s+/g, ' ').trim();
        const updated = String(row.updated ?? '');
        const date = Date.UTC(+updated.slice(0,4), +updated.slice(4,6)-1, +updated.slice(6,8));
        const suggestions = [];
        if (normalized && excerpts.has(normalized)) suggestions.push({ kind: 'similar_excerpt', otherID: excerpts.get(normalized) });
        if (titles.has(title)) suggestions.push({ kind: 'same_title', otherID: titles.get(title) });
        if (/^\d{14}$/.test(updated) && Date.now() - date > 180 * 86400000) suggestions.push({ kind: 'check_freshness' });
        titles.set(title, row.id);
        excerpts.set(normalized, row.id);
        items.push({ documentID: row.id, title, excerpt, truncated, updated, revision: String(row.hash ?? ''), suggestions });
    }
    if (!permissions.canRead(binding.notebookId)) throw new Error('Memory access revoked.');
    return { queue, items, page, hasMore: rows.length > 10 };
}

// Explicit local review in settings. AI requests always use the coordinated tool route.
export async function moveReviewedMemory(client: SiYuanClient, binding: MemoryBinding,
    permissions: Pick<PermissionManager, 'canRead' | 'canWrite' | 'canDelete'>, queue: Folder,
    item: { documentID: string; updated: string; revision: string }, project?: string) {
    const { notebookId } = binding;
    const allowed = () => permissions.canRead(notebookId) && permissions.canWrite(notebookId)
        && (queue !== 'active' || permissions.canDelete(notebookId));
    if (!allowed()) throw new Error('write');
    const source = await memoryFolder(client, binding, queue, project);
    const to = await memoryFolder(client, binding, queue === 'active' ? 'archive' : 'active', project);
    const id = item.documentID;
    if (!await isReadableMemoryDocument(client, permissions, source.scope, id)) throw new Error('moved');
    await checkMemoryMove(client, notebookId, id, to.id);
    const [current] = await querySQL(client, `SELECT updated, hash FROM blocks WHERE box='${notebookId}' AND id='${id}' AND type='d' LIMIT 1`);
    if (!isRecord(current) || !item.updated || !item.revision || current.hash !== item.revision || String(current.updated) !== item.updated || !allowed()) throw new Error('stale');
    await moveDocsByID(client, [id], to.id);
    await flushTransaction(client);
    if (!await isReadableMemoryDocument(client, permissions, to.scope, id)) throw new Error('verify');
    await reloadFiletree(client).catch(() => undefined);
}
