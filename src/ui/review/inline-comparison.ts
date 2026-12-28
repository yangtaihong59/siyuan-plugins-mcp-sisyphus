import { writable } from 'svelte/store';
import { comparisonToggle } from './comparison-toggle';
import { textChanges, type ParagraphChange, type ReviewRounds } from './round-changes';
import type { ReadingRow } from './reading-progress';

interface ReadingView {
    remind: boolean;
    changed: Map<string, ReadingRow>;
    confirm: (row: ReadingRow) => void;
    select: (id: string) => void;
    handleKey: (event: KeyboardEvent) => void;
}

let scopeId = 0;
const markerSpace = 28;
interface Row {
    button: HTMLButtonElement;
    toggle: ReturnType<typeof comparisonToggle>;
    expanded?: boolean;
    text: HTMLElement;
    changes?: ParagraphChange[];
    historical?: boolean;
    recorded?: boolean;
    reading?: boolean;
}

// Paint in a separate layer. Only stylesheet layout rules affect Protyle;
// comparison text and controls never become part of a block's editable DOM.
export class InlineComparison {
    private readonly scope = String(++scopeId);
    private readonly style = document.createElement('style');
    private readonly layer = document.createElement('div');
    private readonly rows = new Map<string, Row>();
    private readonly open = new Map<string, string>();
    readonly expandedRounds = writable<ReadonlyMap<string, string>>(new Map());
    private readonly inspected = new Map<string, string>();
    private rounds: ReviewRounds = {latest: '', order: [], byRound: new Map()};
    private reading?: ReadingView;
    private filter = '';
    private get markerRound() { return this.filter || this.rounds.latest; }
    private editor: HTMLElement | null = null;
    private viewport: HTMLElement | null = null;
    private frame = 0;
    private disposed = false;
    private readonly events = new AbortController();
    private readonly resize = new ResizeObserver(() => this.schedule());
    private readonly mutations = new MutationObserver(() => this.schedule());

    constructor(private readonly labels: Record<string,string>) {
        this.layer.className = 'sisyphus-round-changes';
        document.head.append(this.style);
        document.body.append(this.layer);
        const options = {signal: this.events.signal, capture: true};
        document.addEventListener('scroll', this.schedule, options);
        window.addEventListener('resize', this.schedule, options);
        document.addEventListener('focusin', this.resumeEditing, options);
        document.addEventListener('pointerdown', this.resumeEditing, options);
        this.layer.addEventListener('keydown', e => {
            if (this.reading && e.key !== 'Escape') {
                this.reading.handleKey(e);
                return;
            }
            if (e.key !== 'Escape') return;
            const id = (e.target as HTMLElement).closest<HTMLElement>('[data-review-block]')?.dataset.reviewBlock;
            if (id && this.close(id)) this.rows.get(id)?.button.focus({preventScroll: true});
        });
    }

    setEditor(editor: HTMLElement | null) {
        if (editor === this.editor) return;
        this.resize.disconnect(); this.mutations.disconnect();
        this.viewport?.removeAttribute('data-sisyphus-round-scope');
        this.style.textContent = '';
        this.layer.replaceChildren(); this.rows.clear(); this.resetOpen();
        this.editor = editor;
        // SiYuan replaces the wysiwyg root's attributes when it reloads a note
        // after a transaction. The surrounding scroll container survives that refresh.
        this.viewport = editor?.closest<HTMLElement>('.protyle-content') ?? null;
        if (this.viewport) {
            this.viewport.dataset.sisyphusRoundScope = this.scope;
            this.resize.observe(this.viewport);
        }
        if (editor) {
            this.mutations.observe(editor, {subtree: true, childList: true, characterData: true});
            this.resize.observe(editor);
        }
        this.schedule();
    }
    selectRound(round: string) {
        if (this.filter === round) return;
        this.filter = round;
        this.resetOpen();
        this.schedule();
    }
    setRounds(rounds: ReviewRounds) {
        const previous = this.markerRound;
        this.rounds = rounds;
        if (!rounds.order.includes(this.filter)) this.filter = '';
        if (this.reading) return;
        if (this.markerRound !== previous) this.resetOpen();
        else {
            for (const [id, round] of this.open) if (!rounds.byRound.get(round)?.has(id)) this.close(id);
            for (const [id, round] of this.inspected) if (!rounds.byRound.get(round)?.has(id)) this.inspected.delete(id);
        }
        this.schedule();
    }
    setReading(view?: ReadingView) {
        if (!!this.reading !== !!view) {
            this.resetOpen();
            for (const row of this.rows.values()) row.expanded = undefined;
        }
        if (view) for (const id of this.open.keys()) {
            if (!view.changed.has(id)) this.close(id);
        }
        this.reading = view;
        this.schedule();
    }
    showReading(id: string) {
        if (!this.reading) return;
        this.resetOpen();
        if (this.reading.changed.has(id)) {
            this.open.set(id, 'reading');
            this.expandedRounds.set(new Map(this.open));
        }
        this.schedule();
    }
    readonly comparisonId = (id: string) => 'sisyphus-review-' + this.scope + '-' + id;

    private resetOpen() {
        this.inspected.clear();
        if (this.open.size) {
            this.open.clear();
            this.expandedRounds.set(new Map());
        }
    }
    isOpen(id: string, round: string) {
        return this.open.get(id) === round;
    }
    close(id: string, round = this.open.get(id)) {
        if (!round || this.open.get(id) !== round) return false;
        this.open.delete(id);
        this.expandedRounds.set(new Map(this.open));
        this.schedule();
        return true;
    }
    toggle(id: string, round: string) {
        if (this.reading) return false;
        if (!this.rounds.byRound.get(round)?.has(id)) return false;
        if (!this.close(id, round)) {
            if (round !== this.markerRound) this.inspected.set(id, round);
            else this.inspected.delete(id);
            this.open.set(id, round);
            this.expandedRounds.set(new Map(this.open));
            this.schedule();
        }
        return true;
    }
    private readonly resumeEditing = (e: Event) => {
        if (this.open.size && e.target instanceof Node && this.editor?.contains(e.target)) {
            this.resetOpen();
            this.draw(); // Restore the live target before SiYuan handles the gesture.
        }
    };
    private readonly schedule = () => {
        if (!this.disposed && !this.frame) this.frame = requestAnimationFrame(() => { this.frame = 0; this.draw(); });
    };
    private makeRow(id: string): Row {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'sisyphus-round-mark';
        button.dataset.reviewBlock = id;
        const toggle = comparisonToggle(button, {labels: this.labels, expanded: false});
        const text = document.createElement('div');
        text.className = 'sisyphus-round-text';
        text.id = this.comparisonId(id);
        text.dataset.reviewBlock = id;
        button.setAttribute('aria-controls', text.id);
        button.onclick = () => {
            if (!this.reading) this.toggle(id, this.inspected.get(id) ?? this.markerRound);
            else if (!this.close(id)) {
                this.showReading(id);
                this.reading.select(id);
            }
        };
        this.layer.append(button, text);
        this.resize.observe(text);
        const row: Row = {button, toggle, text};
        this.rows.set(id, row);
        return row;
    }

    private draw() {
        const editor = this.editor;
        const clip = this.viewport?.getBoundingClientRect();
        this.layer.hidden = !clip?.width || !clip.height;
        if (this.layer.hidden) return;
        Object.assign(this.layer.style, {left: clip.left+'px', top: clip.top+'px', width: clip.width+'px', height: clip.height+'px'});
        const base = this.markerRound;
        const ids = this.reading ? this.reading.changed.keys()
            : new Set([...(this.rounds.byRound.get(base)?.keys() ?? []), ...this.inspected.keys()]);
        const present = new Map<string, HTMLElement>();
        const rules: string[] = [];
        for (const id of ids) {
            if (this.reading && !this.reading.remind && !this.open.has(id)) continue;
            const round = this.inspected.get(id) ?? base;
            const read = this.reading?.changed.get(id);
            let changes = this.rounds.byRound.get(round)?.get(id);
            if (!read && !changes?.length) continue;
            const selector = `[data-type="NodeParagraph"][data-node-id="${id}"]:not([data-type="NodeBlockQueryEmbed"] *) > [contenteditable]`;
            const body = editor.querySelector<HTMLElement>(selector);
            if (!body || !body.getClientRects().length) continue;
            present.set(id, body);
            const row = this.rows.get(id) ?? this.makeRow(id);
            const expanded = this.open.has(id);
            const historical = round !== this.rounds.latest;
            if (row.expanded !== expanded || row.historical !== historical) {
                row.toggle.update({labels: this.labels, expanded,
                    caption: read ? this.labels.reading_changed : historical ? this.labels.review_history_change : this.labels.review_round_change});
                if (read && !expanded) row.button.title = this.labels.reading_compare;
                row.expanded = expanded;
            }
            row.text.hidden = !expanded;
            let extra = '';
            if (expanded) {
                if (read) {
                    const {before, text: after} = read;
                    const old = row.changes?.[0];
                    changes = row.reading && old?.before === before && old.after === after
                        ? row.changes : [{before, after, parts: textChanges(before, after)}];
                }
                const recorded = changes.length !== 1 || !!body.children.length || changes[0].after !== body.textContent;
                if (row.changes !== changes || row.recorded !== recorded) {
                    this.renderText(row.text, changes, recorded, read);
                    Object.assign(row, {changes, recorded, reading: !!read});
                }
                const css = getComputedStyle(body);
                Object.assign(row.text.style, {width: body.clientWidth+'px', fontFamily: css.fontFamily,
                    fontSize: css.fontSize, fontWeight: css.fontWeight, lineHeight: css.lineHeight,
                    letterSpacing: css.letterSpacing, textAlign: css.textAlign, direction: css.direction,
                    whiteSpace: css.whiteSpace, padding: css.padding, color: css.color});
                const height = Math.ceil(row.text.getBoundingClientRect().height);
                extra = recorded ? `margin-bottom:${height + 4}px!important;` : `visibility:hidden!important;min-height:${height}px!important;`;
            }
            row.historical = historical;
            rules.push(`[data-sisyphus-round-scope="${this.scope}"] ${selector}{margin-top:${markerSpace}px!important;${extra}}`);
        }
        for (const [id, row] of this.rows) if (!present.has(id)) {
            row.button.remove(); row.text.remove(); this.resize.unobserve(row.text); this.rows.delete(id);
        }
        const css = rules.join('\n');
        if (this.style.textContent !== css) {
            this.style.textContent = css;
            document.dispatchEvent(new Event('sisyphus-review-layout'));
        }
        for (const [id, body] of present) {
            const row = this.rows.get(id)!;
            const r = body.getBoundingClientRect();
            row.button.style.left = (r.left - clip.left) + 'px';
            row.button.style.top = (r.top - clip.top - markerSpace) + 'px';
            row.text.style.left = (r.left - clip.left) + 'px';
            row.text.style.top = ((row.recorded ? r.bottom + 2 : r.top) - clip.top) + 'px';
        }
    }
    private renderText(host: HTMLElement, changes: ParagraphChange[], recorded: boolean, read?: ReadingRow) {
        const fragment = document.createDocumentFragment();
        if (recorded || read) {
            const caption = document.createElement('div');
            caption.className = 'sisyphus-round-caption';
            caption.textContent = read ? this.labels.reading_compare : this.labels.review_recorded_change;
            if (read) {
                const confirm = document.createElement('button');
                confirm.type = 'button';
                confirm.className = 'sisyphus-reread';
                confirm.textContent = this.labels.reading_reread;
                confirm.onclick = () => this.reading?.confirm(read);
                caption.append(confirm);
            }
            fragment.append(caption);
        }
        for (const change of changes) {
            const line = document.createElement('div');
            for (const part of change.parts) {
                if (!part.text) continue;
                if (part.kind === 'same') { line.append(part.text); continue; }
                const el = document.createElement(part.kind === 'added' ? 'ins' : 'del');
                if (part.threadId) el.dataset.reviewThread = part.threadId;
                el.textContent = part.text;
                line.append(el);
            }
            fragment.append(line);
        }
        host.replaceChildren(fragment);
    }
    destroy() {
        this.disposed = true;
        this.events.abort();
        this.resize.disconnect(); this.mutations.disconnect();
        this.viewport?.removeAttribute('data-sisyphus-round-scope');
        cancelAnimationFrame(this.frame);
        this.layer.remove(); this.style.remove();
    }
}
