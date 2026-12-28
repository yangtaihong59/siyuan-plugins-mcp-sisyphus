import { getAllEditor, getFrontend, openTab, type Plugin, type IEventBusMap } from 'siyuan';
import { tick } from 'svelte';
import { readable } from 'svelte/store';
import { FeatureLifecycle, type ReviewState, type ReviewFeature } from './builtin-features';
import ReviewPanel from '../review/ReviewPanel.svelte';
import { reviewRange, segmentBody, type ReviewSelection } from '../review/selection';
import { installReviewButton, reviewSelectionAt, selectedReviewText } from '../review/selection-button';
import { REVIEW_ID, displayedReviewAnchor, locateReviewAnchor, type ReviewThread } from '../../shared/note-review';

import { loadReviews } from '../../core/note-review-service';
import { rendererClient } from './renderer-client';
import { collectReviewRounds } from '../review/round-changes';
import { InlineComparison } from '../review/inline-comparison';
import { captureReadingPosition, EditorMargin } from '../review/editor-margin';
type ReviewCommand = Parameters<Plugin['addCommand']>[0];
type ReviewPlugin = Plugin & {commands?: ReviewCommand[]};
export class NoteReviewFeature {
    private active = false;
    private expanded = false;
    private margin?: EditorMargin;
    private syncFrame = 0;
    private positionFrame = 0;
    private readonly suspended = new Map<string, ReturnType<ReviewPanel['suspendComposer']>>();
    private panel?: ReviewPanel;
    private documentID = '';
    private editor: HTMLElement | null = null;
    private pending: ReviewSelection | null = null;
    private comparison?: InlineComparison;
    private preview?: {id: string; round: string};
    private navigation = 0;
    private threads: ReviewThread[] = [];
    private rounds = collectReviewRounds([]);
    private selectedRound = '';
    private snapshot = '';
    private version = 0;
    private loading = false;
    private features: ReviewState;
    private reading = false;
    private readonly collapsed = readable<ReadonlyMap<string, string>>(new Map());
    private readonly effects = new FeatureLifecycle<ReviewFeature>({
        notes: () => {
            void this.refresh(this.documentID);
            void this.deliverSelection();
            const poll = setInterval(() => {
                if (document.hidden || !this.expanded) return;
                if (!this.editor?.isConnected || !this.editor.getClientRects().length) this.syncActive();
                else if (!this.loading) void this.refresh(this.documentID);
            }, 3000);
            return () => {
                clearInterval(poll);
                this.version++;
                this.loading = false;
                this.pending = null;
                this.snapshot = '';
                this.threads = [];
                this.rounds = collectReviewRounds([]);
                this.selectedRound = '';
                this.panel?.$set({threads: [], roundIDs: [], selectedRound: '', loadError: ''});
            };
        },
        quick: () => installReviewButton(this.plugin.i18n.review_quick, this.open),
        menu: () => {
            this.plugin.eventBus.on('open-menu-content', this.menu);
            return () => this.plugin.eventBus.off('open-menu-content', this.menu);
        },
        shortcut: () => this.installShortcut(),
    });
    constructor(private readonly plugin: ReviewPlugin) {}

    private syncComparison() {
        const enabled = this.expanded && (this.reading ? this.features.readDiff : this.features.round);
        if (enabled && !this.comparison) {
            this.comparison = new InlineComparison(this.plugin.i18n);
            this.comparison.setEditor(this.editor);
        }
        if (!enabled && this.comparison) {
            this.endPreview();
            this.comparison.destroy();
            this.comparison = undefined;
        }
        this.comparison?.setRounds(this.rounds);
        this.comparison?.selectRound(this.selectedRound);
        this.panel?.$set({comparison: this.comparison, expandedRounds: this.comparison?.expandedRounds ?? this.collapsed});
    }

    register(features: ReviewState) {
        if (typeof getFrontend === 'function' && getFrontend().includes('mobile')) return;
        if (this.active && this.features.notes && !features.notes) this.suspendComposer();
        if (this.features?.round !== features.round && this.threads.length) {
            this.rounds = collectReviewRounds(this.threads, features.round);
        }
        this.features = features;
        this.reading = !features.notes || (features.reading && this.reading);
        if (this.active) {
            this.effects.sync(features);
            this.syncComparison();
            this.panel?.$set({features});
            return;
        }
        this.active = true;
        this.margin = new EditorMargin(this.plugin.i18n, options => {
            this.syncActive();
            this.setExpanded(options || !this.expanded);
            if (options) this.panel?.toggleOptions();
        });
        this.margin.update(null, false);
        this.effects.sync(features);
        this.syncActive();
        this.plugin.eventBus.on('switch-protyle', this.switched);
        this.plugin.eventBus.on('click-editorcontent', this.switched);
        this.plugin.eventBus.on('loaded-protyle-static', this.loaded);
        this.plugin.eventBus.on('destroy-protyle', this.loaded);
    }

    layoutReady() {
        if (!this.active) return;
        this.margin?.placeButton();
        this.syncActive();
    }

    private setExpanded(show: boolean) {
        if (!this.active || this.expanded === show || (show && !this.editor)) return;
        if (show && this.features.notes) this.reading = false;
        const editor = this.editor;
        const restore = captureReadingPosition(editor, this.pending?.blockID);
        cancelAnimationFrame(this.positionFrame);
        this.expanded = show;
        this.renderMargin(show);
        if (restore) this.positionFrame = requestAnimationFrame(() => {
            if (this.editor === editor) restore();
        });
    }

    private renderMargin(show: boolean) {
        if (!show) {
            if (this.features.notes) this.suspendComposer();
            this.pending = null;
            this.endPreview();
            this.panel?.$destroy();
            this.panel = undefined;
            this.syncComparison();
            this.margin.update(this.editor, false);
            return;
        }
        this.margin.update(this.editor, true);
        this.syncComparison();
        this.panel = new ReviewPanel({target: this.margin.element, props: {
            pencil: this.margin.button,
            features: this.features, initialReading: this.reading,
            viewChanged: reading => {
                if (!this.active || this.reading === reading) return;
                this.reading = reading;
                this.syncComparison();
            },
            labels: this.plugin.i18n, documentID: this.documentID, sourceEditor: this.editor,
            threads: this.threads, expandedRounds: this.comparison?.expandedRounds ?? this.collapsed, refresh: doc => this.refresh(doc),
            roundIDs: this.rounds.order, selectedRound: this.selectedRound, selectRound: round => this.selectRound(round),
            compare: (id, round) => this.compare(id, round), comparisonId: id => this.comparison?.comparisonId(id) ?? '',
            jump: (thread, turn, preview) => this.jump(thread, turn, preview),
            readingStorage: this.plugin, comparison: this.comparison,
            revealReading: async id => {
                const body = await this.revealBlock(id);
                if (!body) return;
                this.revealPosition(body, body.parentElement.getBoundingClientRect());
                if (getComputedStyle(body).visibility !== 'hidden' && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
                    body.animate([{backgroundColor: 'var(--b3-list-hover)'}, {backgroundColor: 'transparent'}], 850);
                }
            },
            endPreview: () => this.endPreview(),
        }});
        void this.refresh(this.documentID);
        void this.deliverSelection();
    }

    private installShortcut() {
        const command = {langKey: 'review_add', langText: this.plugin.i18n.review_add, hotkey: '⌥⇧A',
            when: () => this.active && this.features.shortcut,
            editorCallback: () => {
                if (!this.active || !this.features.shortcut) return;
                const sel = selectedReviewText();
                if (sel) this.open(sel.doc, sel.anchor, sel.editor);
            }};
        this.plugin.addCommand?.(command);
        return () => {
            const index = this.plugin.commands?.indexOf(command);
            if (index >= 0) this.plugin.commands.splice(index, 1);
        };
    }

    private async refresh(doc: string) {
        if (!this.active || !this.expanded || !this.features.notes || !doc || doc !== this.documentID) return;
        const version = ++this.version;
        this.loading = true;
        try {
            const threads = await loadReviews(rendererClient, doc);
            if (version !== this.version || doc !== this.documentID) return;
            const snapshot = JSON.stringify(threads);
            if (snapshot !== this.snapshot) {
                this.snapshot = snapshot;
                this.threads = threads;
                this.rounds = collectReviewRounds(threads, this.features.round);
                this.comparison?.setRounds(this.rounds);
                if (!this.rounds.order.includes(this.selectedRound)) this.selectedRound = '';
                this.panel?.$set({threads, roundIDs: this.rounds.order, selectedRound: this.selectedRound});
            }
            this.panel?.$set({loadError: ''});
        } catch (error) {
            if (version === this.version) this.panel?.$set({loadError: String(error)});
        } finally {
            if (version === this.version) this.loading = false;
        }
    }

    private selectRound(round: string) {
        this.selectedRound = this.rounds.order.includes(round) ? round : '';
        this.comparison?.selectRound(this.selectedRound);
        this.panel?.$set({selectedRound: this.selectedRound});
    }

    private endPreview() {
        this.navigation++;
        if (this.preview) this.comparison?.close(this.preview.id, this.preview.round);
        this.preview = undefined;
    }

    private async revealBlock(id: string) {
        const request = ++this.navigation;
        const selector = `[data-node-id="${id}"]:not([data-type="NodeBlockQueryEmbed"] *)`;
        if (!this.editor?.querySelector(selector)) await openTab({app: this.plugin.app, doc: {id}});
        // openTab can resolve before a lazily loaded paragraph enters Protyle.
        for (let attempt = 0; attempt < 30; attempt++) {
            if (request !== this.navigation || !this.panel) return;
            const block = this.editor?.querySelector<HTMLElement>(selector);
            if (block?.getClientRects().length) return block.querySelector<HTMLElement>(':scope > [contenteditable]:not(.protyle-attr)') ?? block;
            await new Promise(resolve => requestAnimationFrame(resolve));
        }
        throw new Error(this.plugin.i18n.review_compare_missing);
    }

    private revealPosition(body: HTMLElement, rect: DOMRect) {
        const viewport = this.editor?.closest('.protyle-content') ?? body.closest('.protyle-content');
        if (!viewport) return;
        const clip = viewport.getBoundingClientRect();
        if (rect.top < clip.top + 8 || rect.bottom > clip.bottom - 8) {
            viewport.scrollTop += rect.top - clip.top - Math.max(8, (clip.height - rect.height) / 3);
        }
    }

    private async compare(id: string, round: string) {
        if (this.comparison?.close(id, round)) return;
        const body = await this.revealBlock(id);
        if (!body) return;
        if (!this.comparison?.toggle(id, round)) throw new Error(this.plugin.i18n.review_compare_missing);
        this.revealPosition(body, body.parentElement.getBoundingClientRect());
    }

    private async jump(thread: ReviewThread, index: number, preview: boolean) {
        const id = thread.blockID;
        const turn = thread.turns[index];
        if (turn.segments) {
            const first = turn.segments[0];
            if (!first.title && !segmentBody(this.editor, first) && !await this.revealBlock(id)) return;
            const body = segmentBody(this.editor, first);
            const range = body && reviewRange(body, first);
            if (!range) throw new Error('review_anchor_changed');
            this.revealPosition(body, range.getBoundingClientRect());
            return;
        }
        const body = await this.revealBlock(id);
        if (!body) return;
        if (preview && turn.round) {
            if (!this.comparison?.isOpen(id, turn.round) && this.comparison?.toggle(id, turn.round)) {
                this.preview = {id, round: turn.round};
            }
            this.revealPosition(body, body.parentElement.getBoundingClientRect());
            return;
        }
        const anchor = displayedReviewAnchor(turn);
        let rect = body.getBoundingClientRect();
        if (anchor.quote && getComputedStyle(body).visibility !== 'hidden') {
            try {
                const located = locateReviewAnchor(thread, body.textContent ?? '', this.threads, anchor);
                rect = reviewRange(body, located)?.getBoundingClientRect() ?? rect;
            } catch {
                this.revealPosition(body, rect);
                throw new Error('review_anchor_changed');
            }
        }
        this.revealPosition(body, rect);
    }

    private setDocument(id?: string, editor?: HTMLElement) {
        if (!id || !REVIEW_ID.test(id) || (id === this.documentID && editor === this.editor)) return;
        const changed = id !== this.documentID;
        if (changed) {
            if (this.features.notes) this.suspendComposer();
            this.endPreview();
            this.pending = null;
            this.threads = [];
            this.snapshot = '';
            this.version++;
            this.rounds = collectReviewRounds([]);
            this.selectedRound = '';
            this.comparison?.setRounds(this.rounds);
        }
        this.documentID = id;
        this.editor = editor ?? null;
        this.margin?.update(this.editor, this.expanded);
        this.comparison?.setEditor(this.editor);
        this.panel?.$set({documentID: id, sourceEditor: this.editor, threads: this.threads, roundIDs: this.rounds.order, selectedRound: this.selectedRound, loadError: ''});
        if (changed && this.features.notes) { void this.refresh(id); void this.deliverSelection(); }
    }
    private syncActive() {
        const visible = getAllEditor().filter(e => e.protyle.element?.getClientRects().length);
        const active = visible.find(e => e.protyle.element.closest('.layout__wnd--active')) ?? visible[0];
        if (active) this.setDocument(active.protyle.block.rootID, active.protyle.wysiwyg?.element);
        else if (this.documentID) {
            if (this.features.notes) this.suspendComposer();
            this.margin?.update(null, false);
            this.threads = []; this.snapshot = ''; this.version++;
            this.rounds = collectReviewRounds([]);
            this.selectedRound = '';
            this.comparison?.setRounds(this.rounds);
            this.comparison?.setEditor(null);
            this.pending = null; this.documentID = ''; this.editor = null;
            this.panel?.$set({documentID: '', sourceEditor: null, threads: [], roundIDs: [], selectedRound: '', loadError: ''});
        }
    }
    private async deliverSelection() {
        await tick();
        const panel = this.panel, doc = this.documentID;
        if (!panel || !this.features.notes) return;
        const saved = this.suspended.get(doc);
        if (saved) {
            const draft = await saved;
            if (panel !== this.panel || !this.features.notes || doc !== this.documentID || this.suspended.get(doc) !== saved) return;
            this.suspended.delete(doc);
            panel.restoreComposer(draft);
        }
        if (!this.pending) return;
        const anchor = this.pending;
        this.pending = null;
        await this.panel.startAnnotation(anchor);
    }
    private readonly open = (doc: string, anchor: ReviewSelection, editor: HTMLElement) => {
        if (!this.active || !this.features.notes) return;
        this.setDocument(doc, editor);
        this.pending = anchor;
        if (!this.expanded) this.setExpanded(true);
        else void this.deliverSelection();
    };
    private readonly loaded = () => {
        cancelAnimationFrame(this.syncFrame);
        this.syncFrame = requestAnimationFrame(() => this.syncActive());
    };
    private readonly switched = (e: CustomEvent<IEventBusMap['switch-protyle']>) => {
        this.setDocument(e.detail.protyle.block.rootID, e.detail.protyle.wysiwyg?.element);
    };
    private readonly menu = (e: CustomEvent<IEventBusMap['open-menu-content']>) => {
        const selection = reviewSelectionAt(e.detail.range);
        if (!selection) return;
        e.detail.menu.addItem({icon: 'iconEdit', label: this.plugin.i18n.review_add, click: () =>
            this.open(selection.doc, selection.anchor, selection.editor)});
    };
    private suspendComposer() {
        if (this.panel && this.documentID) {
            const doc = this.documentID, draft = this.panel.suspendComposer();
            this.suspended.set(doc, draft);
            void draft.then(value => { if (!value && this.suspended.get(doc) === draft) this.suspended.delete(doc); });
        }
    }
    disable() {
        if (!this.active) return;
        if (this.features.notes) this.suspendComposer();
        this.unregister();
    }
    unregister() {
        if (!this.active) return;
        this.active = false;
        this.effects.dispose();
        this.version++;
        this.endPreview();
        this.panel?.$destroy();
        this.panel = undefined;
        this.comparison?.destroy();
        this.comparison = undefined;
        this.rounds = collectReviewRounds([]);
        this.selectedRound = '';
        this.loading = false;
        this.snapshot = '';
        this.threads = [];
        this.documentID = '';
        this.editor = null;
        this.plugin.eventBus?.off('switch-protyle', this.switched);
        this.plugin.eventBus?.off('click-editorcontent', this.switched);
        this.plugin.eventBus?.off('loaded-protyle-static', this.loaded);
        this.pending = null;
        this.reading = false;
        this.plugin.eventBus?.off('destroy-protyle', this.loaded);
        cancelAnimationFrame(this.syncFrame);
        cancelAnimationFrame(this.positionFrame);
        this.margin?.destroy();
        this.margin = undefined;
        this.expanded = false;
    }
}
