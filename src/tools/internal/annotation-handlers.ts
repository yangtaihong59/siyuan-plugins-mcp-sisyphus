import { parseFragment, serializeOuter, type DefaultTreeAdapterTypes } from 'parse5';
import { getBlockDOM, getBlockAttrs } from '../../api/block';
import { WriteOutcomeUnknownError } from '../../api/errors';
import { performTransactions, type TransactionOperation } from '../../api/transaction';
import { loadReviews } from '../../core/note-review-service';
import { locateReviewAnchor, replacedParagraph, reviewAttrs, type ReviewThread } from '../../shared/note-review';
import { ensurePermissionForDocumentId } from './context';
import type { ToolActionHandler } from './define-tool';
import { createJsonResult, createWriteSuccessResult } from './shared';
import { applyUiRefresh } from './ui-refresh';
import { AnnotationListSchema, AnnotationReplySchema, AnnotationUpdateSchema } from './annotation-schemas';

type Element = DefaultTreeAdapterTypes.Element;
function attr(el: Element, name: string) { return el.attrs.find(a => a.name === name)?.value; }

export function editableReviewParagraph(dom: string, id: string) {
    const roots = parseFragment(dom).childNodes.filter((n): n is Element => 'tagName' in n);
    const root = roots[0];
    if (!root || roots.length !== 1 || attr(root, 'data-type') !== 'NodeParagraph' || attr(root, 'data-node-id') !== id) throw new Error('Review target must be a paragraph.');
    const body = root.childNodes.find((n): n is Element => 'tagName' in n && attr(n, 'contenteditable') !== undefined);
    const text = body?.childNodes[0];
    if (body?.childNodes.length !== 1 || !text || !('value' in text) || text.nodeName !== '#text') throw new Error('Review editing requires a plain-text paragraph.');
    return { text: text.value, replace(value: string) { text.value = value; return serializeOuter(root); } };
}

export const listAnnotations: ToolActionHandler = async ({client, permMgr, rawArgs}) => {
    const legacy = rawArgs.action === 'review_list';
    const {documentID, state, round} = AnnotationListSchema.parse(legacy ? {action: 'list', documentID: rawArgs.documentID} : rawArgs);
    const access = await ensurePermissionForDocumentId(client, permMgr, documentID, 'read');
    if (access.denied) return access.denied;
    if (access.context.documentId !== documentID) throw new Error('documentID must identify the document root.');
    const threads = await loadReviews(client, documentID);
    const items = threads.flatMap(thread => {
        const last = thread.turns.length - 1;
        const index = round ? thread.turns.findIndex(turn => turn.round === round) : last;
        if (index < 0) return [];
        const turn = thread.turns[index];
        // Only the current turn can still be pending or carry an acceptance.
        // Older submitted replies remain readable after the author follows up.
        const status = index === last ? thread.state : turn.reply ? 'answered' : undefined;
        if (status !== state) return [];
        return [{id: thread.blockID, reviewId: thread.id, ...turn, history: thread.turns.slice(0, index)}];
    });
    return createJsonResult(legacy ? {documentID, pending: items} : {documentID, state, annotations: items});
};

export const writeAnnotation: ToolActionHandler = async ({client, permMgr, rawArgs}) => {
    const input = rawArgs.action === 'update' ? AnnotationUpdateSchema.parse(rawArgs)
        : AnnotationReplySchema.parse(rawArgs.action === 'review_reply' ? {...rawArgs, action: 'reply'} : rawArgs);
    const {id, documentID, reviewId, round} = input;
    const access = await ensurePermissionForDocumentId(client, permMgr, id, 'write');
    if (access.denied) return access.denied;
    if (access.context.documentId !== documentID) throw new Error('Block does not belong to this review document.');
    const threads = await loadReviews(client, documentID);
    const thread = threads.find(t => t.id === reviewId && t.blockID === id);
    const turn = thread?.turns[thread.turns.length - 1];
    if (!turn || turn.round !== round || thread.state !== 'pending') throw new Error('Review is no longer pending for this round.');
    const operations: TransactionOperation[] = [];
    let expectedText: string | undefined;
    const answering = input.action === 'reply';
    const replacement = answering ? input.replacement : undefined;
    const revised = answering ? {...turn, reply: input.reply, model: input.model} : {
        ...turn, originalComment: turn.originalComment ?? turn.comment, comment: input.comment,
    };
    if (replacement !== undefined) {
        if (turn.segments) throw new Error('This selection spans multiple blocks or structured content. Reply without replacement.');
        const block = editableReviewParagraph((await getBlockDOM(client, id)).dom, id);
        const anchor = locateReviewAnchor(thread, block.text, threads);
        const after = replacedParagraph(anchor, replacement);
        if (!after.trim()) throw new Error('Review edits must leave a non-empty paragraph.');
        expectedText = after;
        revised.applied = { ...anchor, replacement };
        if (after !== block.text) operations.push({ action: 'update', id, data: block.replace(after) });
    }
    const next: ReviewThread = { ...thread, state: answering ? 'answered' : 'pending', turns: [...thread.turns.slice(0, -1), revised] };
    const attrs = reviewAttrs([next]);
    operations.push({ action: 'setAttrs', id: documentID, data: JSON.stringify(attrs) });
    await performTransactions(client, [{ doOperations: operations, undoOperations: [] }]);
    const key = Object.keys(attrs)[0];
    try {
        const stored = await getBlockAttrs(client, documentID);
        if (stored[key] !== attrs[key]) throw new Error('The stored annotation does not match the transaction.');
        if (expectedText !== undefined) {
            const actual = editableReviewParagraph((await getBlockDOM(client, id)).dom, id).text;
            if (actual !== expectedText) throw new Error('The stored paragraph does not match the review edit.');
        }
    } catch (error) {
        throw new WriteOutcomeUnknownError('/api/transactions', error);
    }
    return applyUiRefresh(client, createWriteSuccessResult({ id, reviewId, round }), [{ type: 'reloadProtyle', id: documentID }]);
};
