import { afterEach, describe, expect, it, vi } from 'vitest';
import { reviewRange, visibleReviewRects } from '@/ui/review/selection';

afterEach(() => { vi.unstubAllGlobals(); });

describe('review selections across inline formatting', () => {
    it('maps UTF-16 offsets across text nodes without confusing repeated words', () => {
        vi.stubGlobal('NodeFilter', {SHOW_TEXT: 4});
        const nodes = ['🌧桥墩', '桥墩', '旁测量'].map(textContent => ({textContent}));
        const paragraph = nodes.map(node => node.textContent).join('');
        const range = {setStart: vi.fn(), setEnd: vi.fn()};
        const body = {
            textContent: paragraph,
            ownerDocument: {
                createRange: () => range,
                createTreeWalker: () => {
                    const iterator = nodes.values();
                    return {nextNode: () => iterator.next().value};
                },
            },
        } as unknown as HTMLElement;
        const anchor = {paragraph, start: 4, quote: '桥墩旁'};
        expect(reviewRange(body, anchor)).toBe(range);
        expect(range.setStart).toHaveBeenCalledWith(nodes[1], 0);
        expect(range.setEnd).toHaveBeenCalledWith(nodes[2], 1);
        expect(reviewRange(body, {...anchor, start: 2})).toBeNull();
        expect(reviewRange(body, {...anchor, paragraph: paragraph + '。'})).toBeNull();
    });

    it('paints duplicate inline boxes only once and keeps wrapped lines separate', () => {
        vi.stubGlobal('innerWidth', 500);
        vi.stubGlobal('innerHeight', 300);
        const viewport = {getBoundingClientRect: () => ({left: 10, top: 0, right: 420, bottom: 240})} as Element;
        const bold = {left: 120, right: 195, top: 15, bottom: 35};
        const second = {left: 10, right: 82, top: 42, bottom: 62};
        const range = {getClientRects: () => [
            {...bold, left: 92, right: 120}, bold, {...bold}, {...bold, left: 195, right: 430}, second,
        ]} as unknown as Range;
        expect(visibleReviewRects(range, viewport)).toEqual([{...bold, left: 92, right: 420}, second]);
    });
});
