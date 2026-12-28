<script lang="ts">
    import type { ReviewState } from '../plugin/builtin-features';
    import type { Readable } from 'svelte/store';
    import { adjacentCard, hasReviewEdit, reviewCards, type CardFilter, type ReviewCard } from './review-cards';
    import { positionReviewOptions } from './editor-margin';
    import { comparisonToggle } from './comparison-toggle';
    import { onDestroy, tick } from 'svelte';
    import { rendererClient } from '../plugin/renderer-client';
    import { getBlockDOM } from '../../api/block';
    import { loadReviews, saveReviews } from '../../core/note-review-service';
    import { generateSiYuanNodeId } from '../../shared/siyuan-id';
    import { displayedReviewAnchor, locateReviewAnchor, type ReviewThread, type ReviewTurn } from '../../shared/note-review';
    import { reviewConnections, reviewColor } from './connections';
    import { reviewBody, segmentBody, type ReviewSelection } from './selection';
    import type { ReadingStorage } from './reading-progress';
    import { watchReadingHint } from './reading-document';
    import type { InlineComparison } from './inline-comparison';
    import ReadingPanel from './ReadingPanel.svelte';

    export let labels: Record<string,string>;
    export let documentID: string;
    export let sourceEditor: HTMLElement | null = null;
    export let readingStorage: ReadingStorage;
    export let features: ReviewState;
    export let initialReading: boolean;
    export let viewChanged: (reading: boolean) => void;
    export let comparison: InlineComparison | undefined;
    export let revealReading: (id: string) => Promise<void>;
    let reading = initialReading;
    $: if (!features.notes) reading = true;
    else if (!features.reading) reading = false;
    $: viewChanged(reading);
    let reader: ReadingPanel;
    let changedSinceReading = false;
    let stopHint: (() => void) | undefined;
    function updateHint(enabled: boolean, doc: string, root: HTMLElement | null) {
        stopHint?.();
        changedSinceReading = false;
        stopHint = enabled && doc && root
            ? watchReadingHint(readingStorage, doc, root, changed => changedSinceReading = changed) : undefined;
    }
    $: updateHint(features.remind && !reading, documentID, sourceEditor);
    export let roundIDs: string[] = [];
    export let selectedRound = '';
    export let selectRound: (round: string) => void;
    export let jump: (thread: ReviewThread, turn: number, preview: boolean) => Promise<void>;
    export let endPreview: () => void;
    export let threads: ReviewThread[] = [];
    export let refresh: (doc: string) => Promise<void>;
    export let expandedRounds: Readable<ReadonlyMap<string, string>>;
    export let comparisonId: (id: string) => string;
    export let compare: (blockID: string, round: string) => Promise<void>;
    export let loadError = '';
    let editor: HTMLTextAreaElement;
    let list: HTMLElement;
    let filter: CardFilter = 'all';
    let activeId = '';
    let order: string[] = [];
    const filters: CardFilter[] = ['all', 'changed', 'answered', 'pending', 'draft', 'accepted', 'withdrawn'];
    let target: ReviewSelection | null = null;
    let followId = '';
    let followVersion = '';
    let comment = '';
    let busy = false;
    let idle: Promise<void> = Promise.resolve();
    let message = '';
    let source = '';
    let disposed = false;

    let optionsOpen = false;
    export let pencil: HTMLButtonElement;
    export async function toggleOptions() {
        optionsOpen = !optionsOpen;
        await tick();
        if (optionsOpen) optionsHost?.focus({preventScroll: true});
    }
    onDestroy(() => pencil.removeAttribute('data-review-marked'));
    let optionsHost: HTMLElement;
    function dismissOptions(event: Event) {
        if (optionsOpen && event.target instanceof Node && !pencil.contains(event.target) && !optionsHost?.contains(event.target)) {
            optionsOpen = false;
        }
    }
    function switchDoc(doc: string) {
        source = doc; optionsOpen = false; clearEditor(); resetView();
    }
    function clearEditor() { comment = ''; followId = ''; followVersion = ''; target = null; }
    function compose(sel: ReviewSelection, id = '', initial = '') {
        target = sel; followId = id; followVersion = JSON.stringify(threads.find(t => t.id === id)); comment = initial; message = '';
        tick().then(() => editor?.focus());
    }
    $: if (documentID !== source) switchDoc(documentID);
    export async function startAnnotation(sel: ReviewSelection) {
        if (busy || !features.notes) return;
        optionsOpen = false;
        if (reading) { reading = false; await tick(); }
        if (target?.blockID === sel.blockID && target.start === sel.start && target.paragraph === sel.paragraph && target.quote === sel.quote
            && JSON.stringify(target.segments) === JSON.stringify(sel.segments)) {
            editor?.focus();
            return;
        }
        const doc = documentID;
        if (target && comment.trim() && !(await saveDraft())) return;
        if (!disposed && doc === documentID) compose(sel);
    }
    export async function suspendComposer() {
        if (busy) await idle;
        const draft = target && comment.trim() ? {target, comment, followId, followVersion} : null;
        clearEditor();
        return draft;
    }
    export function restoreComposer(draft: Awaited<ReturnType<typeof suspendComposer>>) {
        if (!draft || target) return;
        ({target, comment, followId, followVersion} = draft);
    }
    function editorKeydown(event: KeyboardEvent) {
        if (event.isComposing || event.keyCode === 229) return;
        if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            clearEditor();
            return;
        }
        if (event.key !== 'Enter' || event.shiftKey) return;
        event.preventDefault();
        void saveDraft();
    }
    onDestroy(() => { disposed = true; stopHint?.(); });

    async function perform(task: (doc: string) => Promise<void>) {
        if (busy || !documentID) return;
        const doc = documentID; busy = true; message = '';
        let finish: () => void;
        idle = new Promise(resolve => { finish = resolve; });
        try { await task(doc); return true; }
        catch (e) { if (doc === documentID) message = e instanceof Error && e.message === 'review_anchor_changed' ? labels.review_changed : String(e); }
        finally { busy = false; finish(); if (!disposed && doc === documentID) await refresh(doc); }
    }
    async function saveDraft() {
        const note = comment.trim(), sel = target, id = followId, expected = followVersion;
        if (!note || !sel) return;
        const nextId = id || generateSiYuanNodeId();
        const saved = await perform(async doc => {
            const latest = await loadReviews(rendererClient, doc);
            const prev = latest.find(t => t.id === id);
            if (id && (!prev || JSON.stringify(prev) !== expected)) throw new Error(labels.review_reload);
            const turn: ReviewTurn = { paragraph: sel.paragraph, start: sel.start, quote: sel.quote,
                comment: note, formatted: sel.formatted, segments: sel.segments };
            const next: ReviewThread = {id: nextId, blockID: sel.blockID, state: 'draft', turns: [...(prev?.state === 'draft' ? prev.turns.slice(0, -1) : prev?.turns ?? []), turn]};
            await saveReviews(rendererClient, doc, [next]);
            if (doc === documentID) {
                clearEditor();
                resetView();
                if (selectedRound) selectRound('');
            }
        });
        if (saved && threads.some(t => t.id === nextId)) activeId = nextId;
        return saved;
    }
    function submitRound() {
        optionsOpen = false;
        const drafts = threads.filter(t => t.state === 'draft');
        void perform(async doc => {
            const latest = await loadReviews(rendererClient, doc);
            const submittedAt = Date.now();
            const round = generateSiYuanNodeId(new Date(submittedAt));
            const pending: ReviewThread[] = [];
            for (const thread of drafts) {
                if (JSON.stringify(latest.find(t => t.id === thread.id)) !== JSON.stringify(thread)) throw new Error(labels.review_reload);
                const draft = thread.turns[thread.turns.length - 1];
                if (draft.segments) {
                    // Rendered text (especially formulas) can differ from the kernel DOM.
                    // These annotations only write the discussion, never the source blocks.
                    for (const part of draft.segments) {
                        let body = segmentBody(sourceEditor, part);
                        if (!body && !part.title) {
                            const {dom} = await getBlockDOM(rendererClient, part.blockID);
                            body = segmentBody(new DOMParser().parseFromString(dom, 'text/html').body, part);
                        }
                        if (body?.textContent !== part.paragraph || doc !== documentID) throw new Error('review_anchor_changed');
                    }
                    pending.push({...thread, state: 'pending', turns: [...thread.turns.slice(0,-1), {...draft, round, submittedAt}]});
                    continue;
                }
                const {dom} = await getBlockDOM(rendererClient, thread.blockID);
                const block = new DOMParser().parseFromString(dom, 'text/html').body.firstElementChild;
                const body = reviewBody(block, thread.blockID);
                if (!body) throw new Error('review_anchor_changed');
                const anchor = locateReviewAnchor(thread, body.textContent ?? '', latest);
                const turn = {...draft, ...anchor, round, submittedAt,
                    formatted: body.childElementCount > 0 || undefined};
                pending.push({...thread, state: 'pending', turns: [...thread.turns.slice(0,-1), turn]});
            }
            await saveReviews(rendererClient, doc, pending);
            if (doc === documentID) {
                resetView();
                if (selectedRound) selectRound('');
            }
        });
    }
    function finishThread(thread: ReviewThread, state: 'accepted' | 'withdrawn') {
        void perform(async doc => {
            const latest = (await loadReviews(rendererClient, doc)).find(t => t.id === thread.id);
            if (!latest || JSON.stringify(latest) !== JSON.stringify(thread)) throw new Error(labels.review_reload);
            await saveReviews(rendererClient, doc, [{...latest, state}]);
        });
    }
    function follow(thread: ReviewThread, turn: ReviewTurn) {
        const anchor = displayedReviewAnchor(turn);
        if (!anchor.quote.trim()) { message = labels.review_changed; return; }
        compose({blockID: thread.blockID, ...anchor}, thread.id);
    }
    $: draftCount = threads.filter(thread => thread.state === 'draft').length;
    $: pencil.toggleAttribute('data-review-marked', !reading && (draftCount > 0 || filter !== 'all' || !!selectedRound));
    $: scoped = reviewCards(threads, selectedRound);
    $: pending = scoped.filter(card => card.state === 'pending');
    $: cards = filter === 'all' ? scoped : reviewCards(threads, selectedRound, filter);
    $: if (activeId && !cards.some(c => c.thread.id === activeId) && !busy) pin('');
    $: current = order.indexOf(activeId) + 1;

    function resetView(next: CardFilter = 'all') {
        endPreview();
        filter = next;
        activeId = '';
        message = '';
        if (list) list.scrollTop = 0;
    }
    function updateOrder(ids: string[]) {
        order = ids;
    }
    function pin(id: string) {
        if (activeId !== id) endPreview();
        activeId = id;
    }
    function toggleCard(thread: ReviewThread, round: string) {
        if ($expandedRounds.get(thread.blockID) !== round) pin(thread.id);
        void compare(thread.blockID, round).catch(e => message = String(e));
    }
    async function focusCard(card: ReviewCard, preview = false) {
        const id = card.thread.id;
        pin(id);
        message = '';
        try {
            await jump(card.thread, card.last, preview);
        } catch (error) {
            if (id === activeId) message = error.message === 'review_anchor_changed' ? labels.review_changed : String(error);
        }
    }
    function navigate(direction: number) {
        const id = adjacentCard(order, activeId, direction);
        const card = cards.find(c => c.thread.id === id);
        if (card) void focusCard(card, features.round && filter === 'changed');
    }
    function reviewKeys(event: KeyboardEvent) {
        if (event.key === 'Escape' && optionsOpen) {
            optionsOpen = false;
            pencil.focus();
            event.stopPropagation();
            return;
        }
        if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || event.isComposing
            || (event.target as Element).closest('textarea, input, select, [contenteditable]')) return;
        if (reading) {
            reader?.handleKey(event);
            return;
        }
        if (event.key === 'Escape') {
            pin('');
            return;
        }
        if (!features.step || (event.key !== 'j' && event.key !== 'k')) return;
        event.preventDefault();
        event.stopPropagation();
        navigate(event.key === 'j' ? 1 : -1);
    }
    function cardClick(event: MouseEvent) {
        const target = event.target as Element;
        if (target.closest('button, a, details, form') || !document.getSelection()?.isCollapsed) return;
        const article = target.closest<HTMLElement>('article[data-review-anchor]');
        if (!article) return;
        const card = cards.find(c => c.thread.id === article.dataset.reviewAnchor);
        if (card) {
            article.focus({preventScroll: true});
            void focusCard(card, features.round && filter === 'changed');
        }
    }
    async function copyPrompt() {
        optionsOpen = false;
        const rounds = new Set(pending.map(card => card.thread.turns[card.last].round));
        const round = selectedRound || (rounds.size === 1 ? [...rounds][0] : '');
        let prompt = (features.canReplace ? (round ? labels.review_prompt_round : labels.review_prompt)
            : (round ? labels.review_prompt_reply_round : labels.review_prompt_reply))
            .replace('{id}', documentID).replace('{round}', round || '');
        if (features.canReplace && pending.some(card => card.thread.turns[card.last].formatted || card.thread.turns[card.last].segments)) {
            prompt += ' ' + labels.review_prompt_formatted;
        }
        try {
            await navigator.clipboard.writeText(prompt);
            message = labels.review_copied;
        } catch { message = prompt; }
    }
</script>
<svelte:window on:pointerdown|capture={dismissOptions} on:focusin={dismissOptions} />
<div class="review" role="tabpanel" tabindex="0" aria-label={reading ? labels.reading_title : labels.review_title} on:keydown={reviewKeys} on:click={cardClick}>
    {#if reading && features.notes}
        <button class="back" on:click={() => reading = false}>‹ {labels.review_title}</button>
    {/if}
    {#if optionsOpen}
        <div class="review-options" role="group" tabindex="-1" aria-label={labels.review_options}
            bind:this={optionsHost} use:positionReviewOptions={pencil}>
            {#if !reading && draftCount}
                <button class="submit" disabled={busy} on:click={submitRound}>
                    {labels.review_submit}<span class="count">{draftCount}</span>
                </button>
            {/if}
            {#if !reading && pending.length && features.canRequestReply}
                <button on:click={copyPrompt} title={labels.review_round_pending.replace('{n}',String(pending.length)).replace('{total}',String(scoped.length))}>
                    <svg aria-hidden="true"><use href="#iconCopy"/></svg>{labels.review_copy}
                </button>
            {/if}
            {#if !reading && threads.length}
                <div class="review-nav">
                    {#if roundIDs.length > 1}
                        <select class="round-filter" aria-label={labels.review_round_filter} value={selectedRound}
                            on:change={e => { resetView(); selectRound(e.currentTarget.value); }}>
                            <option value="">{labels.review_all_rounds}</option>
                            {#each [...roundIDs].reverse() as id, i (id)}
                                <option value={id}>{labels.review_round_number.replace('{n}', String(roundIDs.length - i))}</option>
                            {/each}
                        </select>
                    {/if}
                    <select class="state-filter" aria-label={labels.review_state_filter} value={filter}
                        on:change={e => resetView(filters[e.currentTarget.selectedIndex])}>
                        {#each filters as key}
                            <option value={key}>{labels['review_filter_' + key] || labels['review_' + key]}</option>
                        {/each}
                    </select>
                </div>
                {#if features.step}
                    <div class="stepper">
                        <button class="icon prev" disabled={!cards.length} aria-keyshortcuts="K" aria-label={labels.review_prev} title={labels.review_prev + ' (K)'} on:click={() => navigate(-1)}></button>
                        <span aria-live="polite">{current ? current + ' / ' + cards.length : labels.review_count.replace('{n}',String(cards.length))}</span>
                        <button class="icon next" disabled={!cards.length} aria-keyshortcuts="J" aria-label={labels.review_next} title={labels.review_next + ' (J)'} on:click={() => navigate(1)}></button>
                    </div>
                {/if}
            {/if}
            <button on:click={() => { optionsOpen = false; reading ? reader?.refresh() : refresh(documentID); }}>
                <svg aria-hidden="true"><use href="#iconRefresh"/></svg>{reading ? labels.reading_refresh : labels.review_refresh}
            </button>
            {#if features.reading && !reading}
                <button class="reading-tab" on:click={() => { optionsOpen = false; endPreview(); reading = true; }}>
                    <svg aria-hidden="true"><use href="#iconList"/></svg>{labels.reading_title}
                    {#if changedSinceReading}<span class="reading-dot" title={labels.reading_changed} role="img" aria-label={labels.reading_changed}></span>{/if}
                </button>
            {/if}
        </div>
    {/if}
    {#if reading && documentID}
        {#key documentID}
            <ReadingPanel bind:this={reader} {features} {labels} {documentID} {sourceEditor} {comparison} storage={readingStorage} reveal={revealReading}/>
        {/key}
    {:else if reading}
        <p class="empty">{labels.review_no_doc}</p>
    {:else}
    {#if message || loadError}<p class="notice" role="status">{message || loadError}</p>{/if}
    {#if !threads.length && !target}
        <div class="empty">
            <p>{!documentID ? labels.review_no_doc : features.quick ? labels.review_empty
                : features.menu || features.shortcut ? labels.review_no_quick : labels.review_no_entry}</p>
            {#if documentID && features.canRequestReply && (features.quick || features.menu || features.shortcut)}
                <p>{labels.review_agent_hint}</p>
            {/if}
        </div>
    {/if}
    {#if threads.length && !cards.length && !target}
        <div class="empty">{labels.review_empty_filter}<button class="primary" on:click={() => resetView()}>{labels.review_filter_all}</button></div>
    {/if}
    <div class="review-cards" bind:this={list} use:reviewConnections={{highlight: features.highlight, lines: features.lines, editor: sourceEditor, threads, target, followId, cards, activeId, pin, updateOrder, comparisonId}}>
        {#if target}
            <form data-review-anchor="composer" on:submit|preventDefault={saveDraft}>
                <blockquote>{target.quote}</blockquote>
                {#if (target.segments || target.formatted) && features.canReplace}<div class="format-hint">{labels.review_formatted}</div>{/if}
                <textarea on:keydown={editorKeydown} disabled={busy} bind:this={editor} bind:value={comment} maxlength="4000" placeholder={labels.review_placeholder} aria-label={labels.review_placeholder}></textarea>
                <div class="actions"><button class="primary" disabled={busy || !comment.trim()}>{labels.review_save}</button><button type="button" on:click={clearEditor}>{labels.review_cancel}</button></div>
            </form>
        {/if}
        {#each cards as card (card.thread.id)}
            {@const {thread, colorIndex, turns, last, state} = card}
            <article class:active={activeId === thread.id} tabindex="-1"
                data-review-anchor={thread.id} data-review-turn={last} style:--review-color={reviewColor(colorIndex)}>
                <div class="meta">
                    <span class="state" data-state={state}>{labels['review_' + state]}</span>
                    {#if !selectedRound && roundIDs.length > 1 && thread.turns[last].round}
                        <span class="round-label">{labels.review_round_number.replace('{n}', String(roundIDs.indexOf(thread.turns[last].round) + 1))}</span>
                    {/if}
                    <span class="anchor-warning" title={labels.review_changed}>{labels.review_stale}</span>
                    <div class="card-tools">
                        <button class="icon" title={labels.review_jump} aria-label={labels.review_jump} on:click={() => focusCard(card)}><svg aria-hidden="true"><use href="#iconFocus"/></svg></button>
                        {#if state === 'draft' || state === 'pending'}
                            <button class="icon" disabled={busy} title={labels.review_withdraw} aria-label={labels.review_withdraw} on:click={() => finishThread(thread, 'withdrawn')}><svg aria-hidden="true"><use href="#iconUndo"/></svg></button>
                        {/if}
                    </div>
                </div>
                {#each turns as {turn, index} (index)}
                    <div class="turn">
                        <blockquote>{turn.quote}</blockquote><p>{turn.comment}</p>
                        {#if turn.originalComment !== undefined && turn.originalComment !== turn.comment}
                            <details><summary>{labels.review_original_comment}</summary><p>{turn.originalComment}</p></details>
                        {/if}
                        {#if turn.reply || turn.applied}
                            <div class="answer">
                                <div class="answer-head">
                                    <strong title={turn.model} dir="auto">{turn.model || labels.review_model_unrecorded}</strong>
                                    {#if features.round && turn.round && hasReviewEdit(turn)}
                                        <button type="button" class="compare-link" aria-controls={$expandedRounds.get(thread.blockID) === turn.round ? comparisonId(thread.blockID) : undefined}
                                            on:keydown={e => {
                                                if (e.key === 'Escape' && $expandedRounds.get(thread.blockID) === turn.round) {
                                                    e.stopPropagation();
                                                    toggleCard(thread, turn.round);
                                                }
                                            }}
                                            use:comparisonToggle={{labels, expanded: $expandedRounds.get(thread.blockID) === turn.round}}
                                            on:click={() => toggleCard(thread, turn.round)}></button>
                                    {/if}
                                </div>
                                {#if turn.reply}<p>{turn.reply}</p>{/if}
                            </div>
                        {/if}
                        {#if index === thread.turns.length - 1}
                            <div class="actions">
                                {#if thread.state === 'answered'}
                                    <button disabled={busy} class="primary" on:click={() => finishThread(thread, 'accepted')}>{labels.review_accept}</button>
                                    <button disabled={busy} on:click={() => follow(thread, turn)}>{labels.review_again}</button>
                                {/if}
                                {#if target?.blockID === thread.blockID && !followId && thread.state !== 'accepted' && thread.state !== 'withdrawn'}
                                    <button disabled={busy} on:click={() => compose(target, thread.id, turn.comment)}>{labels.review_reanchor}</button>
                                {/if}
                            </div>
                        {/if}
                    </div>
                {/each}
            </article>
        {/each}
    </div>
    {/if}
</div>
<style lang="scss">@use './ReviewPanel';</style>
