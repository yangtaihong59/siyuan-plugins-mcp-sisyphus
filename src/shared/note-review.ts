import { isRecord } from './record';

export const REVIEW_PREFIX = 'custom-sisyphus-review-';
export const REVIEW_ID = /^\d{14}-[a-z0-9]{7}$/;

interface TextAnchor {
    paragraph: string;
    start: number;
    quote: string;
}
export interface ReviewSegment extends TextAnchor {
    blockID: string;
    cell?: number;
    title?: boolean;
}
export interface ReviewAnchor extends TextAnchor {
    segments?: ReviewSegment[];
}

// A structured selection has one thread, with separate UTF-16 offsets for
// each block/cell. Never treat the joined display quote as a writable block.
export function joinedReviewAnchor(segments: ReviewSegment[]): ReviewAnchor {
    const quote = segments.map(s => s.quote).join('\n');
    return {paragraph: quote, start: 0, quote, segments};
}
export interface ReviewTurn extends ReviewAnchor {
    comment: string;
    formatted?: boolean;
    originalComment?: string;
    round?: string;
    submittedAt?: number;
    reply?: string;
    model?: string;
    applied?: ReviewAnchor & { replacement: string };
}
export interface ReviewThread {
    id: string;
    blockID: string;
    state: 'draft' | 'pending' | 'answered' | 'accepted' | 'withdrawn';
    turns: ReviewTurn[];
}

function validTextAnchor(value: unknown): value is TextAnchor {
    if (!isRecord(value) || typeof value.paragraph !== 'string' || typeof value.quote !== 'string'
        || !value.quote || !Number.isInteger(value.start) || Number(value.start) < 0) return false;
    return value.paragraph.slice(Number(value.start), Number(value.start) + value.quote.length) === value.quote;
}

export function validAnchor(value: unknown): value is ReviewAnchor {
    if (!validTextAnchor(value)) return false;
    const {segments} = value as ReviewAnchor;
    return segments === undefined || (Array.isArray(segments) && segments.length > 0
        && segments.every(s => validTextAnchor(s) && typeof s.blockID === 'string' && REVIEW_ID.test(s.blockID)
            && (s.cell === undefined || (Number.isSafeInteger(s.cell) && s.cell >= 0))
            && (s.title === undefined || s.title === true))
        && value.start === 0 && value.paragraph === value.quote && value.quote === joinedReviewAnchor(segments).quote);
}

export function readReviewThreads(attrs: Record<string, string>): ReviewThread[] {
    const threads: ReviewThread[] = [];
    for (const [key, raw] of Object.entries(attrs)) {
        if (!key.startsWith(REVIEW_PREFIX)) continue;
        const thread = JSON.parse(decodeURIComponent(raw)) as ReviewThread;
        if (!thread || !REVIEW_ID.test(thread.id) || key !== REVIEW_PREFIX + thread.id || !REVIEW_ID.test(thread.blockID)
            || !['draft', 'pending', 'answered', 'accepted', 'withdrawn'].includes(thread.state)
            || !Array.isArray(thread.turns) || !thread.turns.length
            || !thread.turns.every(t => validAnchor(t) && typeof t.comment === 'string'
                && (!t.segments || (t.segments[0].blockID === thread.blockID && !t.applied))
                && (t.formatted === undefined || typeof t.formatted === 'boolean')
                && (t.originalComment === undefined || typeof t.originalComment === 'string')
                && (t.reply === undefined || typeof t.reply === 'string')
                && (t.model === undefined || typeof t.model === 'string')
                && (t.submittedAt === undefined || (Number.isSafeInteger(t.submittedAt) && t.submittedAt >= 0))
                && (t.round === undefined || REVIEW_ID.test(t.round))
                && (!t.applied || (validAnchor(t.applied) && typeof t.applied.replacement === 'string')))) {
            throw new Error('Invalid stored note review: ' + key);
        }
        threads.push(thread);
    }
    return threads.sort((a, b) => a.id.localeCompare(b.id));
}

export function reviewAttrs(threads: ReviewThread[]): Record<string, string> {
    return Object.fromEntries(threads.map(t => [REVIEW_PREFIX + t.id, encodeURIComponent(JSON.stringify(t))]));
}

export function replacedParagraph(anchor: ReviewAnchor, replacement: string): string {
    return anchor.paragraph.slice(0, anchor.start) + replacement + anchor.paragraph.slice(anchor.start + anchor.quote.length);
}

export function displayedReviewAnchor(turn: ReviewTurn): ReviewAnchor {
    const edit = turn.applied;
    return edit ? { paragraph: replacedParagraph(edit, edit.replacement), start: edit.start, quote: edit.replacement } : turn;
}

// Rebase only through recorded, disjoint review edits on this paragraph. A manual edit,
// overlapping review or ambiguous edit history requires the author to select the text again.
export function locateReviewAnchor(thread: ReviewThread, text: string, threads: ReviewThread[], anchor: ReviewAnchor = thread.turns[thread.turns.length - 1]): ReviewAnchor {
    if (anchor.segments) throw new Error('review_anchor_changed');
    const edits = threads.filter(t => t.blockID === thread.blockID).flatMap(t => t.turns.flatMap(turn => turn.applied ? [turn.applied] : []));
    const seen = new Set<string>();
    while (anchor.paragraph !== text && !seen.has(anchor.paragraph)) {
        seen.add(anchor.paragraph);
        const candidates = edits.filter(e => e.paragraph === anchor.paragraph && e.quote !== e.replacement);
        if (candidates.length !== 1) break;
        const edit = candidates[0];
        let start = anchor.start;
        if (edit.start + edit.quote.length <= start) start += edit.replacement.length - edit.quote.length;
        else if (edit.start < start + anchor.quote.length) break;
        anchor = { paragraph: replacedParagraph(edit, edit.replacement), start, quote: anchor.quote };
    }
    if (anchor.paragraph !== text || !validAnchor(anchor)) throw new Error('review_anchor_changed');
    return { paragraph: text, start: anchor.start, quote: anchor.quote };
}

// Show the unchanged edges around the exact range the agent replaced; operate on
// code points so an emoji cannot be split into two broken UTF-16 halves.
export function reviewDiff(before: string, after: string) {
    const a = Array.from(before), b = Array.from(after);
    let left = 0, right = 0;
    while (left < Math.min(a.length, b.length) && a[left] === b[left]) left++;
    while (right < Math.min(a.length, b.length) - left && a[a.length - right - 1] === b[b.length - right - 1]) right++;
    return { prefix: a.slice(0, left).join(''), removed: a.slice(left, a.length - right).join(''),
        added: b.slice(left, b.length - right).join(''), suffix: a.slice(a.length - right).join('') };
}
