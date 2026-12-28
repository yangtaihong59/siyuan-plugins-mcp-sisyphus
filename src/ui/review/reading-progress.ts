import { REVIEW_ID } from '../../shared/note-review';
import { isRecord } from '../../shared/record';

export interface ReadingParagraph { id: string; text: string }
export type ReadingMarks = Record<string, string>;
export type ReadingFilter = 'all' | 'unread' | 'changed';
export interface ReadingRow extends ReadingParagraph {
    number: number;
    before?: string;
    state: 'unread' | 'read' | 'changed';
}

// Keep the text that was actually read. Returning to it restores read status
// even if the paragraph was edited many times or moved within the document.
export function readingRows(paragraphs: ReadingParagraph[], marks: ReadingMarks): ReadingRow[] {
    return paragraphs.map(({id, text}, index) => {
        const before = marks[id];
        return {id, text, before, number: index + 1,
            state: before === undefined ? 'unread' : before === text ? 'read' : 'changed'};
    });
}

export function inReadingFilter(row: ReadingRow, filter: ReadingFilter) {
    return filter === 'all' || (filter === 'unread' ? row.state !== 'read' : row.state === 'changed');
}

// Keep the cursor in document order even when confirming a paragraph removes
// it from the filtered list. Never mark another paragraph on navigation.
export function stepReading(rows: ReadingRow[], filter: ReadingFilter, current: string, direction: 1 | -1) {
    let index = rows.findIndex(row => row.id === current);
    if (index < 0 && direction === -1) index = 0;
    for (let n = 0; n < rows.length; n++) {
        index = (index + direction + rows.length) % rows.length;
        if (inReadingFilter(rows[index], filter)) return rows[index];
    }
}

export function readingKey(doc: string, user?: string) {
    if (!REVIEW_ID.test(doc)) throw new Error('invalid_document_id');
    const reader = user ? 'user-' + encodeURIComponent(user) : 'guest';
    return 'reading-v1-' + reader + '-' + doc + '.json';
}

export interface ReadingStorage {
    loadData(name: string): Promise<unknown>;
    saveData(name: string, data: unknown): Promise<void>;
}

export async function loadReadingMarks(storage: ReadingStorage, key: string): Promise<ReadingMarks> {
    const data = await storage.loadData(key);
    if (data == null || data === '') return {};
    if (!isRecord(data) || data.version !== 1 || !isRecord(data.marks)
        || Object.entries(data.marks).some(([id, text]) => !REVIEW_ID.test(id) || typeof text !== 'string')) {
        throw new Error('invalid_reading_marks');
    }
    return data.marks as ReadingMarks;
}

export async function saveReadingMark(storage: ReadingStorage, key: string, row: ReadingRow,
    currentText: () => Promise<string | undefined>): Promise<ReadingMarks> {
    const save = async () => {
        const marks = {...await loadReadingMarks(storage, key)};
        if (!REVIEW_ID.test(row.id) || marks[row.id] !== row.before || await currentText() !== row.text) {
            throw new Error('reading_changed');
        }
        if (row.state === 'read') delete marks[row.id];
        else marks[row.id] = row.text;
        await storage.saveData(key, {version: 1, marks});
        return marks;
    };
    // Serialize read/modify/write across windows sharing a SiYuan origin.
    return globalThis.navigator?.locks ? navigator.locks.request(key, save) : save();
}
