import { describe, expect, it } from 'vitest';
import { collectReviewRounds, paragraphChanges } from '../../../src/ui/review/round-changes';
import { adjacentCard, reviewCards } from '../../../src/ui/review/review-cards';
import type { ReviewThread, ReviewTurn } from '../../../src/shared/note-review';

function edit(paragraph: string, quote: string, replacement: string) {
    return {paragraph, quote, start: paragraph.indexOf(quote), replacement};
}
const oldRound = '20261211120000-zzzzzzz';
const newRound = '20261211120000-aaaaaaa';
function turn(round: string, applied?: ReviewTurn['applied'], submittedAt?: number): ReviewTurn {
    return {paragraph: '正文', start: 0, quote: '正文', comment: '请核对', round, submittedAt, applied};
}
function thread(blockID: string, ...turns: ReviewTurn[]): ReviewThread {
    return {id: blockID, blockID, state: 'accepted', turns};
}

describe('in-place paragraph comparison', () => {
    it('keeps round history without computing any diffs when comparison is disabled', () => {
        const data = [thread('b', turn(oldRound, edit('early', 'early', 'late')), turn(newRound))];
        const {byRound, order, latest} = collectReviewRounds(data, false);
        expect(order).toEqual([oldRound, newRound]);
        expect(latest).toBe(newRound);
        expect(byRound.size).toBe(0);
        expect(collectReviewRounds(data).byRound.get(oldRound)?.has('b')).toBe(true);
    });

    it.each([
        ['傍晚六点从北门出发。', '傍晚七点从南门出发。', ['六', '北'], ['七', '南']],
        ['walked in low light', 'walking in bright light', ['walked', 'low'], ['walking', 'bright']],
    ] as const)('marks only the changed characters or words in one replacement of %s', (before, after, removed, added) => {
        const [{parts}] = paragraphChanges([edit(before, before, after)]);
        expect(parts.filter(p => p.kind === 'removed').map(p => p.text)).toEqual(removed);
        expect(parts.filter(p => p.kind === 'added').map(p => p.text)).toEqual(added);
    });

    it('falls back to common edges for long selections and preserves complete code points', () => {
        const prefix = '文'.repeat(600);
        const before = prefix + '🌕山顶北';
        const after = prefix + '🌙山顶南';
        const [{parts}] = paragraphChanges([edit(before, before, after)]);
        expect(parts.filter(p => p.kind === 'removed').map(p => p.text)).toEqual(['🌕山顶北']);
        expect(parts.filter(p => p.kind === 'added').map(p => p.text)).toEqual(['🌙山顶南']);
    });

    it('orders receipts by their text, preserving unchanged words between disjoint edits', () => {
        const before = 'A🌙B clear C bright';
        const last = edit('A夜晚B clear C bright', 'bright', 'blue');
        const first = edit(before, '🌙', '夜晚');
        const [change] = paragraphChanges([last, first]);
        expect(change.before).toBe(before);
        expect(change.after).toBe('A夜晚B clear C blue');
        expect(change.parts.filter(p => p.kind !== 'added').map(p => p.text).join('')).toBe(before);
        expect(change.parts.filter(p => p.kind !== 'removed').map(p => p.text).join('')).toBe(change.after);
        expect(change.parts).toContainEqual({kind: 'same', text: 'B clear C '});
    });

    it('rebases edits made from right to left and preserves a pure deletion', () => {
        const right = edit('01234567', '56', '');
        const left = edit('012347', '1', 'one');
        const mid = edit('0one2347', '3', 'three');
        const [change] = paragraphChanges([left, mid, right]);
        expect(change.after).toBe('0one2three47');
        expect(change.parts.filter(p => p.kind === 'removed').map(p => p.text)).toEqual(['1','3','56']);
    });

    it('keeps independent records for overlapping edits or intervening manual changes', () => {
        const first = edit('ABC', 'A', 'Alpha');
        const overlap = edit('AlphaBC', 'pha', 'ps');
        const manual = edit('Manual BC', 'C', 'D');
        for (const other of [overlap, manual]) {
            expect(paragraphChanges([first, other]).map(c => c.before)).toEqual([first.paragraph, other.paragraph]);
        }
    });

    it('clears latest markers on a reply-only or pending round and retains historical comparisons', () => {
        const changed = turn(oldRound, edit('正文', '正文', '更新'), 12);
        const rounds = collectReviewRounds([thread('one', changed), thread('two', turn(newRound, undefined, 15))]);
        expect(rounds.latest).toBe(newRound);
        expect(rounds.byRound.has(newRound)).toBe(false);
        expect([...rounds.byRound.get(oldRound)!.keys()]).toEqual(['one']);
    });

    it('links the correct card to each edited fragment of one paragraph, including a deletion', () => {
        const first = thread('p', turn(newRound, edit('abc', 'a', 'A')));
        const second = thread('p', turn(newRound, edit('Abc', 'c', '')));
        first.id = 'first';
        second.id = 'second';
        const rounds = collectReviewRounds([second, first]);
        const [change] = rounds.byRound.get(newRound)!.get('p')!;
        expect(change.parts.filter(p => p.text && p.kind !== 'same')).toEqual([
            {kind: 'removed', text: 'a', threadId: 'first'},
            {kind: 'added', text: 'A', threadId: 'first'},
            {kind: 'removed', text: 'c', threadId: 'second'},
        ]);
        expect(first.turns[0].applied).not.toHaveProperty('threadId');
    });

    it('uses turn order for older same-second submissions and ignores no-op replacements and unsubmitted drafts', () => {
        const t = thread('one', turn(oldRound, edit('正文', '正文', '新正文')), turn(newRound, edit('正文', '正文', '正文')));
        t.turns.push({...turn(''), round: undefined});
        t.state = 'draft';
        const rounds = collectReviewRounds([t]);
        expect(rounds.order).toEqual([oldRound, newRound]);
        expect(rounds.latest).toBe(newRound);
        expect([...rounds.byRound.keys()]).toEqual([oldRound]);
    });
});

describe('review navigation', () => {
    it('keeps turn and color indexes through filtering and separates history from current work', () => {
        const changing = thread('one', turn(oldRound, edit('正文','正文','新正文')), turn(newRound, edit('新正文','正文','稿件')));
        changing.turns.push({...turn(''), round: undefined});
        changing.state = 'draft';
        const all = [thread('other', turn(newRound)), changing, thread('no-op', turn(newRound, edit('正文','正文','正文')))];
        expect(reviewCards(all, newRound, 'changed')).toMatchObject([
            {colorIndex: 1, last: 1, state: 'history', turns: [{index: 1}]},
        ]);
        expect(reviewCards(all, oldRound, 'changed')).toMatchObject([{last: 0, turns: [{index: 0}]}]);
        expect(reviewCards(all, newRound, 'draft')).toEqual([]);
        expect(reviewCards(all, '', 'draft')).toMatchObject([{colorIndex: 1, last: 2}]);
        expect(reviewCards(all, newRound, 'accepted').map(c => c.thread.id)).toEqual(['other', 'no-op']);
    });

    it('steps in visual order, wraps, and handles a vanished selection', () => {
        const ids = ['c','a','b'];
        expect(adjacentCard(ids, '', 1)).toBe('c');
        expect(adjacentCard(ids, 'gone', -1)).toBe('b');
        expect(adjacentCard(ids, 'b', 1)).toBe('c');
        expect(adjacentCard(ids, 'c', -1)).toBe('b');
        expect(adjacentCard([], 'c', 1)).toBe('');
    });
});
