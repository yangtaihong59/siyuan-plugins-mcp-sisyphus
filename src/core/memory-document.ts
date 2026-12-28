import { getBlockKramdown } from '../api/block';
import type { SiYuanClient } from '../api/client';
import { ResponseSizeLimitError } from '../api/errors';
import { stripKramdownBlockAttributes } from '../shared/kramdown-attributes';
import { isReadableMemoryDocument, type MemoryScope } from './memory-scope';
import type { PermissionManager } from './permissions';

const MAX_MEMORY_DOCUMENT_RESPONSE_BYTES = 1024 * 1024;

export function memoryExcerptPrefix(text: string, length: number): string {
    return text.slice(0, length).replace(/[\uD800-\uDBFF]$/, '');
}

export async function readMemoryDocument(client: SiYuanClient, permissions: Pick<PermissionManager, 'canRead'>,
    scope: MemoryScope, documentID: string): Promise<{ body: string; truncated: boolean } | undefined> {
    if (!await isReadableMemoryDocument(client, permissions, scope, documentID)) return;
    let markdown: string;
    let truncated = false;
    try {
        // The document root yields the body in tree order without expanding linked documents.
        ({ kramdown: markdown } = await getBlockKramdown(client, documentID, MAX_MEMORY_DOCUMENT_RESPONSE_BYTES));
    } catch (error) {
        if (!(error instanceof ResponseSizeLimitError)) throw error;
        markdown = '';
        truncated = true;
    }
    if (!await isReadableMemoryDocument(client, permissions, scope, documentID)) return;
    if (typeof markdown !== 'string') throw new Error('Memory document body is unavailable.');

    const body = stripKramdownBlockAttributes(markdown, 'document').replace(/^(?:[ \t]*\n)+/, '');
    return { body, truncated };
}
