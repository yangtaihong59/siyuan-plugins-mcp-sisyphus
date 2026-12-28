import { placeReviewButton } from './button-placement';
import { getAllEditor } from 'siyuan';
import { captureReviewSelection, visibleReviewRects, type ReviewSelection } from './selection';

export function selectedReviewText() {
    const selection = document.getSelection();
    if (!selection?.rangeCount || selection.isCollapsed) return null;
    return reviewSelectionAt(selection.getRangeAt(0));
}

export function reviewSelectionAt(range: Range) {
    if (!range || range.collapsed) return null;
    const parent = range.startContainer.nodeType === Node.ELEMENT_NODE ? range.startContainer as Element : range.startContainer.parentElement;
    const wysiwyg = parent?.closest('.protyle-wysiwyg');
    if (!wysiwyg) return null;
    // Title and table selections live in a nested lightweight editor. They
    // share the outer document, scroll viewport, toolbar and review margin.
    const fragment = wysiwyg.closest('.protyle-lite-fragment');
    const viewport = (fragment?.parentElement ?? wysiwyg).closest('.protyle-content');
    const owner = getAllEditor().find(e => e.protyle?.wysiwyg?.element?.closest('.protyle-content') === viewport);
    if (!owner?.protyle.block?.rootID || !viewport) return null;
    const doc = owner.protyle.block.rootID;
    const captured = captureReviewSelection(range, doc);
    if (!captured) return null;
    return { ...captured, doc, editor: owner.protyle.wysiwyg.element, viewport, toolbar: owner.protyle.toolbar };
}

export function installReviewButton(label: string, open: (doc: string, anchor: ReviewSelection, editor: HTMLElement) => void) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'sisyphus-review-quick';
    button.textContent = label;
    button.hidden = true;
    document.body.append(button);
    let frame = 0, dragging = false;
    // SiYuan disposes its temporary cell editor as soon as pointerdown
    // leaves the cell. Keep the selection that actually positioned the button.
    let presented: ReturnType<typeof selectedReviewText> = null;
    let pressing = false;
    let labelDrag: {element: Element; x: number; y: number} | null = null;
    const controller = new AbortController();
    const options = {capture: true, signal: controller.signal};
    let watched: Element[] = [];
    const mutation = new MutationObserver(schedule);
    const resize = new ResizeObserver(schedule);
    function watch(elements: Element[]) {
        if (elements.length === watched.length && elements.every((el, i) => el === watched[i])) return;
        watched = elements;
        mutation.disconnect();
        resize.disconnect();
        for (const el of elements) {
            mutation.observe(el, {attributes: true, attributeFilter: ['class', 'style', 'hidden']});
            resize.observe(el);
        }
    }
    function update() {
        frame = 0;
        if (pressing) return;
        const sel = dragging ? null : selectedReviewText();
        presented = null;
        const lines = sel ? sel.ranges.flatMap(range => visibleReviewRects(range, sel.viewport)) : [];
        const elements: Element[] = sel ? [sel.toolbar?.element, sel.toolbar?.subElement].filter(Boolean) : [];
        const menu = sel && document.getElementById('commonMenu');
        watch(menu ? [...elements, menu] : elements);
        if (!lines.length || menu?.querySelector(':scope:not(.fn__none) .b3-menu__items:not(:empty)')?.getClientRects().length) {
            button.hidden = true;
            return;
        }
        button.hidden = false;
        const clip = sel.viewport.getBoundingClientRect();
        const bounds = {left: Math.max(clip.left, 0) + 4, right: Math.min(clip.right, innerWidth) - 4,
            top: Math.max(clip.top, 0) + 4, bottom: Math.min(clip.bottom, innerHeight) - 4};
        const bars = elements.flatMap(el => Array.from(el.getClientRects())).filter(r => r.width && r.height);
        const pos = placeReviewButton(lines, bars, bounds, button.offsetWidth, button.offsetHeight);
        if (!pos) { button.hidden = true; return; }
        presented = sel;
        button.style.left = pos.left + 'px';
        button.style.top = pos.top + 'px';
    }
    function schedule() { if (!frame) frame = requestAnimationFrame(update); }
    function hide() { cancelAnimationFrame(frame); frame = 0; presented = null; pressing = false; button.hidden = true; watch([]); }
    function release(event: MouseEvent) {
        dragging = false;
        pressing = false;
        if (event.button === 0 && event.target !== button) schedule();
    }
    function cancel() { dragging = false; labelDrag = null; hide(); }
    document.addEventListener('pointerdown', e => {
        const label = (e.target as Element).closest?.('.katex-html, .protyle-image-caption');
        labelDrag = e.button === 0 && label ? {element: label, x: e.clientX, y: e.clientY} : null;
        if (e.target === button) { pressing = true; return; }
        dragging = e.button === 0;
        hide();
    }, options);
    window.addEventListener('click', e => {
        const start = labelDrag;
        labelDrag = null;
        // A real drag must not open the formula/caption editor, which would
        // replace the selection. A plain click still performs SiYuan's action.
        if (!start || !start.element.contains(e.target as Node) || Math.hypot(e.clientX - start.x, e.clientY - start.y) < 3
            || !selectedReviewText()) return;
        e.preventDefault();
        e.stopPropagation();
        schedule();
    }, options);
    window.addEventListener('pointerup', release, options);
    window.addEventListener('mouseup', release, options);
    window.addEventListener('pointercancel', cancel, options);
    document.addEventListener('selectionchange', schedule, options);
    document.addEventListener('scroll', schedule, options);
    window.addEventListener('resize', schedule, options);
    // Capturing blur also receives focus changes inside Protyle. Those must
    // not cancel the frame queued by the final selectionchange/mouseup.
    window.addEventListener('blur', cancel, {signal: controller.signal});
    document.addEventListener('contextmenu', cancel, options);
    document.addEventListener('keydown', e => { if (e.key === 'Escape') hide(); }, options);
    button.addEventListener('mousedown', e => e.preventDefault());
    button.addEventListener('click', e => {
        e.stopPropagation();
        const sel = presented;
        if (sel?.editor.isConnected) open(sel.doc, sel.anchor, sel.editor);
        hide();
    });
    return () => { controller.abort(); hide(); button.remove(); };
}
