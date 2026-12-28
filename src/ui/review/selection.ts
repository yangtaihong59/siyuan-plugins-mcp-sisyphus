import { type ReviewAnchor, type ReviewSegment, joinedReviewAnchor, REVIEW_ID, validAnchor } from '../../shared/note-review';

export interface ReviewSelection extends ReviewAnchor { blockID: string; formatted?: boolean }

// Protyle stores inline styles and links in spans. Their text offsets are
// stable across rendering and getBlockDOM, unlike widgets and math previews.
export function reviewBody(block: Element | null, id: string): HTMLElement | null {
    if (!block || block.getAttribute('data-type') !== 'NodeParagraph' || block.getAttribute('data-node-id') !== id
        || !REVIEW_ID.test(id) || block.closest('[data-type="NodeBlockQueryEmbed"]')) return null;
    const body = block.querySelector<HTMLElement>(':scope > [contenteditable]');
    if (!body || body.querySelector(':not(span), [contenteditable], [data-node-id], .render-node, [data-type~="inline-math"]')) return null;
    return body;
}

const blockSelector = '[data-node-id][data-type^="Node"]';

// Resolve a stable text container for each leaf. A table needs a separate
// anchor per cell, and the code block's language and line numbers are UI.
function textBodies(block: HTMLElement): HTMLElement[] {
    if (block.dataset.type === 'NodeTable') {
        // Focusing a cell replaces its contents with a temporary Protyle.
        // Anchor the cell by table ID and index, never by its ephemeral paragraph ID.
        return Array.from(block.querySelectorAll<HTMLElement>('td, th'), cell =>
            cell.querySelector<HTMLElement>('.table__cell-editor .protyle-wysiwyg [data-type="NodeParagraph"] > [contenteditable]') ?? cell);
    }
    if (block.dataset.type === 'NodeCodeBlock') {
        const code = block.querySelector<HTMLElement>('.hljs [contenteditable], .hljs[contenteditable]');
        if (code) return [code];
    }
    const body = block.querySelector<HTMLElement>(':scope > [contenteditable]:not(.protyle-attr), :scope > .katex, :scope > .katex-display');
    return [body ?? block];
}

export function segmentBody(editor: HTMLElement | null, segment: ReviewSegment): HTMLElement | null {
    if (!editor) return null;
    // The synthetic paragraph ID of the title changes each time a tab opens.
    if (segment.title) return editor.closest('.protyle-content')?.querySelector<HTMLElement>('.protyle-title__input') ?? null;
    const block = editor.querySelector<HTMLElement>(
        `[data-node-id="${segment.blockID}"]:not([data-type="NodeBlockQueryEmbed"] *)`);
    return block ? textBodies(block)[segment.cell ?? 0] ?? null : null;
}

export function captureReviewSelection(range: Range, documentID: string) {
    if (!range || range.collapsed || !REVIEW_ID.test(documentID)) return null;
    const common = range.commonAncestorContainer;
    const parent = common instanceof Element ? common : common.parentElement;
    const editor = parent?.closest('.protyle-wysiwyg');
    if (!editor || parent.closest('.protyle-attr, .protyle-action, [data-type="NodeBlockQueryEmbed"]')) return null;
    const root = parent.closest<HTMLElement>('[data-type="NodeTable"]') ?? parent.closest<HTMLElement>(blockSelector);
    const scope = root ?? editor;
    const blocks = root ? [root] : [];
    blocks.push(...scope.querySelectorAll<HTMLElement>(blockSelector));
    const segments: ReviewSegment[] = [];
    const ranges: Range[] = [];
    let ordinary: HTMLElement | null = null;
    for (const block of blocks) {
        if (!range.intersectsNode(block) || block.closest('.table__cell-editor')
            || (block.dataset.type !== 'NodeTable' && block.querySelector(blockSelector))) continue;
        if (block.closest('[data-type="NodeBlockQueryEmbed"]')) return null;
        const id = block.dataset.nodeId;
        if (!REVIEW_ID.test(id)) return null;
        const bodies = textBodies(block);
        for (const [index, body] of bodies.entries()) {
            if (!range.intersectsNode(body)) continue;
            const part = body.ownerDocument.createRange();
            part.selectNodeContents(body);
            let start = 0;
            if (body.contains(range.startContainer)) {
                const prefix = part.cloneRange();
                prefix.setEnd(range.startContainer, range.startOffset);
                start = prefix.toString().length;
                part.setStart(range.startContainer, range.startOffset);
            }
            if (body.contains(range.endContainer)) part.setEnd(range.endContainer, range.endOffset);
            const quote = part.toString();
            if (!quote.replace(/[\s\u200b\ufeff]/g, '')) continue;
            const title = body.classList.contains('protyle-title__input');
            const segment: ReviewSegment = {blockID: title ? documentID : id, paragraph: body.textContent ?? '', start, quote};
            if (title) segment.title = true;
            if (block.dataset.type === 'NodeTable') segment.cell = index;
            if (!validAnchor(segment)) return null;
            segments.push(segment);
            ranges.push(part);
            if (segments.length === 1 && !title && body.contentEditable === 'true') ordinary = reviewBody(block, id);
        }
    }
    if (!segments.length) return null;
    const first = segments[0];
    const anchor: ReviewSelection = segments.length === 1 && ordinary
        ? {...first, formatted: ordinary.childElementCount > 0 || undefined}
        : {blockID: first.blockID, ...joinedReviewAnchor(segments)};
    return {anchor, ranges};
}

// DOM ranges use UTF-16 offsets, matching the offsets stored in ReviewAnchor.
// Formatting, spell checking and editor updates can all split text nodes.
export function reviewRange(body: HTMLElement, anchor: ReviewAnchor): Range | null {
    if (!validAnchor(anchor) || body.textContent !== anchor.paragraph) return null;
    const end = anchor.start + anchor.quote.length;
    let offset = 0;
    const range = body.ownerDocument.createRange();
    const walker = body.ownerDocument.createTreeWalker(body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const next = offset + (node.textContent?.length ?? 0);
        if (offset <= anchor.start && anchor.start < next) range.setStart(node, anchor.start - offset);
        if (offset < end && end <= next) {
            range.setEnd(node, end - offset);
            return range;
        }
        offset = next;
    }
    return null;
}

export function visibleReviewRects(range: Range | Element, viewport: Element) {
    const clip = viewport.getBoundingClientRect();
    const rects: Pick<DOMRect, 'left' | 'right' | 'top' | 'bottom'>[] = [];
    for (const rect of range.getClientRects()) {
        const left = Math.max(0, clip.left, rect.left), right = Math.min(innerWidth, clip.right, rect.right);
        const top = Math.max(0, clip.top, rect.top), bottom = Math.min(innerHeight, clip.bottom, rect.bottom);
        if (right <= left || bottom <= top) continue;
        // Chromium reports both an inline span and its text. Draw one
        // highlight per contiguous run, without dark seams at style changes.
        const prev = rects[rects.length - 1];
        if (prev && prev.top === top && prev.bottom === bottom && left <= prev.right && right >= prev.left) {
            rects[rects.length - 1] = {left: Math.min(left, prev.left), right: Math.max(right, prev.right), top, bottom};
        } else rects.push({left, right, top, bottom});
    }
    return rects;
}
