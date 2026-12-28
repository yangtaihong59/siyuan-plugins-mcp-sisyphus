<script lang="ts">
    import type { ToolConfig } from '@/core/config';
    import { annotationFeatures, blocker, otherFeatures, resolveReview, reviewFeatures, reviewKeys,
        type ReviewFeature, type ReviewPreferences } from '../../plugin/builtin-features';
    import { ICON_SVGS } from '../mcp-config-tabs';

    export let preferences: ReviewPreferences;
    export let ai: ToolConfig['annotation'];
    export let other: Record<typeof otherFeatures[number]['id'], boolean>;
    export let getLabel: (key: string, fallback: string) => string;
    export let onChanged: (event: CustomEvent<{key: string; value: boolean}>) => Promise<void>;

    type Choice = {id: string; setting: string; checked: boolean; needs?: string};
    type Group = Choice & {icon: string; children: Choice[]; hint?: string};
    const label = (key: string) => getLabel('features_' + key, key);
    let opened: Record<string,boolean> = {notes: true};
    let saving = false;
    let error = '';
    function reviewChoice(key: ReviewFeature, prefs: ReviewPreferences, active: ReviewPreferences): Choice {
        return {id: key, setting: 'review__' + key, checked: prefs[key], needs: blocker(key, active)};
    }
    function desktopGroups(prefs: ReviewPreferences, active: ReviewPreferences): Group[] {
        return reviewKeys.flatMap(key => {
            const entry = reviewFeatures[key];
            if (!('icon' in entry)) return [];
            const children = reviewKeys.filter(k => {
                const item = reviewFeatures[k];
                return 'parent' in item && item.parent === key;
            }).map(k => reviewChoice(k, prefs, active));
            return [{...reviewChoice(key, prefs, active), icon: entry.icon, children}];
        });
    }
    $: active = resolveReview(preferences, ai);
    $: noActions = !Object.values(ai.actions).some(Boolean);
    $: aiGroup = {
        id: 'ai', icon: 'puzzle', setting: 'annotation__enabled', checked: ai.enabled,
        hint: noActions ? label('none') : undefined,
        children: annotationFeatures.map(item => ({
            id: item.id, setting: item.setting,
            checked: item.id === 'replace' ? ai.allowReplacement !== false : ai.actions[item.id],
            needs: !ai.enabled && !noActions ? 'ai' : 'requires' in item && !ai.actions[item.requires] ? item.requires : undefined,
        })),
    } satisfies Group;
    $: groups = [
        {title: 'desktop', entries: desktopGroups(preferences, active)},
        {title: 'access', entries: [aiGroup]},
        {title: 'other', entries: otherFeatures.map(item => ({...item, checked: other[item.id], children: [], hint: label(item.id + 'Hint')}))},
    ] as {title: string; entries: Group[]}[];
    function summary(group: Group) {
        if (group.hint) return group.hint;
        if (group.needs) return label('paused');
        if (!group.checked) return label('off');
        const names = group.children.filter(c => c.checked && !c.needs).map(c => label(c.id + 'Short'));
        if (group.id !== 'ai') names.unshift(label(group.id + 'Base'));
        return names.join(' · ');
    }
    async function change(input: HTMLInputElement, key: string) {
        const value = input.checked;
        saving = true;
        error = '';
        try { await onChanged(new CustomEvent('changed', {detail: {key, value}})); }
        catch (e) { error = String(e); input.checked = !value; }
        finally { saving = false; }
    }
</script>

<div class="features">
    {#if error}<div role="alert">{error}</div>{/if}
    {#each groups as section (section.title)}
        <section>
            <div class="section-heading">
                <div>
                    <h3>{label(section.title)}</h3>
                    {#if section.title === 'desktop'}
                        <p aria-live="polite">{!preferences.desktop ? label('desktopOff') : active.notes && active.reading ? label('desktopHint')
                            : active.notes ? label('onlyNotes') : active.reading ? label('onlyReading') : label('empty')}</p>
                    {:else if section.title === 'access'}<p>{label('aiHint')}</p>{/if}
                </div>
                {#if section.title === 'desktop'}
                    <input class="b3-switch" type="checkbox" data-feature="desktop" aria-label={label('desktop')} checked={preferences.desktop}
                        disabled={saving} on:change={e => change(e.currentTarget, 'review__desktop')}/>
                {/if}
            </div>
            {#each section.entries as item (item.id)}
                {@const collapsible = item.children.length > 0}
                {@const expanded = opened[item.id] ?? (item.id === 'ai' && noActions)}
                <div class="feature" class:running={item.checked && !item.needs}>
                    <div class="feature-heading">
                        <span class="symbol" aria-hidden="true">{@html ICON_SVGS[item.icon]}</span>
                        {#if collapsible}
                            <button type="button" data-expand={item.id} aria-expanded={expanded} aria-controls={'features-' + item.id}
                                on:click={() => opened[item.id] = !expanded}>
                                <span><strong>{label(item.id)}</strong><small aria-live="polite">{summary(item)}</small></span>
                                <span class="chevron" aria-hidden="true"></span>
                            </button>
                        {:else}
                            <label for={'feature-' + item.id}><strong>{label(item.id)}</strong><small>{item.hint}</small></label>
                        {/if}
                        <input type="checkbox" class="b3-switch" id={'feature-' + item.id} data-feature={item.id}
                            checked={item.checked} disabled={saving || !!item.needs || (item.id === 'ai' && noActions)}
                            aria-label={label(item.id)} on:change={e => change(e.currentTarget, item.setting)}/>
                    </div>
                    {#if collapsible}
                        <div class="options" id={'features-' + item.id} hidden={!expanded}>
                            {#each item.children as child (child.id)}
                                <label class:blocked={child.needs}>
                                    <span>{label(child.id)}
                                        {#if child.needs}<small>{label('blocked').replace('{name}',label(item.needs ?? child.needs))}</small>{/if}
                                    </span>
                                    <input type="checkbox" class="b3-switch" data-feature={child.id} checked={child.checked}
                                        disabled={saving || !!child.needs} on:change={e => change(e.currentTarget,child.setting)}/>
                                </label>
                            {/each}
                        </div>
                    {/if}
                </div>
            {/each}
        </section>
    {/each}
</div>

<style lang="scss">@use './FeaturesPanel';</style>
