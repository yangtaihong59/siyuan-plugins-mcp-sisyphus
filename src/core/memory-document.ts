import { getBlockKramdown } from '../api/block';
import type { SiYuanClient } from '../api/client';
import { ResponseSizeLimitError } from '../api/errors';
import { isReadableMemoryDocument, type MemoryScope } from './memory-scope';
import type { PermissionManager } from './permissions';

const MAX_MEMORY_DOCUMENT_RESPONSE_BYTES = 1024 * 1024;

export function memoryExcerptPrefix(text: string, length: number): string {
    return text.slice(0, length).replace(/[\uD800-\uDBFF]$/, '');
}

function stripBlockAttributes(markdown: string): string {
    let fence: string | undefined;
    return markdown.split(/\r?\n/).filter(line => {
        const marker = /^\s*(?:>\s*)*(`{3,}|~{3,})(.*)$/.exec(line);
        if (marker) {
            if (!fence) fence = marker[1];
            else if (marker[1].startsWith(fence) && !marker[2].trim()) fence = undefined;
            return true;
        }
        // Attribute lists carry kernel metadata. The same syntax in a code block is note text.
        return fence || !/^\s*(?:>\s*)*\{:\s*id="\d{14}-[a-z0-9]{7}"[^\r\n]*\}\s*$/.test(line);
    }).join('\n').trimEnd().replace(/^(?:[ \t]*\n)+/, '');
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

    return { body: stripBlockAttributes(markdown), truncated };
}
