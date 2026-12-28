import { describe, expect, it } from 'vitest';
import { marginLayout } from '@/ui/review/margin-layout';
import { cardMargins } from '@/ui/review/connection-layout';

describe('review inside a document pane', () => {
    it('measures the individual pane and keeps a writing area at narrow widths', () => {
        expect(marginLayout(520, 700)).toEqual({mode: 'below', reserve: 301, inset: 0});
        expect(marginLayout(460, 1080).reserve).toBe(325);
        expect(marginLayout(720, 700).mode).toBe('side');
        expect(marginLayout(2000, 700)).toEqual({mode: 'side', reserve: 356, inset: 36});
        for (let width = 380; width < 1920; width++) {
            const view = marginLayout(width, 800);
            if (view.mode === 'side') {
                expect(width - view.reserve).toBeGreaterThanOrEqual(410);
                expect(view.reserve - view.inset).toBeGreaterThanOrEqual(256);
            } else expect(view.reserve).toBeLessThan(400);
        }
    });

    it('aligns a focused comment by moving its predecessors up without reordering them', () => {
        const cards = [{top: 120, height: 90}, {top: 180, height: 120}, {top: 365, height: 70}];
        expect(cardMargins(cards, 600, 10)).toEqual([120, 0, 15]);
        expect(cardMargins(cards, 600, 10, 1)).toEqual([80, 0, 55]);
        expect(cardMargins(cards, 290, 10, 1)).toEqual([0, 0, 0]);
    });

    it('keeps document positions stable when the viewport scrolls across distant quotes', () => {
        const layout = (scroll: number) => {
            const positions = [200, 250, 1400].map(y => y - scroll);
            return cardMargins(positions.map(y => ({top: y + scroll - 40, height: 130})), 2000, 10);
        };
        expect(layout(0)).toEqual([160, 0, 920]);
        expect(layout(794)).toEqual(layout(0));
    });
});
