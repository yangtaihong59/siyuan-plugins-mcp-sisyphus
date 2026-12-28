import { describe, expect, it, vi } from 'vitest';
import {
    inReadingFilter, loadReadingMarks, readingKey, readingRows, saveReadingMark, stepReading,
    type ReadingMarks,
} from '@/ui/review/reading-progress';
import { textChanges } from '@/ui/review/round-changes';

const a = '20261212091000-aaaaaaa', b = '20261212091000-bbbbbbb', c = '20261212091000-ccccccc';
const paragraphs = [{id: a, text: '河岸'}, {id: b, text: '河岸'}, {id: c, text: '日落'}];
const key = readingKey('20261212091100-aaaaaaa');

function fake(marks: ReadingMarks = {}) {
    return {
        loadData: vi.fn(async (): Promise<unknown> => ({version: 1, marks})),
        saveData: vi.fn(async (_key: string, _data: unknown) => {}),
    };
}

describe('reading progress and changes since reading', () => {
    it('keeps the last read text through multiple changes and recognizes a reversion', () => {
        const marks = {[a]: '湖岸', [c]: '日落'};
        const rows = readingRows(paragraphs, marks);
        expect(rows.map(r => r.state)).toEqual(['changed', 'unread', 'read']);
        expect(rows.filter(r => inReadingFilter(r, 'unread')).map(r => r.id)).toEqual([a,b]);
        expect(rows.filter(r => inReadingFilter(r, 'changed')).map(r => r.id)).toEqual([a]);
        expect(readingRows([{id: a, text: '海岸'}], marks)[0].before).toBe('湖岸');
        expect(readingRows([{id: a, text: '湖岸'}], marks)[0].state).toBe('read');
        expect(readingRows([paragraphs[2], paragraphs[1]], marks).map(r => r.state)).toEqual(['read','unread']);
    });

    it('wraps in both directions, including from a paragraph that just left the filter', () => {
        const rows = readingRows(paragraphs, {[a]: '山顶', [b]: '河岸', [c]: '日出'});
        expect(stepReading(rows, 'changed', '', 1)?.id).toBe(a);
        expect(stepReading(rows, 'changed', '', -1)?.id).toBe(c);
        expect(stepReading(rows, 'changed', b, 1)?.id).toBe(c);
        expect(stepReading(rows, 'changed', c, 1)?.id).toBe(a);
        expect(stepReading(rows, 'unread', a, -1)?.id).toBe(c);
        expect(stepReading(readingRows(paragraphs, {}), 'changed', '', 1)).toBeUndefined();
        expect(stepReading([], 'all', '', 1)).toBeUndefined();
    });

    it('scopes reading records by document and account and rejects invalid document IDs', () => {
        expect(new Set([readingKey(a),readingKey(b),readingKey(a, 'guest'),readingKey(a, 'one')]).size).toBe(4);
        expect(readingKey(a, '../a/b')).not.toContain('/');
        expect(() => readingKey('../bad')).toThrow();
    });

    it('confirms only the selected paragraph and merges another window’s unrelated marks', async () => {
        const rows = readingRows(paragraphs, {[a]: '湖岸', [c]: '早晨'});
        const storage = fake({[a]: '湖岸', [b]: '河岸', [c]: '早晨'});
        const marks = await saveReadingMark(storage, key, rows[0], async () => '河岸');
        expect(marks).toEqual({[a]: '河岸', [b]: '河岸', [c]: '早晨'});
        expect(storage.saveData).toHaveBeenCalledWith(key, {version: 1, marks});
        expect(readingRows(paragraphs, marks).map(r => r.state)).toEqual(['read', 'read', 'changed']);
    });

    it('stores the read version on first confirmation and removes it on unmark', async () => {
        const initial = fake();
        initial.loadData.mockResolvedValueOnce(undefined);
        const marks = await saveReadingMark(initial, key, readingRows(paragraphs, {})[0], async () => '河岸');
        expect(marks).toEqual({[a]: '河岸'});
        const next = await saveReadingMark(fake(marks), key, readingRows(paragraphs, marks)[0], async () => '河岸');
        expect(next).toEqual({});
    });

    it('leaves the baseline untouched for edits, deleted blocks and another window’s confirmation', async () => {
        const row = readingRows(paragraphs, {[a]: '湖岸'})[0];
        for (const current of ['已变化', undefined]) {
            const storage = fake({[a]: '湖岸'});
            await expect(saveReadingMark(storage, key, row, async () => current)).rejects.toThrow('reading_changed');
            expect(storage.saveData).not.toHaveBeenCalled();
        }
        const other = fake({[a]: '河岸'});
        await expect(saveReadingMark(other, key, row, async () => '河岸')).rejects.toThrow('reading_changed');
        expect(other.saveData).not.toHaveBeenCalled();
    });

    it('never treats corrupt or future records as empty progress', async () => {
        const storage = fake();
        for (const data of [{version: 2, marks: {}}, {version: 1, marks: {[a]: 4}}, {version: 1, marks: {bad: 'x'}}, 'invalid']) {
            storage.loadData.mockResolvedValueOnce(data);
            await expect(loadReadingMarks(storage, key)).rejects.toThrow('invalid_reading_marks');
        }
    });

    it('shows the changes since reading independently of annotation receipts', () => {
        const parts = textChanges('在北侧取了两份水样。', '在南侧取了三份水样。');
        expect(parts.filter(p => p.kind === 'removed').map(p => p.text)).toEqual(['北','两']);
        expect(parts.filter(p => p.kind === 'added').map(p => p.text)).toEqual(['南','三']);
        expect(parts.every(p => !p.threadId)).toBe(true);
    });
});
