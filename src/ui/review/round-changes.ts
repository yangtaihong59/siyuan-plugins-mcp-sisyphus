import { replacedParagraph, reviewDiff, type ReviewThread, type ReviewTurn } from '../../shared/note-review';
import { inlineChanges, type InlineDiffPart } from '../../shared/version-control/block-diff';

type Edit = NonNullable<ReviewTurn['applied']> & {threadId?: string};
export type InlinePart = InlineDiffPart & {threadId?: string};
export interface ParagraphChange {
    before: string;
    after: string;
    parts: InlinePart[];
}
export interface ReviewRounds {
    latest: string;
    order: string[];
    byRound: Map<string, Map<string, ParagraphChange[]>>;
}

export function textChanges(before: string, after: string): InlinePart[] {
    // Bound the LCS matrix while computing all historical receipts on refresh.
    let changes = inlineChanges(before, after, 250_000);
    if (!changes) {
        const diff = reviewDiff(before, after);
        changes = [
            {kind: 'same', text: diff.prefix}, {kind: 'removed', text: diff.removed},
            {kind: 'added', text: diff.added}, {kind: 'same', text: diff.suffix},
        ];
    }
    return changes;
}

function partsForEdit(edit: Edit): InlinePart[] {
    const changes = textChanges(edit.quote, edit.replacement);
    // The comparison replaces the visible quote. Each changed fragment keeps
    // its own card identity even when a paragraph contains several edits.
    return changes.map(part => edit.threadId && part.kind !== 'same' ? {...part, threadId: edit.threadId} : part);
}

function singleEdit(edit: Edit): ParagraphChange {
    return {before: edit.paragraph, after: replacedParagraph(edit, edit.replacement), parts: [
        {kind: 'same', text: edit.paragraph.slice(0, edit.start)}, ...partsForEdit(edit),
        {kind: 'same', text: edit.paragraph.slice(edit.start + edit.quote.length)},
    ]};
}

// Each receipt includes its exact preimage. Reconstruct execution order independently
// of card order, then translate disjoint selection offsets back to the round's baseline.
export function paragraphChanges(edits: Edit[]): ParagraphChange[] {
    if (edits.length === 1) return [singleEdit(edits[0])];
    const preimages = new Map(edits.map(e => [e.paragraph, e]));
    const after = new Set(edits.map(e => replacedParagraph(e, e.replacement)));
    const starts = edits.filter(e => !after.has(e.paragraph));
    if (preimages.size !== edits.length || starts.length !== 1) return edits.map(singleEdit);
    const before = starts[0].paragraph;
    const spans: {start: number; edit: Edit}[] = [];
    let text = before;
    for (let i = 0; i < edits.length; i++) {
        const edit = preimages.get(text);
        if (!edit) return edits.map(singleEdit);
        let offset = edit.start, delta = 0;
        for (const span of spans) {
            const start = span.start + delta;
            if (edit.start + edit.quote.length <= start) break;
            if (edit.start < start + span.edit.replacement.length) return edits.map(singleEdit);
            const growth = span.edit.replacement.length - span.edit.quote.length;
            offset -= growth;
            delta += growth;
        }
        if (before.slice(offset, offset + edit.quote.length) !== edit.quote) return edits.map(singleEdit);
        spans.push({start: offset, edit});
        spans.sort((a, b) => a.start - b.start);
        text = replacedParagraph(edit, edit.replacement);
        preimages.delete(edit.paragraph);
    }
    const parts: InlinePart[] = [];
    let pos = 0;
    for (const span of spans) {
        parts.push({kind: 'same', text: before.slice(pos, span.start)}, ...partsForEdit(span.edit));
        pos = span.start + span.edit.quote.length;
    }
    parts.push({kind: 'same', text: before.slice(pos)});
    return [{before, after: text, parts}];
}

export function collectReviewRounds(threads: ReviewThread[], includeChanges = true): ReviewRounds {
    const receipts = new Map<string, Map<string, Edit[]>>();
    const times = new Map<string, number>();
    const predecessors = new Map<string, Set<string>>();
    for (const thread of threads) {
        let previous = '';
        for (const turn of thread.turns) {
            if (!turn.round) continue;
            const round = turn.round;
            if (!predecessors.has(round)) predecessors.set(round, new Set());
            if (previous && previous !== round) predecessors.get(round)!.add(previous);
            previous = round;
            // Legacy receipts carry the submission second in their SiYuan ID.
            const s = round.slice(0, 14);
            const time = turn.submittedAt ?? new Date(+s.slice(0,4), +s.slice(4,6)-1, +s.slice(6,8),
                +s.slice(8,10), +s.slice(10,12), +s.slice(12,14)).getTime();
            times.set(round, time);
            if (!includeChanges || !turn.applied || turn.applied.quote === turn.applied.replacement) continue;
            if (!receipts.has(round)) receipts.set(round, new Map());
            const blocks = receipts.get(round)!;
            if (!blocks.has(thread.blockID)) blocks.set(thread.blockID, []);
            blocks.get(thread.blockID)!.push({...turn.applied, threadId: thread.id});
        }
    }
    // Submission times order independent threads. Turn order breaks ties for old
    // reviews submitted within the same second (their ID suffix is random).
    const chronological = [...times.keys()].sort((a, b) => times.get(a)! - times.get(b)! || a.localeCompare(b));
    const order: string[] = [];
    const remaining = new Set(chronological);
    while (remaining.size) {
        let next: string | undefined;
        for (const id of remaining) {
            if ([...predecessors.get(id)!].every(p => !remaining.has(p))) { next = id; break; }
        }
        if (!next) { order.push(...remaining); break; }
        order.push(next);
        remaining.delete(next);
    }
    const latest = order[order.length - 1] ?? '';
    const byRound = new Map([...receipts].map(([round, blocks]) =>
        [round, new Map([...blocks].map(([block, edits]) => [block, paragraphChanges(edits)]))]));
    return {latest, order, byRound};
}
