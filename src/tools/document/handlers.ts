import { BATCH_HINTS } from '../internal/batch-hints';
import { prepareDocumentConversion } from './conversion';
import { handleDocumentQuery } from './query';
import { handleExportSingleHtml } from './single-html';
import { availableReadSteps, databaseNote, databaseReadSteps, documentReadInfo, kramdownDatabases, type ReadStep } from '../internal/read-guidance';
import type { SiYuanClient } from '../../api/client';
import * as blockApi from '../../api/block';
import * as documentApi from '../../api/document';
import * as notebookApi from '../../api/notebook';
import * as searchApi from '../../api/search';
import * as transactionApi from '../../api/transaction';
import type { DocumentAction } from '../../core/config';
import {
    BATCH_RENAME_CONTEXT,
    overallBatchRenameState,
    type BatchRenameContext,
    type BatchRenameItemReceipt,
} from './batch-rename-plan';
import type { PermissionManager } from '../../core/permissions';
import { DocumentCreateSchema, DocumentEnsureLinkTargetsSchema, DocumentCreateDailyNoteSchema, DocumentDocToHeadingSchema, DocumentDuplicateSchema, DocumentGetChildBlocksSchema, DocumentGetChildDocsSchema, DocumentGetDocSchema, DocumentGetOutlineSchema, DocumentHeadingToDocSchema, DocumentListTreeSchema, DocumentMoveSchema, DocumentReorderSchema, DocumentLookupSchema, DocumentRemoveSchema, DocumentRenameSchema, DocumentSearchDocsSchema, DocumentSetAttrSchema } from './schemas';
import {
    findScopedLinkTarget,
    linkTargetError,
    readLinkTargetDocumentIdentity,
    readLinkTargetScope,
    scopedLinkTargetTitleExists,
    type LinkTargetDocumentIdentity,
    type LinkTargetScope,
} from './link-targets';
import {
    ensurePermissionForDocumentId,
    ensurePermissionForNotebook,
    extractDocumentId,
    listChildDocumentsByPath,
    normalizePath,
    resolveMoveTargetNotebook,
    resolveNotebookForPath,
} from '../internal/context';
import { escapeSqlString } from '../../shared/sql';
import type { ToolActionHandler } from '../internal/define-tool';
import { getNotebookNameArgumentHint, resolveNotebookName } from '../internal/helpers/notebook-names';
import { filterBacklinkResultByPermission, filterItemsByPermissionAndPath } from '../internal/permission-filter';
import { createJsonResult, createPermissionDeniedResult, createSetIconReminder, type ToolResult } from '../internal/shared';
import { applyUiRefresh, type UiRefreshOperation } from '../internal/ui-refresh';
import { sleep } from '../../shared/async';
import { stripRedundantTitleHeading } from '../internal/kramdown-safe';
import { readDocumentBlockWindow } from '../internal/document-kramdown';
import { createReferenceSemanticsHints } from '../internal/kramdown-safe';
import { normalizeMarkdownInputRefs } from '../internal/markdown-input';
import { applyDocumentReorder, readDocumentReorderState } from '../internal/helpers/document-reorder';
import { isAmbiguousWriteFailure, SiYuanRequestError } from '../../api/errors';

type DocumentActionHandler = ToolActionHandler;

const GET_HPATH_INDEXING_RETRY_DELAYS_MS = [120, 240];

const DEFAULT_DOCUMENT_RESOLVE_INCLUDE = ['path', 'hpath'] as const;

function looksLikeStoragePath(path: string): boolean {
    return path === '/' || /\.sy(?:\/|$)/.test(path);
}

async function setDocumentAttrsViaTransaction(
    client: SiYuanClient,
    id: string,
    attrs: Record<string, string>,
): Promise<void> {
    await transactionApi.performTransactions(client, [{
        doOperations: [{
            action: 'setAttrs',
            id,
            data: JSON.stringify(attrs),
        }],
        undoOperations: [],
    }]);
}

function isIndexingError(error: unknown): boolean {
    return error instanceof SiYuanRequestError
        && error.kind === 'api'
        && error.apiCode === -1
        && /indexing/i.test(error.message);
}

async function getHPathByIdWithRetry(client: SiYuanClient, id: string): Promise<string> {
    let lastError: unknown;
    for (let attempt = 0; attempt <= GET_HPATH_INDEXING_RETRY_DELAYS_MS.length; attempt += 1) {
        try {
            return await documentApi.getHPathByID(client, id);
        } catch (error) {
            if (!isIndexingError(error) || attempt === GET_HPATH_INDEXING_RETRY_DELAYS_MS.length) {
                lastError = error;
                break;
            }
            lastError = error;
            await sleep(GET_HPATH_INDEXING_RETRY_DELAYS_MS[attempt]);
        }
    }

    const message = lastError instanceof Error ? lastError.message : String(lastError);
    throw new Error(`Failed to resolve hierarchical path for document "${id}" because SiYuan indexing is still catching up. Retry shortly after create. Last error: ${message}`);
}

function createLookupPathResult(fields: {
    notebook?: string;
    notebookName?: string;
    path?: { notebook: string; path: string } | string;
    hPath?: string;
    id?: string;
    ids?: string[];
}) {
    const storageNotebook = typeof fields.path === 'object' ? fields.path.notebook : fields.notebook;
    const storagePath = typeof fields.path === 'object' ? fields.path.path : fields.path;

    return {
        humanPath: {
            notebookName: fields.notebookName ?? fields.notebook,
            hPath: fields.hPath,
        },
        idPath: {
            id: fields.id,
            ids: fields.ids,
            notebook: storageNotebook,
            path: storagePath,
        },
    };
}

export function normalizeDocumentCoverSource(source: string): { source: string; titleImg: string } {
    const normalizedSource = source.trim();
    if (!normalizedSource) {
        throw new Error('Cover source must not be empty.');
    }

    const isRemoteUrl = /^https?:\/\//i.test(normalizedSource);
    const isAssetPath = normalizedSource.startsWith('/assets/');
    if (!isRemoteUrl && !isAssetPath) {
        throw new Error('Cover source must be an http(s) URL or a SiYuan asset path starting with /assets/.');
    }

    const escapedSource = normalizedSource
        .replace(/\\/g, '\\\\')
        .replace(/"/g, '\\"');

    return {
        source: normalizedSource,
        titleImg: `background-image:url("${escapedSource}");`,
    };
}

function normalizeChildDocPath(parentPath: string, title: string): string {
    const normalizedParent = parentPath === '/' ? '' : parentPath.replace(/\/+$/, '');
    return `${normalizedParent}/${title.replace(/^\/+/, '')}`;
}

function deriveTitleFromCreatePath(path: string): string | undefined {
    return path.split('/').filter(Boolean).at(-1);
}

function isStorageDocumentPath(path: string): boolean {
    return /(?:^|\/)\d{14}-[a-z0-9]{7}\.sy$/i.test(path);
}

async function getDocumentIdsByHPathWithSqlFallback(
    client: SiYuanClient,
    notebook: string,
    hpath: string,
): Promise<string[]> {
    const ids = await documentApi.getIDsByHPath(client, hpath, notebook);
    if (ids.length > 0) return ids;

    const rows = await searchApi.querySQL(
        client,
        [
            'SELECT id FROM blocks',
            `WHERE box = '${escapeSqlString(notebook)}'`,
            `AND hpath = '${escapeSqlString(hpath)}'`,
            "AND type = 'd'",
            'ORDER BY updated DESC',
        ].join(' '),
    );
    return rows
        .map((row) => row && typeof row === 'object' ? (row as Record<string, unknown>).id : undefined)
        .filter((id): id is string => typeof id === 'string' && id.length > 0);
}

async function resolveCreateParentPath(client: SiYuanClient, notebook: string, parentPath: string): Promise<string> {
    const normalizedParentPath = parentPath === '/' ? '/' : parentPath.replace(/\/+$/, '');
    if (!isStorageDocumentPath(normalizedParentPath)) {
        return normalizedParentPath;
    }

    return documentApi.getHPathByPath(client, notebook, normalizedParentPath);
}

function truncateTreeByDepth(nodes: unknown, maxDepth: number, currentDepth = 0): unknown {
    if (!Array.isArray(nodes)) return nodes;
    return nodes.map((node) => {
        if (!node || typeof node !== 'object') return node;
        const typedNode = node as Record<string, unknown>;
        if (currentDepth >= maxDepth && Array.isArray(typedNode.children) && typedNode.children.length > 0) {
            const { children, ...rest } = typedNode;
            return { ...rest, childCount: (children as unknown[]).length, childrenTruncated: true };
        }
        if (Array.isArray(typedNode.children)) {
            return { ...typedNode, children: truncateTreeByDepth(typedNode.children, maxDepth, currentDepth + 1) };
        }
        return typedNode;
    });
}

async function enrichTreeNodesWithDocInfo(
    client: SiYuanClient,
    value: unknown,
    cache = new Map<string, Promise<Awaited<ReturnType<typeof blockApi.getDocInfo>>>>(),
): Promise<unknown> {
    if (!Array.isArray(value)) return value;

    return Promise.all(value.map(async (node) => {
        if (!node || typeof node !== 'object') return node;
        const typedNode = node as Record<string, unknown>;
        const enrichedNode: Record<string, unknown> = { ...typedNode };
        const id = typeof typedNode.id === 'string' ? typedNode.id : undefined;

        if (id && (typedNode.name === undefined || typedNode.icon === undefined)) {
            try {
                let pending = cache.get(id);
                if (!pending) {
                    pending = blockApi.getDocInfo(client, id);
                    cache.set(id, pending);
                }
                const info = await pending;
                if (enrichedNode.name === undefined && info.name) {
                    enrichedNode.name = info.name.replace(/\.sy$/, '');
                }
                if (enrichedNode.icon === undefined && info.icon) {
                    enrichedNode.icon = info.icon;
                }
            } catch {
                // Ignore enrichment failures and keep the original node.
            }
        }

        if (Array.isArray(typedNode.children)) {
            enrichedNode.children = await enrichTreeNodesWithDocInfo(client, typedNode.children, cache);
        }

        return enrichedNode;
    }));
}

async function listDocumentTreeByPath(
    client: SiYuanClient,
    notebook: string,
    parentPath: string,
    maxDepth: number,
    currentDepth = 0,
    ancestors = new Set<string>(),
): Promise<Record<string, unknown>[]> {
    const response = await documentApi.listDocsByPath(client, notebook, parentPath, {
        maxListCount: 0,
        showHidden: false,
        ignoreMaxListHint: true,
    });
    const nodes = await Promise.all(response.files.map(async (file) => {
        const id = typeof file.id === 'string' && file.id.length > 0
            ? file.id
            : extractDocumentId(file.path);
        if (!id || ancestors.has(id)) return null;
        const nextAncestors = new Set(ancestors);
        nextAncestors.add(id);

        const node: Record<string, unknown> = { ...file, id };
        const knownChildCount = file.subFileCount ?? file.count;
        if (currentDepth < maxDepth && knownChildCount !== 0) {
            const children = await listDocumentTreeByPath(
                client,
                notebook,
                file.path,
                maxDepth,
                currentDepth + 1,
                nextAncestors,
            );
            node.children = children;
        } else if (currentDepth >= maxDepth && typeof knownChildCount === 'number' && knownChildCount > 0) {
            node.childCount = knownChildCount;
            node.childrenTruncated = true;
        }
        return node;
    }));
    return nodes.filter((node): node is Record<string, unknown> => node !== null);
}

function filterSearchDocsResultByPermission(result: unknown, permMgr: PermissionManager): unknown {
    if (Array.isArray(result)) {
        return filterBacklinkResultByPermission({ backmentions: result }, permMgr).backmentions;
    }

    if (!result || typeof result !== 'object') return result;
    const typedResult = result as Record<string, unknown>;

    if (Array.isArray(typedResult.files)) {
        return {
            ...typedResult,
            files: filterBacklinkResultByPermission({ backmentions: typedResult.files }, permMgr).backmentions,
        };
    }

    if (Array.isArray(typedResult.docs)) {
        return {
            ...typedResult,
            docs: filterBacklinkResultByPermission({ backmentions: typedResult.docs }, permMgr).backmentions,
        };
    }

    return result;
}

async function filterSearchDocsResult(
    client: SiYuanClient,
    result: unknown,
    permMgr: PermissionManager,
    scopePath?: string,
): Promise<{
    data: unknown;
    permissionFilteredOutCount: number;
    pathFilteredOutCount: number;
}> {
    if (Array.isArray(result)) {
        const filtered = await filterItemsByPermissionAndPath(client, result, permMgr, scopePath);
        return {
            data: filtered.items,
            permissionFilteredOutCount: filtered.permissionFilteredOutCount,
            pathFilteredOutCount: filtered.pathFilteredOutCount,
        };
    }

    if (!result || typeof result !== 'object') {
        return {
            data: result,
            permissionFilteredOutCount: 0,
            pathFilteredOutCount: 0,
        };
    }

    const typedResult = result as Record<string, unknown>;

    if (Array.isArray(typedResult.files)) {
        const filtered = await filterItemsByPermissionAndPath(client, typedResult.files, permMgr, scopePath);
        return {
            data: {
                ...typedResult,
                files: filtered.items,
            },
            permissionFilteredOutCount: filtered.permissionFilteredOutCount,
            pathFilteredOutCount: filtered.pathFilteredOutCount,
        };
    }

    if (Array.isArray(typedResult.docs)) {
        const filtered = await filterItemsByPermissionAndPath(client, typedResult.docs, permMgr, scopePath);
        return {
            data: {
                ...typedResult,
                docs: filtered.items,
            },
            permissionFilteredOutCount: filtered.permissionFilteredOutCount,
            pathFilteredOutCount: filtered.pathFilteredOutCount,
        };
    }

    return {
        data: filterSearchDocsResultByPermission(result, permMgr),
        permissionFilteredOutCount: 0,
        pathFilteredOutCount: 0,
    };
}

const handleCreate: DocumentActionHandler = async ({ client, permMgr, rawArgs }) => {
    const parsed = DocumentCreateSchema.parse(rawArgs);
    await permMgr.reload();
    if (parsed.docs && permMgr.canWrite(parsed.notebook)) return handleBatchCreate(client, parsed.notebook, parsed.docs);
    if (!permMgr.canWrite(parsed.notebook)) {
        // A notebook name must not be mistaken for an ID with default r
        // permission, which misleadingly sends callers to change permissions.
        const hint = await getNotebookNameArgumentHint(client, permMgr, parsed.notebook);
        if (hint) {
            return {
                ...createJsonResult({ error: {
                    type: 'validation_error',
                    code: 'invalid_arguments',
                    message: 'document.create notebook requires a notebook ID, not its name. No document was created.',
                    hint,
                } }),
                isError: true,
            };
        }
        return createPermissionDeniedResult(parsed.notebook, permMgr.get(parsed.notebook), 'write');
    }
    const parentPath = parsed.parentPath
        ? await resolveCreateParentPath(client, parsed.notebook, parsed.parentPath)
        : undefined;
    const path = parsed.path ?? normalizeChildDocPath(parentPath!, parsed.title!);
    const markdown = await normalizeMarkdownInputRefs(
        client,
        stripRedundantTitleHeading(parsed.markdown ?? '', parsed.title ?? deriveTitleFromCreatePath(path)),
        'document.create',
    );
    const docId = await documentApi.createDoc(client, parsed.notebook, path, markdown);
    if (parsed.icon) {
        await setDocumentAttrsViaTransaction(client, docId, { icon: parsed.icon });
    }
    return applyUiRefresh(client, createJsonResult({
        success: true,
        notebook: parsed.notebook,
        path,
        ...createReferenceSemanticsHints(markdown),
        ...(parsed.parentPath ? { parentPath: parsed.parentPath } : {}),
        ...(parentPath && parentPath !== parsed.parentPath ? { resolvedParentPath: parentPath } : {}),
        ...(parsed.title ? { title: parsed.title } : {}),
        id: docId,
        iconHint: createSetIconReminder('document', Boolean(parsed.icon)),
    }), parsed.icon
        ? [{ type: 'reloadIcon' }]
        : [
            { type: 'reloadProtyle', id: docId },
            { type: 'reloadFiletree' },
        ]);
};

type BatchCreateItemState = 'created' | 'not_applied' | 'unknown';

interface BatchCreateItemReceipt {
    index: number;
    path: string;
    state: BatchCreateItemState;
    id?: string;
    error?: string;
}

/**
 * Batch create: documents are created one by one in the given order (so a
 * parent listed earlier exists before its child). The first failure stops the
 * batch. When nothing was created the error propagates unchanged and the
 * coordinator classifies it (not_applied / unknown). After at least one
 * creation the receipt lists every item: created (with id), the failed item
 * (not_applied when SiYuan explicitly rejected it, unknown when the outcome
 * cannot be known) and the remaining items as not_applied (never sent).
 */
async function handleBatchCreate(
    client: SiYuanClient,
    notebook: string,
    docs: Array<{ path: string; markdown?: string }>,
): Promise<ToolResult> {
    const receipts: BatchCreateItemReceipt[] = docs.map((item, index) => ({ index, path: item.path.trim(), state: 'not_applied' }));
    // Check every body before the first write, so a bad item fails the whole batch with nothing created.
    const bodies: string[] = [];
    for (const [index, item] of docs.entries()) {
        bodies.push(await normalizeMarkdownInputRefs(
            client,
            stripRedundantTitleHeading(item.markdown ?? '', deriveTitleFromCreatePath(receipts[index].path)),
            `document.create docs[${index}]`,
        ));
    }
    let failedAt: number | undefined;
    for (const [index, receipt] of receipts.entries()) {
        try {
            receipt.id = await documentApi.createDoc(client, notebook, receipt.path, bodies[index]);
            receipt.state = 'created';
        } catch (error) {
            if (index === 0) throw error;
            receipt.state = isAmbiguousWriteFailure(error) ? 'unknown' : 'not_applied';
            receipt.error = error instanceof Error ? error.message : String(error);
            failedAt = index;
            break;
        }
    }
    const created = receipts.filter((item) => item.state === 'created');
    const refresh: UiRefreshOperation[] = [{ type: 'reloadFiletree' }];
    if (failedAt === undefined) {
        return applyUiRefresh(client, createJsonResult({
            success: true,
            notebook,
            count: created.length,
            created: created.map(({ index, path, id }) => ({ index, path, id })),
        }), refresh);
    }
    const failed = receipts[failedAt];
    const skipped = receipts.slice(failedAt + 1);
    const overallState = failed.state === 'unknown' ? 'unknown' : 'partial';
    const line = (item: BatchCreateItemReceipt) => `  [${item.index}] ${item.path}${item.id ? ` → ${item.id}` : ''}`;
    const details = [
        `created (${created.length}):`, ...created.map(line),
        `failed (${failed.state}): [${failed.index}] ${failed.path}: ${failed.error}`,
        ...(skipped.length > 0 ? [`not_applied, never sent (${skipped.length}):`, ...skipped.map(line)] : []),
    ].join('\n');
    // Refresh for the documents that were created, then report the batch as failed.
    const refreshed = await applyUiRefresh(client, createJsonResult({
            success: false,
            overallState,
            notebook,
            created: created.map(({ index, path, id }) => ({ index, path, id })),
            failed: { index: failed.index, path: failed.path, state: failed.state, error: failed.error },
            notApplied: skipped.map(({ index, path }) => ({ index, path })),
            counts: { requested: receipts.length, created: created.length, failed: 1, notApplied: skipped.length },
            error: {
                type: 'batch_partial',
                message: `Batch create stopped at docs[${failed.index}] (${failed.path}): ${created.length} of ${receipts.length} document(s) were created, docs[${failed.index}] is ${failed.state}${skipped.length > 0 ? ` and ${skipped.length} later item(s) were not sent` : ''}. Do not resend the whole batch: ${failed.state === 'unknown' ? `first check whether ${failed.path} exists, then ` : ''}send only the items that were not created.`,
                details,
            },
        }), refresh);
    return { ...refreshed, isError: true };
}

/** Same shape as fs not_found: a caller-correctable error, not an empty success. */
function lookupNotFound(hPath: string, notebook: string): Error {
    return Object.assign(new Error(`No document found at hpath "${hPath}" in notebook ${notebook}. Check the path with document(action="list_tree") or fs(action="ls").`), { code: 'not_found' });
}

const handleLookup: DocumentActionHandler = async ({ client, permMgr, rawArgs }) => {
    const parsed = DocumentLookupSchema.parse(rawArgs);
    const hpathInput = parsed.hpath ?? parsed.hPath;
    const include = new Set(parsed.include ?? DEFAULT_DOCUMENT_RESOLVE_INCLUDE);
    const result: Record<string, unknown> = {
        source: parsed.id
            ? { type: 'id', id: parsed.id }
            : parsed.path
                ? { type: 'path', notebook: parsed.notebook, path: parsed.path }
                : { type: 'hpath', notebook: parsed.notebook, hPath: hpathInput },
    };

    if (parsed.id) {
        const { denied, context } = await ensurePermissionForDocumentId(client, permMgr, parsed.id, 'read');
        if (denied) return denied;
        // The SQL index lags a document move by a few seconds; the file tree
        // does not. Report (and authorize) the live location.
        const live = await documentApi.getPathByID(client, context.documentId).catch(() => undefined);
        const notebook = live?.notebook || context.notebook;
        if (notebook !== context.notebook) {
            const deniedLive = await ensurePermissionForNotebook(permMgr, notebook, 'read');
            if (deniedLive) return deniedLive;
        }
        result.id = parsed.id;
        result.notebook = notebook;
        result.path = live?.path ? normalizePath(live.path) : context.path;
        if (include.has('path')) {
            result.path = live ?? await documentApi.getPathByID(client, parsed.id);
        }
        result.hPath = await getHPathByIdWithRetry(client, parsed.id);
        if (include.has('docInfo')) {
            result.docInfo = await blockApi.getDocInfo(client, parsed.id);
        }
        const notebookName = await resolveNotebookName(client, notebook);
        if (notebookName) result.notebookName = notebookName;
        return createJsonResult(createLookupPathResult(result));
    }

    const denied = await ensurePermissionForNotebook(permMgr, parsed.notebook!, 'read');
    if (denied) return denied;
    const notebookName = await resolveNotebookName(client, parsed.notebook);

    if (parsed.path) {
        result.notebook = parsed.notebook;
        if (notebookName) result.notebookName = notebookName;
        result.path = parsed.path;

        if (!looksLikeStoragePath(parsed.path)) {
            const ids = await getDocumentIdsByHPathWithSqlFallback(client, parsed.notebook!, parsed.path);
            const primaryId = ids[0];
            if (!primaryId) throw lookupNotFound(parsed.path, notebookName ?? parsed.notebook!);
            result.source = { type: 'hpath', notebook: parsed.notebook, hPath: parsed.path, providedAs: 'path' };
            result.hPath = parsed.path;
            result.interpretedPathAs = 'hpath';
            result.hint = 'document.lookup path expects a storage path such as /20240318112233-abc123.sy. Human-readable paths should be passed as hpath; this call was interpreted as hpath for compatibility.';
            if (include.has('ids') || include.has('id')) {
                result.ids = ids;
                if (include.has('id')) result.id = primaryId;
            }
            if (primaryId) {
                result.path = await documentApi.getPathByID(client, primaryId);
            }
            if (primaryId && include.has('docInfo')) {
                result.docInfo = await blockApi.getDocInfo(client, primaryId);
            }
            return createJsonResult(createLookupPathResult(result));
        }

        const resolvedHPath = await documentApi.getHPathByPath(client, parsed.notebook!, parsed.path);
        result.hPath = resolvedHPath;
        if (include.has('id') || include.has('ids')) {
            const ids = await getDocumentIdsByHPathWithSqlFallback(client, parsed.notebook!, resolvedHPath ?? parsed.path);
            result.ids = ids;
            if (include.has('id')) result.id = ids[0];
        }
        if (include.has('docInfo') && typeof result.id === 'string') {
            result.docInfo = await blockApi.getDocInfo(client, result.id);
        }
        return createJsonResult(createLookupPathResult(result));
    }

    const ids = await getDocumentIdsByHPathWithSqlFallback(client, parsed.notebook!, hpathInput!);
    if (ids.length === 0) throw lookupNotFound(hpathInput!, notebookName ?? parsed.notebook!);
    result.notebook = parsed.notebook;
    if (notebookName) result.notebookName = notebookName;
    result.hPath = hpathInput;
    if (include.has('ids') || include.has('id')) {
        result.ids = ids;
        if (include.has('id')) result.id = ids[0];
    }
    const primaryId = ids[0];
    if (primaryId) {
        const { denied: idDenied } = await ensurePermissionForDocumentId(client, permMgr, primaryId, 'read');
        if (idDenied) return idDenied;
        result.path = await documentApi.getPathByID(client, primaryId);
    }
    if (primaryId && include.has('docInfo')) {
        const { denied: idDenied } = await ensurePermissionForDocumentId(client, permMgr, primaryId, 'read');
        if (idDenied) return idDenied;
        result.docInfo = await blockApi.getDocInfo(client, primaryId);
    }
    return createJsonResult(createLookupPathResult(result));
};

interface LinkTargetResult {
    key: string;
    disposition: 'created' | 'resolved' | 'reused';
    id: string;
    notebook: string;
    path: string;
    hPath: string;
    title?: string;
}

interface UnresolvedLinkTarget {
    key: string;
    id?: string;
    title?: string;
    reason: string;
}

function toLinkTargetResult(
    key: string,
    disposition: LinkTargetResult['disposition'],
    identity: LinkTargetDocumentIdentity,
): LinkTargetResult {
    return {
        key,
        disposition,
        id: identity.id,
        notebook: identity.notebook,
        path: identity.path,
        hPath: identity.hPath,
        ...(identity.name ? { title: identity.name } : {}),
    };
}

function serializeLinkTargetScope(scope: LinkTargetScope): Record<string, unknown> {
    return {
        notebook: scope.parent.notebook,
        parentId: scope.parent.id,
        parentPath: scope.parent.path,
        parentHPath: scope.parent.hPath,
    };
}

async function readCreatedLinkTarget(
    client: SiYuanClient,
    notebook: string,
    parentId: string,
    createdId: string,
): Promise<LinkTargetDocumentIdentity> {
    let lastError: unknown;
    // Creation can return before the file-tree index exposes HPath. This is
    // a bounded readback wait only: after the first create call we never send
    // that write again, because a response loss must not make a duplicate.
    for (const delay of [0, 80, 160, 320, 640]) {
        if (delay > 0) await sleep(delay);
        try {
            const identity = await readLinkTargetDocumentIdentity(client, createdId, notebook);
            const currentScope = await readLinkTargetScope(client, { notebook, parentId });
            if (!findScopedLinkTarget(currentScope, createdId)) {
                throw linkTargetError(
                    'created_target_outside_scope',
                    `Created target ${createdId} did not read back as a direct child of explicit parent ${parentId}.`,
                );
            }
            return identity;
        } catch (error) {
            lastError = error;
        }
    }
    throw linkTargetError(
        'created_target_readback_failed',
        `Created link target ${createdId} could not be confirmed by exact ID/path/HPath and parent-child readback. Do not retry creation automatically: ${lastError instanceof Error ? lastError.message : String(lastError)}`,
    );
}

/**
 * Provision a link map without title discovery. `resolve` and `reuse` both
 * require IDs from a previous exact readback; their separate dispositions let
 * import callers preserve whether they merely verified a map or intentionally
 * reused it. `create` accepts names only for new direct children and fails
 * closed when the current scope already has that name.
 */
const handleEnsureLinkTargets: DocumentActionHandler = async ({ client, permMgr, rawArgs }) => {
    const parsed = DocumentEnsureLinkTargetsSchema.parse(rawArgs);
    // dryRun performs the same bounded reads but deliberately never reaches
    // createDoc, so requiring write permission here would falsely make a
    // no-mutation inspection unavailable to read-only import callers.
    const required = parsed.mode === 'create' && parsed.dryRun !== true ? 'write' : 'read';
    const denied = await ensurePermissionForNotebook(permMgr, parsed.notebook, required);
    if (denied) return denied;

    const scope = await readLinkTargetScope(client, {
        notebook: parsed.notebook,
        parentId: parsed.parentId,
    });
    const created: LinkTargetResult[] = [];
    const resolved: LinkTargetResult[] = [];
    const reused: LinkTargetResult[] = [];
    const unresolved: UnresolvedLinkTarget[] = [];
    const wouldCreate: Array<{ key: string; title: string }> = [];

    if (parsed.mode !== 'create') {
        const disposition = parsed.mode === 'resolve' ? 'resolved' : 'reused';
        for (const target of parsed.targets) {
            const scoped = findScopedLinkTarget(scope, target.id!);
            if (!scoped) {
                unresolved.push({
                    key: target.key,
                    id: target.id,
                    reason: 'target_not_direct_child_of_explicit_parent',
                });
                continue;
            }
            const identity = await readLinkTargetDocumentIdentity(client, scoped.id, parsed.notebook);
            const result = toLinkTargetResult(target.key, disposition, identity);
            if (parsed.mode === 'resolve') resolved.push(result);
            else reused.push(result);
        }
    } else {
        for (const target of parsed.targets) {
            const title = target.title!;
            if (scopedLinkTargetTitleExists(scope, title)) {
                unresolved.push({
                    key: target.key,
                    title,
                    reason: 'same_title_child_requires_explicit_id',
                });
                continue;
            }
            if (parsed.dryRun === true) {
                wouldCreate.push({ key: target.key, title });
                continue;
            }
            const createdId = await documentApi.createDoc(
                client,
                parsed.notebook,
                `${scope.parent.hPath.replace(/\/+$/, '')}/${title}`,
                parsed.markdown ?? '',
            );
            const identity = await readCreatedLinkTarget(client, parsed.notebook, parsed.parentId, createdId);
            created.push(toLinkTargetResult(target.key, 'created', identity));
        }
    }

    const linkMap = Object.fromEntries(
        [...created, ...resolved, ...reused].map((target) => [target.key, {
            id: target.id,
            notebook: target.notebook,
            path: target.path,
            hPath: target.hPath,
        }]),
    );
    return applyUiRefresh(client, createJsonResult({
        success: unresolved.length === 0,
        changed: created.length > 0,
        mode: parsed.mode,
        dryRun: parsed.dryRun === true,
        scope: serializeLinkTargetScope(scope),
        created,
        resolved,
        reused,
        unresolved,
        ...(wouldCreate.length > 0 ? { wouldCreate } : {}),
        linkMap,
        createdCount: created.length,
        resolvedCount: resolved.length,
        reusedCount: reused.length,
        unresolvedCount: unresolved.length,
    }), created.length > 0 ? [{ type: 'reloadFiletree' }] : []);
};

const handleBatchRename = async (
    client: SiYuanClient,
    permMgr: PermissionManager,
    rawArgs: Record<string, unknown>,
): Promise<ToolResult> => {
    const context = (rawArgs as Record<string | symbol, unknown>)[BATCH_RENAME_CONTEXT] as BatchRenameContext | undefined;
    if (!context) {
        throw new Error('Batch document.rename requires a coordinator-issued plan; run validateOnly preflight first.');
    }
    const plan = context.plan;
    const receipts: BatchRenameItemReceipt[] = plan.items.map((item) => ({
        index: item.index,
        id: item.id,
        title: item.title,
        state: 'not_started',
        previousHPath: item.currentHPath,
        targetHPath: item.targetHPath,
    }));
    const reloadRefresh: Array<{ type: 'reloadProtyle'; id: string }> = [];
    let stopped = false;

    for (let position = 0; position < plan.items.length; position += 1) {
        const item = plan.items[position];
        const receipt = receipts[position];
        if (stopped) continue;

        if (!permMgr.canWrite(item.notebook)) {
            receipt.state = 'failed_before_execute';
            receipt.reason = 'permission_revoked';
            stopped = true;
            continue;
        }

        let currentPath: { notebook?: string; box?: string; path?: string } | undefined;
        let currentHPath: string | undefined;
        try {
            currentPath = await documentApi.getPathByID(client, item.id);
            currentHPath = await documentApi.getHPathByID(client, item.id);
        } catch (error) {
            receipt.state = 'failed_before_execute';
            receipt.reason = `target_unreadable: ${error instanceof Error ? error.message : String(error)}`;
            stopped = true;
            continue;
        }
        const notebook = currentPath?.notebook || currentPath?.box || '';
        if (notebook !== item.notebook || currentPath?.path !== item.currentPath) {
            receipt.state = 'failed_before_execute';
            receipt.reason = 'target_changed_after_preflight';
            stopped = true;
            continue;
        }
        if (currentHPath === item.targetHPath) {
            receipt.state = 'no_change';
            reloadRefresh.push({ type: 'reloadProtyle', id: item.id });
            continue;
        }
        if (currentHPath !== item.currentHPath) {
            receipt.state = 'failed_before_execute';
            receipt.reason = 'target_path_changed_after_preflight';
            stopped = true;
            continue;
        }

        // Persist the exact item about to be dispatched before the kernel
        // call. A crash after this point leaves that item unknown, never
        // silently retried, while completed items keep their receipts.
        await context.checkpoint({ overallState: 'unknown', items: receipts.map((entry) => ({ ...entry })), inProgressIndex: item.index });
        try {
            await documentApi.renameDocByID(client, item.id, item.title);
        } catch (error) {
            receipt.state = 'unknown';
            receipt.reason = `kernel_error: ${error instanceof Error ? error.message : String(error)}`;
            stopped = true;
            continue;
        }
        try {
            const readback = await documentApi.getHPathByID(client, item.id);
            if (readback !== item.targetHPath) {
                receipt.state = 'unknown';
                receipt.reason = `readback_mismatch: expected ${item.targetHPath}, observed ${readback || '<empty>'}`;
                stopped = true;
                continue;
            }
        } catch (error) {
            receipt.state = 'unknown';
            receipt.reason = `readback_failed: ${error instanceof Error ? error.message : String(error)}`;
            stopped = true;
            continue;
        }
        receipt.state = 'committed';
        reloadRefresh.push({ type: 'reloadProtyle', id: item.id });
    }

    const overallState = overallBatchRenameState(receipts);
    await context.checkpoint({ overallState, items: receipts.map((entry) => ({ ...entry })) });
    const count = (state: BatchRenameItemReceipt['state']) => receipts.filter((item) => item.state === state).length;
    const payload = {
        success: overallState === 'committed',
        changed: count('committed') > 0,
        overallState,
        partial: overallState === 'partial' || overallState === 'unknown',
        items: receipts,
        counts: {
            requested: receipts.length,
            committed: count('committed'),
            noChange: count('no_change'),
            failedBeforeExecute: count('failed_before_execute'),
            unknown: count('unknown'),
            notStarted: count('not_started'),
        },
        ...(overallState === 'unknown' ? {
            next: 'Inspect the unknown item before any retry. Only proven not_started items may be submitted as a new preflight.',
        } : {}),
    };
    const result = createJsonResult(payload);
    // An unknown item must stay an unknown tool outcome. Returning a plain
    // success-shaped receipt would let the coordinator record this batch as
    // committed even though one rename may have been applied.
    return applyUiRefresh(
        client,
        overallState === 'unknown' ? { ...result, isError: true } : result,
        [...reloadRefresh, { type: 'reloadFiletree' }],
    );
};

const handleRename: DocumentActionHandler = async ({ client, permMgr, rawArgs }) => {
    const parsed = DocumentRenameSchema.parse(rawArgs);
    if (parsed.items) {
        return handleBatchRename(client, permMgr, rawArgs);
    }
    if (parsed.id) {
        const { denied, context } = await ensurePermissionForDocumentId(client, permMgr, parsed.id, 'write');
        if (denied) return denied;
        await documentApi.renameDocByID(client, parsed.id, parsed.title);
        return applyUiRefresh(client, createJsonResult({ success: true, id: parsed.id, title: parsed.title, batchHint: BATCH_HINTS.documentRename }), [
            { type: 'reloadProtyle', id: context.documentId },
            { type: 'reloadFiletree' },
        ]);
    }
    if (parsed.notebook) {
        const denied = await ensurePermissionForNotebook(permMgr, parsed.notebook, 'write');
        if (denied) return denied;
    }
    await documentApi.renameDoc(client, parsed.notebook!, parsed.path!, parsed.title);
    return applyUiRefresh(client, createJsonResult({
        success: true,
        notebook: parsed.notebook,
        path: parsed.path,
        title: parsed.title,
        batchHint: BATCH_HINTS.documentRename,
    }), [{ type: 'reloadFiletree' }]);
};

const handleRemove: DocumentActionHandler = async ({ client, permMgr, rawArgs }) => {
    const parsed = DocumentRemoveSchema.parse(rawArgs);
    if (parsed.ids) {
        const reloadIds: string[] = [];
        for (const id of parsed.ids) {
            const { denied, context } = await ensurePermissionForDocumentId(client, permMgr, id, 'delete');
            if (denied) return denied;
            reloadIds.push(context.documentId);
        }
        for (const id of parsed.ids) {
            await documentApi.removeDocByID(client, id);
        }
        return applyUiRefresh(client, createJsonResult({ success: true, ids: parsed.ids, count: parsed.ids.length }), [
            ...reloadIds.map((id) => ({ type: 'reloadProtyle' as const, id })),
            { type: 'reloadFiletree' },
        ]);
    }
    if (parsed.paths) {
        for (const path of parsed.paths) {
            const notebook = await resolveNotebookForPath(client, path);
            if (!notebook) {
                throw new Error(`Unable to resolve notebook for storage path "${path}" while checking permissions.`);
            }
            const denied = await ensurePermissionForNotebook(permMgr, notebook, 'delete');
            if (denied) return denied;
        }
        await documentApi.removeDocs(client, parsed.paths);
        return applyUiRefresh(client, createJsonResult({
            success: true,
            paths: parsed.paths,
            count: parsed.paths.length,
        }), [{ type: 'reloadFiletree' }]);
    }
    if (parsed.id) {
        const { denied, context } = await ensurePermissionForDocumentId(client, permMgr, parsed.id, 'delete');
        if (denied) return denied;
        await documentApi.removeDocByID(client, parsed.id);
        return applyUiRefresh(client, createJsonResult({ success: true, id: parsed.id }), [
            { type: 'reloadProtyle', id: context.documentId },
            { type: 'reloadFiletree' },
        ]);
    }
    if (parsed.notebook) {
        const denied = await ensurePermissionForNotebook(permMgr, parsed.notebook, 'delete');
        if (denied) return denied;
    }
    await documentApi.removeDoc(client, parsed.notebook!, parsed.path!);
    return applyUiRefresh(client, createJsonResult({
        success: true,
        notebook: parsed.notebook,
        path: parsed.path,
    }), [{ type: 'reloadFiletree' }]);
};

const handleMove: DocumentActionHandler = async ({ client, permMgr, rawArgs }) => {
    const parsed = DocumentMoveSchema.parse(rawArgs);
    if (parsed.toNotebook) {
        const denied = await ensurePermissionForNotebook(permMgr, parsed.toNotebook, 'write');
        if (denied) return denied;
    }
    if (parsed.toID) {
        const targetNotebook = await resolveMoveTargetNotebook(client, parsed.toID);
        const denied = await ensurePermissionForNotebook(permMgr, targetNotebook, 'write');
        if (denied) return denied;
    }
    if (parsed.fromIDs) {
        const sourceDocumentIDs: string[] = [];
        for (const id of parsed.fromIDs) {
            const { denied, context } = await ensurePermissionForDocumentId(client, permMgr, id, 'write');
            if (denied) return denied;
            sourceDocumentIDs.push(context.documentId);
        }
        await documentApi.moveDocsByID(client, parsed.fromIDs, parsed.toID!);
        return applyUiRefresh(client, createJsonResult({ success: true, fromIDs: parsed.fromIDs, toID: parsed.toID, ...(parsed.fromIDs.length === 1 ? { batchHint: BATCH_HINTS.documentMove } : {}) }), [
            ...sourceDocumentIDs.map((id) => ({ type: 'reloadProtyle' as const, id })),
            { type: 'reloadFiletree' },
        ]);
    }
    for (const sourcePath of parsed.fromPaths!) {
        const sourceNotebook = await resolveNotebookForPath(client, sourcePath);
        if (!sourceNotebook) {
            throw new Error(`Unable to resolve source notebook for storage path "${sourcePath}" while checking permissions.`);
        }
        const denied = await ensurePermissionForNotebook(permMgr, sourceNotebook, 'write');
        if (denied) return denied;
    }
    await documentApi.moveDocs(client, parsed.fromPaths!, parsed.toNotebook!, parsed.toPath!);
    return applyUiRefresh(client, createJsonResult({
        success: true,
        fromPaths: parsed.fromPaths,
        toNotebook: parsed.toNotebook,
        toPath: parsed.toPath,
        ...(parsed.fromPaths!.length === 1 ? { batchHint: BATCH_HINTS.documentMove } : {}),
    }), [{ type: 'reloadFiletree' }]);
};

const handleReorder: DocumentActionHandler = async ({ client, permMgr, rawArgs }) => {
    const parsed = DocumentReorderSchema.parse(rawArgs);
    const notebooks = await notebookApi.listNotebooks(client);
    const notebook = notebooks.notebooks.find((item) => item.id === parsed.parentID);
    let targetNotebook: string;
    let parentPath: string;

    if (notebook) {
        targetNotebook = notebook.id;
        parentPath = '/';
        const denied = await ensurePermissionForNotebook(permMgr, targetNotebook, 'write');
        if (denied) return denied;
    } else {
        const { denied, context } = await ensurePermissionForDocumentId(client, permMgr, parsed.parentID, 'write');
        if (denied) return denied;
        if (context.documentId !== parsed.parentID) {
            throw new Error(`parentID must identify a notebook or document root, got content block "${parsed.parentID}".`);
        }
        targetNotebook = context.notebook;
        parentPath = context.path;
    }

    const state = await readDocumentReorderState(client, targetNotebook, parsed.parentID, parentPath);
    const result = await applyDocumentReorder(client, state, parsed.orderedIDs);
    return applyUiRefresh(client, createJsonResult({
        success: true,
        parentID: parsed.parentID,
        notebook: targetNotebook,
        changed: result.changed,
        orderChanged: result.orderChanged,
        sortModeChanged: result.sortModeChanged,
        previousOrder: result.previousOrder,
        order: result.order,
    }), [{ type: 'reloadFiletree' }]);
};

const handleGetChildBlocks: DocumentActionHandler = async ({ client, permMgr, rawArgs }) => {
    const parsed = DocumentGetChildBlocksSchema.parse(rawArgs);
    const { denied, context } = await ensurePermissionForDocumentId(client, permMgr, parsed.id, 'read');
    if (denied) return denied;
    const result = await blockApi.getChildBlocks(client, context.documentId);
    return createJsonResult(result);
};

const handleGetChildDocs: DocumentActionHandler = async ({ client, permMgr, rawArgs }) => {
    const parsed = DocumentGetChildDocsSchema.parse(rawArgs);
    const { denied, context } = await ensurePermissionForDocumentId(client, permMgr, parsed.id, 'read');
    if (denied) return denied;
    const result = await listChildDocumentsByPath(client, context.notebook, context.path);
    return createJsonResult(result);
};

const handleSetAttr: DocumentActionHandler = async ({ client, permMgr, rawArgs }) => {
    const parsed = DocumentSetAttrSchema.parse(rawArgs);
    const { denied, context } = await ensurePermissionForDocumentId(client, permMgr, parsed.id, 'write');
    if (denied) return denied;
    const attrs: Record<string, string> = {};
    const response: Record<string, unknown> = { success: true, id: parsed.id };
    const operations: UiRefreshOperation[] = [];
    if (parsed.attrs.icon !== undefined) {
        attrs.icon = parsed.attrs.icon;
        response.icon = parsed.attrs.icon;
        operations.push({ type: 'reloadIcon' }, { type: 'reloadFiletree' });
    }
    if (parsed.attrs.cover !== undefined) {
        const source = parsed.attrs.cover;
        if (!source) {
            attrs['title-img'] = '';
            response.clearedCover = true;
        } else {
            const normalized = normalizeDocumentCoverSource(source);
            attrs['title-img'] = normalized.titleImg;
            response.cover = normalized.source;
            response.titleImg = normalized.titleImg;
        }
        operations.push({ type: 'reloadProtyle', id: context.documentId }, { type: 'reloadFiletree' });
    }
    // custom-* attributes go on the document root block, exactly as block set_attrs writes them.
    const custom = Object.fromEntries(Object.entries(parsed.attrs).filter(([key]) => key.startsWith('custom-'))) as Record<string, string>;
    if (Object.keys(custom).length > 0) {
        Object.assign(attrs, custom);
        response.attrs = custom;
        if (!operations.some((operation) => operation.type === 'reloadProtyle')) operations.push({ type: 'reloadProtyle', id: context.documentId });
    }
    await setDocumentAttrsViaTransaction(client, parsed.id, attrs);
    return applyUiRefresh(client, createJsonResult(response), operations);
};

const handleListTree: DocumentActionHandler = async ({ client, permMgr, rawArgs }) => {
    const parsed = DocumentListTreeSchema.parse(rawArgs);
    const denied = await ensurePermissionForNotebook(permMgr, parsed.notebook, 'read');
    if (denied) return denied;
    const maxDepth = parsed.maxDepth ?? 3;
    // listDocsByPath honours the notebook's manual sort (as get_child_docs and
    // fs tree do); /api/filetree/listDocTree does not, so it would contradict
    // them right after a reorder.
    const result: unknown = { tree: await listDocumentTreeByPath(client, parsed.notebook, parsed.path, maxDepth) };
    const depthHint = 'Use maxDepth to control tree depth. Use document(action="list_tree") with a deeper path to expand specific subtrees.';
    if (result && typeof result === 'object' && Array.isArray((result as Record<string, unknown>).tree)) {
        const enriched = await enrichTreeNodesWithDocInfo(client, (result as Record<string, unknown>).tree);
        return createJsonResult({
            ...(result as Record<string, unknown>),
            tree: truncateTreeByDepth(enriched, maxDepth),
            maxDepth,
            depthHint,
        });
    }
    const enriched = await enrichTreeNodesWithDocInfo(client, result);
    return createJsonResult({ tree: truncateTreeByDepth(enriched, maxDepth), maxDepth, depthHint });
};

/**
 * searchDocs returns a bare array of hits from every notebook, each with the
 * doc's naming attribute as `name` (usually empty), no ID and no notebook ID;
 * hPath starts with the notebook name. Give each hit its ID and title, and
 * keep the notebook the caller asked about.
 */
function shapeSearchDocHits(data: unknown, notebook: string, notebookName?: string): { docs: unknown; otherNotebookCount: number } {
    const record = data && typeof data === 'object' && !Array.isArray(data) ? data as Record<string, unknown> : undefined;
    const docs = Array.isArray(data) ? data : Array.isArray(record?.docs) ? record.docs as unknown[] : undefined;
    if (!docs) return { docs: data, otherNotebookCount: 0 };
    const items = docs.filter((doc): doc is Record<string, unknown> => !!doc && typeof doc === 'object');
    const inNotebook = (doc: Record<string, unknown>) => typeof doc.box === 'string'
        ? doc.box === notebook
        : !notebookName || typeof doc.hPath !== 'string' || doc.hPath.startsWith(`${notebookName}/`);
    const kept = items.filter(inNotebook);
    const shaped = kept.map((doc) => {
        const storagePath = typeof doc.path === 'string' ? doc.path : '';
        const id = storagePath.match(/([^/]+)\.sy$/)?.[1];
        const hPath = typeof doc.hPath === 'string' ? doc.hPath : '';
        const { name, alias, boxIcon, ...rest } = doc;
        return {
            ...(id ? { id, title: hPath.split('/').filter(Boolean).pop() ?? '' } : { notebookRoot: true }),
            ...rest,
            ...(typeof name === 'string' && name ? { name } : {}),
            ...(typeof alias === 'string' && alias ? { alias } : {}),
        };
    });
    return { docs: shaped, otherNotebookCount: items.length - kept.length };
}

const handleSearchDocs: DocumentActionHandler = async ({ client, permMgr, rawArgs }) => {
    const parsed = DocumentSearchDocsSchema.parse(rawArgs);
    const denied = await ensurePermissionForNotebook(permMgr, parsed.notebook, 'read');
    if (denied) return denied;
    const result = await documentApi.searchDocs(client, parsed.query);
    const filtered = await filterSearchDocsResult(client, result, permMgr, parsed.path);
    const shaped = shapeSearchDocHits(filtered.data, parsed.notebook, await resolveNotebookName(client, parsed.notebook));
    const totalFilteredOutCount = filtered.permissionFilteredOutCount + filtered.pathFilteredOutCount;
    return createJsonResult({
        ...((filtered.data && typeof filtered.data === 'object' && !Array.isArray(filtered.data))
            ? { ...filtered.data as Record<string, unknown>, ...(Array.isArray((filtered.data as Record<string, unknown>).docs) ? { docs: shaped.docs } : {}) }
            : { docs: shaped.docs }),
        ...(shaped.otherNotebookCount > 0 ? { otherNotebookCount: shaped.otherNotebookCount } : {}),
        ...(parsed.path ? { path: parsed.path, pathApplied: true } : {}),
        ...(filtered.permissionFilteredOutCount > 0 ? { partial: true, reason: 'permission_filtered' } : {}),
        ...(totalFilteredOutCount > 0 ? { filteredOutCount: totalFilteredOutCount } : {}),
        ...(filtered.pathFilteredOutCount > 0 ? { pathFilteredOutCount: filtered.pathFilteredOutCount } : {}),
    });
};

const handleGetDoc: DocumentActionHandler = async ({ client, permMgr, rawArgs }) => {
    const parsed = DocumentGetDocSchema.parse(rawArgs);
    const { denied, context } = await ensurePermissionForDocumentId(client, permMgr, parsed.id, 'read');
    if (denied) return denied;
    const notebookName = await resolveNotebookName(client, context.notebook);
    if (parsed.mode === 'html') {
        const result = await documentApi.getDoc(client, parsed.id, 0, parsed.size);
        return createJsonResult({
            id: parsed.id,
            readInfo: { scope: 'document', coverage: 'unknown', representation: 'html', limitations: ['kernel_window', 'database_contents_not_included'] },
            mode: 'html',
            notebook: context.notebook,
            ...(notebookName ? { notebookName } : {}),
            ...((result && typeof result === 'object') ? result as Record<string, unknown> : { content: result }),
        });
    }
    const window = await readDocumentBlockWindow(client, parsed.id, {
        blockStart: parsed.blockStart,
        blockLimit: parsed.blockLimit,
        tokenBudget: parsed.tokenBudget,
        includeBlockIds: true,
    });
    const { nextBlockStart, blockRefs, ...windowPayload } = window;
    if (!parsed.includeBlockIds) windowPayload.outline = windowPayload.outline.map(({ id, ...heading }) => heading);
    const nextWindow = nextBlockStart === undefined
        ? undefined
        : {
            action: 'get_doc',
            id: parsed.id,
            mode: 'markdown',
            blockStart: nextBlockStart,
            blockLimit: window.blockLimit,
            tokenBudget: window.tokenBudget,
            ...(parsed.includeBlockIds ? { includeBlockIds: true } : {}),
        };
    const steps: ReadStep[] = nextWindow
        ? [{ purpose: 'continue_read', tool: 'document', arguments: nextWindow }]
        : [];
    const databases = kramdownDatabases(window.content);
    steps.push(...databaseReadSteps(databases));
    const nextSteps = await availableReadSteps(client, steps);
    return createJsonResult({
        id: parsed.id,
        mode: 'markdown',
        notebook: context.notebook,
        ...(notebookName ? { notebookName } : {}),
        hPath: await getHPathByIdWithRetry(client, parsed.id),
        ...windowPayload,
        ...(parsed.includeBlockIds ? { blockRefs } : {}),
        readInfo: documentReadInfo(window, (blockRefs ?? []).map(block => block.type)),
        // Content stays verbatim for round-trip safety; the note explains the div.
        ...(databases.length ? { databaseNote: databaseNote(databases.map(database => database.avID)) } : {}),
        ...(nextSteps.length ? { nextSteps } : {}),
        ...(nextWindow ? {
            nextWindow,
            nextWindowHint: `Continue with document(${JSON.stringify(nextWindow)}).`,
        } : {}),
    });
};

function countOutlineNodes(nodes: unknown): number {
    if (!Array.isArray(nodes)) return 0;
    let count = 0;
    for (const node of nodes) {
        if (!node || typeof node !== 'object') continue;
        count += 1;
        const typed = node as Record<string, unknown>;
        count += countOutlineNodes(typed.blocks);
        count += countOutlineNodes(typed.children);
    }
    return count;
}

/**
 * The native outline nests sub-headings under `blocks`/`children` with
 * inconsistent fields; a flat, document-order list reads at a glance.
 */
function flattenOutline(nodes: unknown, depth = 0, out: Array<Record<string, unknown>> = []): Array<Record<string, unknown>> {
    if (!Array.isArray(nodes)) return out;
    for (const node of nodes) {
        if (!node || typeof node !== 'object') continue;
        const typed = node as Record<string, unknown>;
        const title = typeof typed.name === 'string' && typed.name ? typed.name : typed.content;
        out.push({
            id: typed.id,
            depth,
            ...(typeof typed.subType === 'string' && typed.subType ? { level: typed.subType } : {}),
            title,
        });
        flattenOutline(typed.blocks, depth + 1, out);
        flattenOutline(typed.children, depth + 1, out);
    }
    return out;
}

const handleGetOutline: DocumentActionHandler = async ({ client, permMgr, rawArgs }) => {
    const parsed = DocumentGetOutlineSchema.parse(rawArgs);
    const { denied, context } = await ensurePermissionForDocumentId(client, permMgr, parsed.id, 'read');
    if (denied) return denied;
    const preview = parsed.preview ?? false;
    const result = await documentApi.getDocOutline(
        client,
        context.documentId,
        preview,
        context.notebook,
    );
    const outline = Array.isArray(result) ? result : [];
    return createJsonResult({
        id: context.documentId,
        notebook: context.notebook,
        preview,
        headingCount: countOutlineNodes(outline),
        headings: flattenOutline(outline),
        outline,
    });
};

const handleCreateDailyNote: DocumentActionHandler = async ({ client, permMgr, rawArgs }) => {
    const parsed = DocumentCreateDailyNoteSchema.parse(rawArgs);
    const denied = await ensurePermissionForNotebook(permMgr, parsed.notebook, 'write');
    if (denied) return denied;
    const result = await documentApi.createDailyNote(client, parsed.notebook, parsed.app);
    let hPath: string | undefined;
    try {
        hPath = await documentApi.getHPathByID(client, result.id);
    } catch {
        hPath = undefined;
    }
    return applyUiRefresh(client, createJsonResult({
        success: true,
        notebook: parsed.notebook,
        ...result,
        ...(hPath ? { hPath } : {}),
        iconHint: createSetIconReminder('document'),
    }), [
        { type: 'reloadProtyle', id: result.id },
        { type: 'reloadFiletree' },
    ]);
};

const handleDuplicate: DocumentActionHandler = async ({ client, permMgr, rawArgs }) => {
    const parsed = DocumentDuplicateSchema.parse(rawArgs);
    const { denied, context } = await ensurePermissionForDocumentId(client, permMgr, parsed.id, 'write');
    if (denied) return denied;
    const result = await documentApi.duplicateDoc(client, parsed.id);
    return applyUiRefresh(client, createJsonResult({
        success: true,
        sourceID: parsed.id,
        ...result,
    }), [
        { type: 'reloadProtyle', id: context.documentId },
        { type: 'reloadFiletree' },
    ]);
};

const handleHeadingToDoc: DocumentActionHandler = async ({ client, permMgr, rawArgs }) => {
    const parsed = DocumentHeadingToDocSchema.parse(rawArgs);
    const source = await ensurePermissionForDocumentId(client, permMgr, parsed.headingID, 'write');
    if (source.denied) return source.denied;
    const denied = await ensurePermissionForNotebook(permMgr, parsed.targetNotebook, 'write');
    if (denied) return denied;
    const plan = await prepareDocumentConversion(client, permMgr, parsed.action, parsed);
    await documentApi.headingToDoc(client, parsed.headingID, parsed.targetNotebook, plan.targetPath, plan.previousPath);
    const converted = await client.requestRead<{ rootID: string; box: string; path?: string; rootTitle?: string }>('/api/block/getBlockInfo', { id: parsed.headingID });
    if (converted.rootID !== parsed.headingID || converted.box !== parsed.targetNotebook) throw new Error('Heading conversion readback mismatch');
    const hPath = await documentApi.getHPathByID(client, parsed.headingID).catch(() => undefined);
    return applyUiRefresh(client, createJsonResult({
        success: true,
        // The heading's ID becomes the new document's ID.
        id: parsed.headingID,
        ...(converted.rootTitle ? { title: converted.rootTitle } : {}),
        ...(converted.path ? { path: converted.path } : {}),
        ...(typeof hPath === 'string' ? { hPath } : {}),
        notebook: parsed.targetNotebook,
        sourceID: source.context.documentId,
        headingID: parsed.headingID,
        targetNotebook: parsed.targetNotebook,
        targetPath: plan.targetPath,
        ...(plan.previousPath ? { previousPath: plan.previousPath } : {}),
    }), [
        { type: 'reloadProtyle', id: source.context.documentId },
        { type: 'reloadFiletree' },
    ]);
};

const handleDocToHeading: DocumentActionHandler = async ({ client, permMgr, rawArgs }) => {
    const parsed = DocumentDocToHeadingSchema.parse(rawArgs);
    const source = await ensurePermissionForDocumentId(client, permMgr, parsed.srcID, 'write');
    if (source.denied) return source.denied;
    const target = await ensurePermissionForDocumentId(client, permMgr, parsed.targetID, 'write');
    if (target.denied) return target.denied;
    const plan = await prepareDocumentConversion(client, permMgr, parsed.action, parsed);
    const result = await documentApi.docToHeading(client, parsed.srcID, parsed.targetID, parsed.after ?? false);
    const converted = await client.requestRead<{ rootID: string }>('/api/block/getBlockInfo', { id: parsed.srcID });
    if (converted.rootID !== plan.target.documentId) throw new Error('Document conversion readback mismatch');
    return applyUiRefresh(client, createJsonResult({
        success: true,
        srcID: parsed.srcID,
        targetID: parsed.targetID,
        after: parsed.after ?? false,
        ...result,
    }), [
        { type: 'reloadProtyle', id: source.context.documentId },
        { type: 'reloadProtyle', id: target.context.documentId },
        { type: 'reloadFiletree' },
    ]);
};

export const DOCUMENT_ACTION_HANDLERS: Record<DocumentAction, DocumentActionHandler> = {
    create: handleCreate,
    lookup: handleLookup,
    query: handleDocumentQuery,
    ensure_link_targets: handleEnsureLinkTargets,
    rename: handleRename,
    remove: handleRemove,
    move: handleMove,
    reorder: handleReorder,
    get_child_blocks: handleGetChildBlocks,
    get_child_docs: handleGetChildDocs,
    set_attr: handleSetAttr,
    list_tree: handleListTree,
    search_docs: handleSearchDocs,
    get_doc: handleGetDoc,
    get_outline: handleGetOutline,
    export_single_html: handleExportSingleHtml,
    create_daily_note: handleCreateDailyNote,
    duplicate: handleDuplicate,
    heading_to_doc: handleHeadingToDoc,
    doc_to_heading: handleDocToHeading,
};
