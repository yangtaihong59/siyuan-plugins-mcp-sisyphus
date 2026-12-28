import type { ToolCategory } from './config';
import type { ToolResult } from './tool-result';
import { isRecord } from '../shared/record';

interface SlimContext {
    category: ToolCategory;
    action: string;
}

const SUCCESS_KEEP_KEYS = new Set([
    'success',
    'id',
    'ids',
    'name',
    'title',
    'label',
    'oldLabel',
    'newLabel',
    'path',
    'hPath',
    'sourceID',
    'paths',
    'newPath',
    'from',
    'to',
    'fromID',
    'toID',
    'fromIDs',
    'toIDs',
    'newName',
    'notebook',
    'permission',
    'avID',
    'blockID',
    'keyID',
    'columnID',
    'rowID',
    'rows',
    'succMap',
    'errFiles',
    'srcIDs',
    'count',
    'changed',
    'editsApplied',
    'replacements',
    'matchesBefore',
    'matchesRemaining',
    'replaced',
    'created',
    'updated',
    'removed',
    'overwritten',
    'folded',
    'partial',
    'reason',
    'warning',
    'skippedComplexBlocks',
    'restoredAttrs',
    'recommendedTools',
    // flashcard and timeline write identities.
    'deckID',
    'effectiveDeckID',
    'blockIDs',
    'cardID',
    'rating',
    'skip',
    'reviewSession',
    'tag',
    'snapshotId',
    'scope',
    'documentId',
    'node',
    'partialFailure',
    // Executable preflight/commit arguments must never be slimmed; the
    // client submits them verbatim on the next call.
    'preflight',
    // Never hide whether a successful mutation went through the strict
    // coordinator when response slimming is enabled.
    'safety',
    // One-step strict commits return their impact preview and tier with the
    // receipt; reads of writable targets return the ifMatch precondition.
    'preview',
    'oneStep',
    'ifMatch',
    'ifMatchTarget',
    // One-line pointer from a single-item write to its batch form.
    'batchHint',
]);

const SAFETY_TOP_LEVEL_KEYS = [
    'requestId',
    'writeSafetyMode',
    'writeSafetyGuaranteed',
    'writeAttempted',
    'writeExecuted',
    'replayed',
    'transactionState',
    'previousHash',
    'resultHash',
] as const;

const TOP_LEVEL_DROP_KEYS = new Set([
    'action',
    'dataType',
    'previousID',
    'nextID',
    'parentID',
    'prepared',
    'materialized',
    'insertedAfter',
    'semantics',
    'sourceAvID',
    'iconHint',
    'showing',
    'contentLength',
    'returnedTotal',
    'returnedPageCount',
    'returnedHasNextPage',
    'kernelMatchedBlockCount',
    'kernelMatchedRootCount',
    'kernelPageCount',
    'kernelHasNextPage',
    'pagingHint',
    'paginationMode',
    'resolvedArgs',
    'totalRows',
    'matchedBlockCount',
    'matchedRootCount',
    'returnedHasNextPage',
    'returnedPageCount',
    'returnedTotal',
]);

const ITEM_DROP_KEYS = new Set([
    'markdown',
    'content',
    'blockPath',
    'rootID',
    'root_id',
    'parentID',
    'parent_id',
    'box',
    'ial',
    'sort',
    'sortMode',
    'icon',
    'newFlashcardCount',
    'dueFlashcardCount',
    'flashcardCount',
]);

function createTextResult(result: ToolResult, value: unknown): ToolResult {
    const first = result.content[0];
    return {
        ...result,
        content: [
            { ...(first?.type === 'text' ? first : { type: 'text' as const }), type: 'text', text: JSON.stringify(value, null, 2) },
            ...result.content.slice(first?.type === 'text' ? 1 : 0),
        ],
    };
}

function shouldBypassSlimming(ctx: SlimContext): boolean {
    // AV arrays contain semantic content (select options, assets and cell values),
    // not generic search-result summaries. Preserve the native payload verbatim.
    return ctx.category === 'av'
        // Cards can also look like search blocks (rootID/path). Projecting
        // them to search summaries destroys cardID, scheduling and review
        // material. Session continuation arguments are executable data.
        || ctx.category === 'flashcard'
        // Already bounded. Keep the note title and source IDs alongside each excerpt.
        || ctx.category === 'memory'
        || ctx.category === 'extension'
        || ctx.category === 'timeline'
        // Link maps, dispositions and counts are the result, including when
        // resolve/reuse perform no write. Generic success slimming loses them.
        || (ctx.category === 'document' && ctx.action === 'ensure_link_targets')
        // The file is delivered separately. Preserve the byte count and resource outcomes in text clients.
        || (ctx.category === 'document' && ctx.action === 'export_single_html')
        // Per-item rename receipts and their counts are the recovery contract,
        // including partial and unknown batches. Generic success/error
        // slimming would drop items[] and make a partial batch unrecoverable.
        || (ctx.category === 'document' && ctx.action === 'rename')
        // Batch mv receipts (moved / failed / notApplied) are the recovery contract too.
        || (ctx.category === 'fs' && ctx.action === 'mv')
        // Explicit projections and indexed statistics are the query contract.
        || (ctx.category === 'document' && ctx.action === 'query')
        || (ctx.category === 'file' && ctx.action === 'read_image')
        // The export page IS the documents' Markdown; item slimming dropped content.
        || (ctx.category === 'file' && ctx.action === 'export_markdown_snapshot')
        || (ctx.category === 'search' && ctx.action === 'query_sql')
        || ctx.action === 'help'
        || (ctx.category === 'system' && ctx.action === 'conf');
}

function slimError(error: Record<string, unknown>): Record<string, unknown> {
    const allowed = new Set([
        'type',
        'code',
        'message',
        'fields',
        'hint',
        'notebook',
        'current_permission',
        'required_permission',
        'validActions',
        'validTopics',
        'topic',
        'reason',
        'restrictedNotebookCount',
        'expectedField',
        'expectedHash',
        'currentHash',
        'revalidateRequired',
        'requestId',
        'ledgerState',
        'resultHash',
        'cause',
        'field',
        'oneStep',
    ]);
    return Object.fromEntries(Object.entries(error).filter(([key]) => allowed.has(key)));
}

function slimSearchLikeItem(item: Record<string, unknown>): Record<string, unknown> {
    const slimmed: Record<string, unknown> = {};
    for (const key of ['id', 'type', 'subtype', 'hPath', 'path', 'notebookName']) {
        if (item[key] !== undefined) slimmed[key] = item[key];
    }

    if (item.plainContent !== undefined) {
        slimmed.plainContent = item.plainContent;
    } else if (item.excerpt !== undefined) {
        slimmed.excerpt = item.excerpt;
    } else if (item.content !== undefined) {
        slimmed.content = item.content;
    }

    return Object.keys(slimmed).length > 0 ? slimmed : slimGenericItem(item);
}

function slimGenericItem(item: Record<string, unknown>): Record<string, unknown> {
    const next: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(item)) {
        if (ITEM_DROP_KEYS.has(key)) continue;
        next[key] = slimValue(value);
    }
    return next;
}

function looksLikeSearchItem(item: Record<string, unknown>): boolean {
    return item.plainContent !== undefined
        || item.excerpt !== undefined
        || item.rootID !== undefined
        || item.root_id !== undefined
        || item.blockPath !== undefined;
}

function slimValue(value: unknown): unknown {
    if (Array.isArray(value)) {
        return value.map((item) => {
            if (!isRecord(item)) return slimValue(item);
            return looksLikeSearchItem(item) ? slimSearchLikeItem(item) : slimGenericItem(item);
        });
    }
    if (!isRecord(value)) return value;
    return slimObject(value, { category: 'system', action: 'unknown' });
}

function slimUiRefresh(value: unknown): unknown {
    if (!isRecord(value)) return undefined;
    if ('partialFailure' in value) {
        return { partialFailure: value.partialFailure };
    }
    return undefined;
}

function slimSuccessObject(payload: Record<string, unknown>, ctx: SlimContext): Record<string, unknown> {
    const next: Record<string, unknown> = {};
    for (const key of SUCCESS_KEEP_KEYS) {
        if (payload[key] !== undefined) next[key] = payload[key];
    }

    const uiRefresh = slimUiRefresh(payload.uiRefresh);
    if (uiRefresh !== undefined) next.uiRefresh = uiRefresh;

    return Object.keys(next).length > 0 ? next : payload;
}

function slimObject(payload: Record<string, unknown>, ctx: SlimContext): Record<string, unknown> {
    if (isRecord(payload.error)) {
        const next: Record<string, unknown> = { error: slimError(payload.error) };
        if (isRecord(payload.safety)) next.safety = payload.safety;
        // Keep the executable preflight envelope byte-for-byte. Generic
        // recursive slimming would drop commitArgs.action and can break the
        // next call.
        if (isRecord(payload.preflight)) next.preflight = payload.preflight;
        for (const key of SAFETY_TOP_LEVEL_KEYS) {
            if (payload[key] !== undefined) next[key] = payload[key];
        }
        return next;
    }

    if (payload.success === true) {
        return slimSuccessObject(payload, ctx);
    }

    const next: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(payload)) {
        // The write-impact preview is already bounded by its own detail
        // level; generic item slimming would drop its content excerpts.
        if (key === 'preflight' || key === 'preview') {
            next[key] = value;
            continue;
        }
        if (key === 'uiRefresh') {
            const uiRefresh = slimUiRefresh(value);
            if (uiRefresh !== undefined) next.uiRefresh = uiRefresh;
            continue;
        }
        // These are executable read arguments, not display data. In particular
        // action, parentId and nested filter fields must survive unchanged.
        if ((key === 'nextWindow' && isRecord(value)) || (key === 'nextSteps' && Array.isArray(value))) {
            next[key] = value;
            continue;
        }
        if (TOP_LEVEL_DROP_KEYS.has(key)) continue;
        next[key] = slimValue(value);
    }

    return next;
}

export function slimToolResult(result: ToolResult, ctx: SlimContext): ToolResult {
    if (shouldBypassSlimming(ctx)) return result;

    const first = result.content[0];
    if (!first || first.type !== 'text') return result;

    let parsed: unknown;
    try {
        parsed = JSON.parse(first.text);
    } catch {
        return result;
    }

    const slimmed = Array.isArray(parsed)
        ? parsed.map((item) => (isRecord(item) ? slimGenericItem(item) : slimValue(item)))
        : (isRecord(parsed) ? slimObject(parsed, ctx) : parsed);

    return createTextResult(result, slimmed);
}
