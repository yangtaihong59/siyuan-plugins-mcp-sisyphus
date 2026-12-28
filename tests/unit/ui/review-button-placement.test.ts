import { describe, expect, it } from 'vitest';
import { placeReviewButton } from '@/ui/review/button-placement';

const bounds = {left: 4, top: 4, right: 420, bottom: 260};
const line = {left: 100, right: 220, top: 100, bottom: 120};
const wideBar = {left: 16, right: 408, top: 122, bottom: 152};
describe('annotation button placement', () => {
    it('prefers the end of the selection and moves when the native toolbar opens below', () => {
        expect(placeReviewButton([line], [], bounds, 50, 26)).toEqual({left: 195, top: 125});
        const pos = placeReviewButton([line], [wideBar], bounds, 50, 26);
        expect(pos).toEqual({left: 195, top: 157});
    });
    it('keeps clear of a wrapped selection, an open submenu and the viewport edge', () => {
        const lines = [line, {...line, left: 16, top: 125, bottom: 145}];
        const submenu = {left: 140, right: 420, top: 153, bottom: 258};
        const pos = placeReviewButton(lines, [wideBar, submenu], bounds, 50, 26);
        expect(pos).not.toBeNull();
        for (const r of [...lines, wideBar, submenu]) {
            expect(pos.left + 50 <= r.left - 5 || pos.left >= r.right + 5 || pos.top + 26 <= r.top - 5 || pos.top >= r.bottom + 5).toBe(true);
        }
        expect(pos.left).toBeGreaterThanOrEqual(bounds.left);
        expect(pos.top + 26).toBeLessThanOrEqual(bounds.bottom);
    });
    it('hides when no collision-free position fits', () => {
        expect(placeReviewButton([line], [bounds], bounds, 50, 26)).toBeNull();
    });
});
