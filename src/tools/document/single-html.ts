import * as blockApi from '../../api/block';
import { isMissingFileError } from '../../api/errors';
import { readWorkspaceDirectory } from '../../api/file';
import type { SiYuanClient } from '../../api/client';
import { ensurePermissionForDocumentId } from '../internal/context';
import type { ToolActionHandler } from '../internal/define-tool';
import { createJsonResult } from '../internal/shared';
import { DocumentExportSingleHtmlSchema } from './schemas';
import { createAssetReader, MAX_HTML_EXPORT_BYTES } from './single-html-assets';
import { renderSingleHtml } from './single-html-render';

const EXPORT_DIRECTORY = '/temp/export';
const MAX_DOM_RESPONSE_BYTES = 2 * 1024 * 1024;
const utf8 = new TextEncoder();
// Serialize name selection and putFile within this server or CLI process.
const pendingExports = new Map<string, Promise<string>>();

function fileStem(value: string): string {
    // Keep the stem within SiYuan's byte limit even after adding an extension and numeric suffix.
    const cleaned = value.normalize('NFC').replace(/\.html?$/i, '')
        .replace(/[<>:"'/\\|?*~[\]()!`&{}=#%$;\uFFFD]/g, '_')
        .replace(/[\x00-\x1f\x7f-\x9f\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g, '')
        .replace(/\s/g, ' ').trim().replace(/^[. ]+/, '');
    let stem = '';
    for (const char of cleaned) {
        if (utf8.encode(stem + char).byteLength > 160) break;
        stem += char;
    }
    const safe = stem.replace(/[. ]+$/, '') || 'document';
    return /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(safe) ? '_' + safe : safe;
}

async function saveExport(client: SiYuanClient, name: string, html: string): Promise<string> {
    const key = client.getBaseUrl();
    const previous = pendingExports.get(key);
    const pending = (async () => {
        await previous?.catch(() => {});
        let entries: { name: string }[];
        try { entries = await readWorkspaceDirectory(client, EXPORT_DIRECTORY); }
        catch (error) {
            if (!isMissingFileError(error)) throw error;
            entries = [];
        }
        const occupied = new Set(entries.map(entry => entry.name.normalize('NFC').toLowerCase()));
        const stem = fileStem(name);
        let file = stem + '.html';
        for (let n = 2; occupied.has(file.normalize('NFC').toLowerCase()); n++) file = stem + '-' + n + '.html';
        const path = EXPORT_DIRECTORY + '/' + file;
        await client.writeFile(path, html);
        return path;
    })();
    pendingExports.set(key, pending);
    try { return await pending; }
    finally { if (pendingExports.get(key) === pending) pendingExports.delete(key); }
}

export const handleExportSingleHtml: ToolActionHandler = async ({ client, permMgr, rawArgs }) => {
    const parsed = DocumentExportSingleHtmlSchema.parse(rawArgs);
    const { context, denied } = await ensurePermissionForDocumentId(client, permMgr, parsed.id, 'read');
    if (denied) return denied;
    if (context.documentId !== parsed.id) throw new Error('Export requires a document ID');
    const result = await blockApi.getBlockDOM(client, context.documentId, {
        notebook: context.notebook, maxResponseBytes: MAX_DOM_RESPONSE_BYTES,
    });
    if (!result || typeof result.dom !== 'string') throw new Error('SiYuan did not return document DOM');
    const attrs = await blockApi.getBlockAttrs(client, context.documentId);
    const coverStyle = attrs?.['title-img'] ?? '';
    const cover = /url\(\s*(?:"([^"]+)"|'([^']+)'|([^\s)]+))\s*\)/i.exec(coverStyle)?.slice(1).find(Boolean);
    const title = context.name || attrs?.title || 'Document';
    const { html, ...report } = await renderSingleHtml({
        client, readAsset: createAssetReader(client, context), dom: result.dom, title, id: context.documentId, cover,
    });
    const bytes = utf8.encode(html).byteLength;
    if (bytes > MAX_HTML_EXPORT_BYTES) throw new Error('Single HTML exceeds the 7 MiB export limit');
    const path = await saveExport(client, parsed.filename ?? title, html);
    return createJsonResult({ success: true, id: context.documentId, path, bytes, ...report });
};
