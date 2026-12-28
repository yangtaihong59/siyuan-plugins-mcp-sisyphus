import { displayedReviewAnchor, locateReviewAnchor, type ReviewThread } from '../../shared/note-review';
import { cardMargins, compareQuoteEndpoints, connectorPaths, type Connector, type QuoteEndpoint } from './connection-layout';
import type { ReviewCard } from './review-cards';
import { reviewRange, segmentBody, visibleReviewRects, type ReviewSelection } from './selection';

interface ReviewConnections {
    highlight: boolean;
    lines: boolean;
    editor: HTMLElement | null;
    threads: ReviewThread[];
    target: ReviewSelection | null;
    followId: string;
    cards: ReviewCard[];
    activeId: string;
    comparisonId: (blockID: string) => string;
    pin: (id: string) => void;
    updateOrder: (ids: string[]) => void;
}

const ns = 'http://www.w3.org/2000/svg';
const colors = ['#ce9135', '#439bb5', '#9678c5', '#4caa88'];

export function reviewColor(index: number) {
    return colors[index % colors.length];
}

function svg<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}) {
    const element = document.createElementNS(ns, tag);
    for (const [key, value] of Object.entries(attrs)) element.setAttribute(key, String(value));
    return element;
}

type Rect = {left: number; right: number; top: number; bottom: number};
interface CardAnchor {
    card: HTMLElement;
    key: string;
    composer: boolean;
    position?: QuoteEndpoint;
    rects: Rect[];
    body?: Rect;
    endpointVisible: boolean;
    comparison?: HTMLElement;
    stale?: boolean;
}

function attachQuote(item: CardAnchor, rects: Rect[], last: DOMRect, right: boolean) {
    item.position = {x: right ? last.right : last.left, y: last.bottom};
    item.rects = rects;
    // Wrapped text can be visible while the attachment point is offscreen.
    const end = rects[rects.length - 1];
    item.endpointVisible = !!end && end.bottom === last.bottom && (right ? end.right === last.right : end.left === last.left);
}

function locateCard(card: HTMLElement, thread: ReviewThread | undefined, state: ReviewConnections,
    viewport: Element, right: boolean): CardAnchor {
    const key = card.dataset.reviewAnchor;
    const composer = key === 'composer';
    const item: CardAnchor = {card, key, composer, rects: [], endpointVisible: false};
    const id = composer ? state.target?.blockID : thread?.blockID;
    if (!id) return item;
    let anchor = composer ? state.target : displayedReviewAnchor(thread.turns[Number(card.dataset.reviewTurn)]);
    const suppressed = !composer && (thread.state === 'withdrawn' || (state.target && state.followId === key));
    if (anchor?.segments) {
        const rects: Rect[] = [];
        let last: DOMRect;
        for (const segment of anchor.segments) {
            const body = segmentBody(state.editor, segment);
            if (!body?.getClientRects().length || getComputedStyle(body).visibility === 'hidden') return item;
            const range = reviewRange(body, segment);
            if (!range) { item.stale = !composer; return item; }
            const lines = range.getClientRects();
            last = lines[lines.length - 1];
            item.body = body.getBoundingClientRect();
            if (!suppressed) rects.push(...visibleReviewRects(range, viewport));
        }
        if (last) attachQuote(item, rects, last, right);
        return item;
    }
    const body = state.editor.querySelector<HTMLElement>(
        `[data-node-id="${id}"][data-type="NodeParagraph"]:not([data-type="NodeBlockQueryEmbed"] *) > [contenteditable]`);
    if (!body?.getClientRects().length) return item;
    item.body = body.getBoundingClientRect();
    item.position = {y: item.body.top, x: right ? item.body.right : item.body.left};
    const hidden = getComputedStyle(body).visibility === 'hidden';
    if (!composer && hidden) {
        const comparison = document.getElementById(state.comparisonId(id));
        if (!comparison || comparison.hidden) return item;
        const parts = Array.from(comparison.querySelectorAll(`[data-review-thread="${key}"]`));
        const lines = parts[parts.length - 1]?.getClientRects();
        const last = lines?.[lines.length - 1];
        if (!last) return item;
        item.comparison = comparison;
        attachQuote(item, parts.flatMap(part => visibleReviewRects(part, viewport)), last, right);
        return item;
    }
    if (!anchor?.quote) return item;
    if (!composer && anchor.paragraph !== body.textContent) {
        try { anchor = locateReviewAnchor(thread, body.textContent ?? '', state.threads, anchor); }
        catch { item.stale = true; return item; }
    }
    const range = reviewRange(body, anchor);
    if (!range) { item.stale = !composer; return item; }
    const lines = range.getClientRects();
    const last = lines[lines.length - 1];
    if (!last) return item;
    attachQuote(item, suppressed || hidden ? [] : visibleReviewRects(range, viewport), last, right);
    return item;
}

function paintQuote(group: SVGGElement, rects: Rect[], active: boolean) {
    for (const r of rects) {
        group.append(svg('rect', {x: r.left, y: r.top, width: r.right - r.left, height: r.bottom - r.top,
            rx: 2, fill: 'currentColor', 'fill-opacity': active ? 0.22 : 0.15}));
        group.append(svg('path', {d: `M ${r.left} ${r.bottom} H ${r.right}`, stroke: 'currentColor', 'stroke-width': 1.5}));
    }
}

interface PaintedConnector extends Connector {
    group: SVGGElement;
    active: boolean;
}

function paintConnectors(links: PaintedConnector[], right: boolean) {
    return connectorPaths(links, right).map((d, index) => {
        const {source, dest, group, active} = links[index];
        group.append(svg('path', {class: 'sisyphus-review-connector', d, fill: 'none', stroke: 'currentColor',
            'stroke-opacity': active ? 0.94 : 0.32, 'stroke-width': active ? 1.5 : 1}));
        for (const point of [source, dest]) group.append(svg('circle', {cx: point.x, cy: point.y,
            r: active ? 2.5 : 1.7, fill: 'currentColor', 'fill-opacity': active ? 1 : 0.58}));
        // Test a wider stroke explicitly. The SVG stays transparent to editor clicks and drags.
        const hit = svg('path', {d, fill: 'none', stroke: 'transparent', 'stroke-width': 8});
        group.append(hit);
        return {hit, key: group.dataset.reviewLink};
    });
}

export function reviewConnections(panel: HTMLElement, initial: ReviewConnections) {
    let mounted: ReturnType<typeof mountConnections> | undefined;
    function update(next: ReviewConnections) {
        if (next.highlight) {
            if (mounted) mounted.update(next);
            else mounted = mountConnections(panel, next);
        } else {
            if (mounted) {
                mounted.destroy();
                mounted = undefined;
                panel.scrollTop = 0;
                for (const card of panel.querySelectorAll<HTMLElement>('[data-review-anchor]')) {
                    card.style.removeProperty('order');
                    card.style.removeProperty('margin-top');
                    card.removeAttribute('data-stale');
                    card.removeAttribute('data-hovered');
                }
            }
            next.updateOrder(next.cards.map(c => c.thread.id));
        }
    }
    update(initial);
    return {update, destroy: () => mounted?.destroy()};
}

function mountConnections(panel: HTMLElement, state: ReviewConnections) {
    const overlay = svg('svg', {'aria-hidden': 'true', class: 'sisyphus-review-links'});
    // SiYuan manages its icon sprites among body-level SVG elements.
    const host = document.createElement('div');
    host.append(overlay);
    document.body.append(host);
    let frame = 0;
    let lastScroll = -1;
    let side = false;
    let reveal = state.target ? 'composer' : state.activeId;
    let hover = '';
    let hits: CardAnchor[] = [];
    let lineHits: ReturnType<typeof paintConnectors> = [];
    let order: string[] = [];
    const changes = new MutationObserver(schedule);
    const size = new ResizeObserver(schedule);
    const cards = new Set<HTMLElement>();
    function observe() {
        lastScroll = -1;
        changes.disconnect();
        size.disconnect();
        cards.clear();
        size.observe(panel);
        if (state.editor) {
            changes.observe(state.editor, {subtree: true, childList: true, characterData: true});
            size.observe(state.editor);
            const viewport = state.editor.closest('.protyle-content');
            if (viewport) size.observe(viewport);
            const title = viewport?.querySelector('.protyle-title');
            if (title) changes.observe(title, {subtree: true, childList: true, characterData: true});
        }
    }
    function schedule() { if (!frame) frame = requestAnimationFrame(draw); }
    // Keep the overlay transparent to pointer input. Native selection, drag
    // and the editor caret still work on top of a highlighted phrase.
    function atQuote(event: MouseEvent) {
        const target = event.target;
        if (!(target instanceof Node)) return [];
        const onEditor = state.editor?.closest('.protyle-content')?.contains(target);
        return hits.filter(item => (onEditor || item.comparison?.contains(target)) && item.rects.some(r =>
            event.clientX >= r.left && event.clientX <= r.right && event.clientY >= r.top && event.clientY <= r.bottom));
    }
    function highlight(id: string) {
        if (id === hover) return;
        hover = id;
        schedule();
    }
    function onEditorClick(event: MouseEvent) {
        if (event.defaultPrevented || event.button || event.detail > 1 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey
            || !document.getSelection()?.isCollapsed || !(event.target instanceof Node)) return;
        const found = atQuote(event).filter(item => !item.composer);
        if (!found.length) {
            if (state.editor?.contains(event.target)) state.pin('');
            return;
        }
        const current = found.findIndex(item => item.key === state.activeId);
        reveal = found[(current + 1) % found.length].key;
        state.pin(reveal);
        schedule();
    }
    function syncOrder(ids: string[]) {
        if (ids.length !== order.length || ids.some((id, i) => id !== order[i])) {
            order = ids;
            state.updateOrder(ids);
        }
    }
    function draw() {
        frame = 0;
        const fragment = document.createDocumentFragment();
        const {editor, threads} = state;
        const viewport = editor?.closest<HTMLElement>('.protyle-content');
        hits = [];
        lineHits = [];
        const present = new Set(panel.querySelectorAll<HTMLElement>('[data-review-anchor]'));
        for (const card of cards) if (!present.has(card)) { size.unobserve(card); cards.delete(card); }
        for (const card of present) if (!cards.has(card)) { size.observe(card); cards.add(card); }
        if (viewport && panel.getClientRects().length && editor.getClientRects().length) {
            const dock = panel.getBoundingClientRect();
            const byId = new Map(threads.map(t => [t.id, t]));
            const clip = viewport.getBoundingClientRect();
            side = !!panel.closest('[data-sisyphus-review="side"]');
            const scroll = side ? viewport.scrollTop : 0;
            const travel = side ? viewport.scrollHeight - viewport.clientHeight : 0;
            const right = dock.left + dock.width / 2 >= clip.left + clip.width / 2;
            const items = Array.from(present, card => locateCard(card, byId.get(card.dataset.reviewAnchor), state, viewport, right));
            items.sort((a,b) => a.position && b.position ? compareQuoteEndpoints(a.position, b.position, right)
                : Number(!!b.position) - Number(!!a.position));
            hits = items.filter(item => item.rects.length);
            syncOrder(items.filter(item => !item.composer).map(item => item.key));
            // Keep the button under the pointer during an in-place comparison.
            const fixed = panel.querySelector('.compare-link:hover');
            const gap = parseFloat(getComputedStyle(panel).rowGap) || 0;
            const layout = items.map(({card, position, composer}) => {
                const box = card.getBoundingClientRect();
                const quote = card.querySelector(composer ? 'blockquote' : '.turn:last-child blockquote')?.getBoundingClientRect();
                const offset = quote ? quote.top - box.top + Math.min(quote.height / 2, 12) : 18;
                return {height: box.height, top: side && position ? position.y - dock.top - offset - 3 + scroll : 0, offset};
            });
            const pinned = items.findIndex(i => state.target ? i.composer : i.key === state.activeId);
            const margins = cardMargins(layout, dock.height + travel - 21, gap, pinned);
            // CSS ordering keeps the live textarea mounted, including its caret and IME session.
            for (const [index, {card, key, stale}] of items.entries()) {
                if (card.style.order !== String(index)) card.style.order = String(index);
                card.toggleAttribute('data-stale', !!stale);
                card.toggleAttribute('data-hovered', key === hover);
                if (!fixed || !side) card.style.marginTop = margins[index] + 'px';
            }
            const used = layout.reduce((sum, card, i) => sum + card.height + margins[i] + (i ? gap : 0), 3);
            panel.classList.toggle('paired', side && !!items.length);
            panel.style.setProperty('--review-tail', Math.max(0, dock.height + travel - used - 18) + 'px');
            if (lastScroll !== scroll) {
                panel.scrollTop = scroll;
                lastScroll = scroll;
            }
            const focused = items.find(i => i.key === reveal);
            if (focused && !panel.hidden) {
                const box = focused.card.getBoundingClientRect();
                if (box.top < dock.top) panel.scrollTop += box.top - dock.top;
                else if (box.bottom > dock.bottom) panel.scrollTop += Math.min(box.top - dock.top, box.bottom - dock.bottom);
                reveal = '';
            }
            const links: PaintedConnector[] = [];
            for (const [index, item] of items.entries()) {
                if (!item.rects.length) continue;
                const {card, key} = item;
                const active = key === hover || card.matches(':hover, :focus-visible') || !!card.querySelector('button:focus-visible');
                const color = item.composer ? 'var(--b3-theme-primary)' : card.style.getPropertyValue('--review-color');
                const group = svg('g', {color, 'data-review-link': key});
                if (!item.comparison) paintQuote(group, item.rects, active || item.composer || key === state.activeId);
                fragment.append(group);
                if (!side || !state.lines || !item.endpointVisible) continue;
                const box = card.getBoundingClientRect();
                const y = box.top + layout[index].offset;
                const x = right ? box.left : box.right;
                if ((right ? x < item.position.x : x > item.position.x) || y < Math.max(0, dock.top) || y > Math.min(innerHeight, dock.bottom)) continue;
                links.push({source: item.position, textEdge: right ? item.body.right : item.body.left, dest: {x, y}, group, active});
            }
            lineHits = paintConnectors(links, right);
        } else syncOrder(state.cards.map(c => c.thread.id));
        overlay.replaceChildren(fragment);
    }
    const controller = new AbortController();
    const opts = {capture: true, signal: controller.signal};
    panel.addEventListener('wheel', event => {
        if (!side || event.ctrlKey || !event.deltaY || (event.target as Element).closest('textarea')) return;
        const viewport = state.editor?.closest<HTMLElement>('.protyle-content');
        if (!viewport) return;
        const delta = event.deltaY * (event.deltaMode === 1 ? 20 : event.deltaMode === 2 ? viewport.clientHeight : 1);
        if (delta < 0 ? viewport.scrollTop <= 0 : viewport.scrollHeight <= viewport.scrollTop + viewport.clientHeight + 1) return;
        event.preventDefault();
        viewport.scrollTop += delta;
    }, {signal: controller.signal, passive: false});
    document.addEventListener('pointermove', event => {
        if (event.buttons) { highlight(''); return; }
        if (!hits.length && !hover) return;
        const quote = atQuote(event)[0];
        highlight(quote?.key ?? lineHits.find(({hit}) => hit.isPointInStroke({x: event.clientX, y: event.clientY}))?.key ?? '');
    }, opts);
    document.addEventListener('click', onEditorClick, opts);
    window.addEventListener('blur', () => highlight(''), {signal: controller.signal});
    document.addEventListener('pointerleave', () => highlight(''), {signal: controller.signal});
    document.addEventListener('sisyphus-review-layout', schedule, opts);
    document.addEventListener('scroll', schedule, opts);
    window.addEventListener('resize', schedule, opts);
    for (const event of ['pointerover', 'pointerout', 'focusin', 'focusout']) panel.addEventListener(event, schedule, opts);
    observe();
    schedule();
    return {
        update(next: ReviewConnections) {
            const changed = next.editor !== state.editor;
            if (next.target !== state.target && next.target) reveal = 'composer';
            else if (next.activeId !== state.activeId || changed) reveal = next.activeId;
            if (changed) { hover = ''; hits = []; lineHits = []; }
            state = next;
            if (changed) observe();
            schedule();
        },
        destroy() {
            controller.abort(); changes.disconnect(); size.disconnect();
            panel.classList.remove('paired');
            panel.style.removeProperty('--review-tail');
            cancelAnimationFrame(frame); host.remove();
        },
    };
}
