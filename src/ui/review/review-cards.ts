import type { ReviewThread, ReviewTurn } from '../../shared/note-review';

export type CardFilter = 'all' | 'changed' | 'draft' | 'pending' | 'answered' | 'accepted' | 'withdrawn';

export function hasReviewEdit(turn: ReviewTurn) {
    return !!turn.applied && turn.applied.quote !== turn.applied.replacement;
}

// Preserve the original turn index for jumps, highlights, and follow-ups even
// when the selected round or the changes filter hides the newest turn.
export function reviewCards(threads: ReviewThread[], round: string, filter: CardFilter = 'all') {
    return threads.flatMap((thread, colorIndex) => {
        const turns = thread.turns.map((turn, index) => ({turn, index}))
            .filter(({turn}) => (!round || turn.round === round) && (filter !== 'changed' || hasReviewEdit(turn)));
        if (!turns.length) return [];
        const last = turns[turns.length - 1].index;
        const state = last === thread.turns.length - 1 ? thread.state : 'history';
        if (filter !== 'all' && filter !== 'changed' && filter !== state) return [];
        return [{thread, colorIndex, turns, last, state}];
    });
}

export type ReviewCard = ReturnType<typeof reviewCards>[number];

export function adjacentCard(ids: string[], current: string, direction: number) {
    if (!ids.length) return '';
    const index = ids.indexOf(current);
    if (index === -1) return direction > 0 ? ids[0] : ids[ids.length - 1];
    return ids[(index + direction + ids.length) % ids.length];
}
