import { getBlockDOM } from '../../api/block';
import { getDoc } from '../../api/document';
import { REVIEW_ID } from '../../shared/note-review';
import { isRecord } from '../../shared/record';
import { rendererClient } from '../plugin/renderer-client';
import { loadReadingMarks, readingKey, type ReadingParagraph, type ReadingStorage } from './reading-progress';

// Parse in an inert fragment. Embedded query results are not part of this
// document, and block controls and attributes are not paragraph text.
function fragment(html: string) {
    const template = document.createElement('template');
    template.innerHTML = html;
    return template.content;
}

const paragraph = '[data-type="NodeParagraph"][data-node-id]:not([data-type="NodeBlockQueryEmbed"] *)';

function bodyText(block: Element | null) {
    return block?.querySelector(':scope > [contenteditable]:not(.protyle-attr)')?.textContent ?? undefined;
}

export function readerKey(doc: string) {
    return readingKey(doc, (window as any).siyuan?.user?.userId);
}

// In the annotation tab, only inspect already mounted paragraphs. The full
// document and its progress totals are requested when the reader opens.
export function watchReadingHint(storage: ReadingStorage, doc: string, editor: HTMLElement, show: (changed: boolean) => void) {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    let observer: MutationObserver;
    void loadReadingMarks(storage, readerKey(doc)).then(marks => {
        if (stopped || !Object.keys(marks).length) return;
        function inspect() {
            for (const block of editor.querySelectorAll<HTMLElement>(paragraph)) {
                const before = marks[block.dataset.nodeId];
                if (before === undefined) continue;
                const current = bodyText(block);
                if (current?.trim() && current !== before) { show(true); return; }
            }
            show(false);
        }
        inspect();
        observer = new MutationObserver(() => {
            clearTimeout(timer);
            timer = setTimeout(inspect, 500);
        });
        observer.observe(editor, {subtree: true, characterData: true, childList: true});
    }).catch(() => { /* The reader shows the full load error when opened. */ });
    return () => {
        stopped = true;
        observer?.disconnect();
        clearTimeout(timer);
    };
}

export async function readingDocument(doc: string) {
    const data = await getDoc(rendererClient, doc, 0, 4096);
    if (!isRecord(data) || data.rootID !== doc || typeof data.content !== 'string') throw new Error('invalid_reading_document');
    const source = fragment(data.content);
    const paragraphs: ReadingParagraph[] = [];
    for (const block of source.querySelectorAll<HTMLElement>(paragraph)) {
        const id = block.dataset.nodeId;
        const text = bodyText(block);
        if (REVIEW_ID.test(id) && text?.trim()) paragraphs.push({id, text});
    }
    return {paragraphs, partial: Number(data.blockCount) > source.childElementCount};
}

export async function confirmedText(editor: HTMLElement, id: string) {
    const {dom} = await getBlockDOM(rendererClient, id);
    const block = fragment(dom).firstElementChild;
    if (!block?.matches(paragraph) || block.getAttribute('data-node-id') !== id) return;
    const text = bodyText(block);
    const live = editor?.querySelector(`${paragraph}[data-node-id="${id}"]`);
    // A keystroke may be visible before the editor flushes its transaction.
    if (live && bodyText(live) !== text) return;
    return text;
}
