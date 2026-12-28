import { describe, expect, it, vi } from 'vitest';
import { buildDefaultToolConfig, normalizeToolConfig } from '@/core/config';
import {
    FeatureLifecycle, loadReviewPreferences, normalizeReviewPreferences, resolveReview,
    reviewKeys, saveReviewPreferences,
} from '@/ui/plugin/builtin-features';

describe('built-in review features', () => {
    const ai = buildDefaultToolConfig().annotation;
    it('migrates the old combined switch once and persists independent choices', async () => {
        const data = new Map<string, unknown>();
        const storage = {
            loadData: async (name: string) => data.get(name),
            saveData: vi.fn(async (name: string, value: unknown) => { data.set(name, value); }),
        };
        const prefs = await loadReviewPreferences(storage, false);
        expect(prefs.desktop).toBe(false);
        expect(await loadReviewPreferences(storage, true)).toEqual(prefs);
        expect(storage.saveData).toHaveBeenCalledTimes(1);
        await saveReviewPreferences(storage, {...prefs, desktop: true, quick: false});
        expect(await loadReviewPreferences(storage, false)).toMatchObject({desktop: true, quick: false});
    });

    it('pauses dependent features without changing their preferences or AI access', () => {
        const prefs = normalizeReviewPreferences({highlight: false, quick: false, readKeys: 'bad'});
        expect(resolveReview(prefs, ai)).toMatchObject({lines: false, quick: false, readKeys: true, round: true});
        expect(resolveReview({...prefs, highlight: true}, ai)).toMatchObject({lines: true, quick: false});
        expect(prefs.lines).toBe(true);
        const disabled = resolveReview({...prefs, desktop: false}, ai);
        expect(reviewKeys.every(k => !disabled[k])).toBe(true);
        expect(disabled.canRequestReply).toBe(true);
        const readingOnly = resolveReview({...prefs, notes: false}, ai);
        expect(readingOnly).toMatchObject({reading: true, remind: true, readDiff: true, shortcut: false, round: false, menu: false});
    });

    it('shares AI settings with the tool gate while keeping desktop modules independent', () => {
        const prefs = normalizeReviewPreferences({});
        const config = buildDefaultToolConfig();
        delete config.annotation.allowReplacement;
        expect(normalizeToolConfig(config).annotation.allowReplacement).toBe(true);
        config.annotation.allowReplacement = false;
        const saved = normalizeToolConfig(config).annotation;
        expect(resolveReview(prefs, saved)).toMatchObject({canRequestReply: true, canReplace: false});
        for (const access of [{...ai, enabled: false}, {...ai, actions: {...ai.actions, list: false}},
            {...ai, actions: {...ai.actions, reply: false}}]) {
            expect(resolveReview(prefs, access)).toMatchObject({notes: true, reading: true, canRequestReply: false, canReplace: false});
        }
    });

    it('mounts once and cleans up children before their parent, including repeated toggles', () => {
        const calls: string[] = [];
        const mount = (name: string) => () => {
            calls.push('+' + name);
            return () => { calls.push('-' + name); };
        };
        const features = new FeatureLifecycle({notes: mount('notes'), quick: mount('quick')});
        features.sync({notes: true, quick: true});
        features.sync({notes: true, quick: true});
        features.sync({notes: true});
        features.sync({notes: true, quick: true});
        features.dispose();
        features.dispose();
        expect(calls).toEqual(['+notes', '+quick', '-quick', '+quick', '-quick', '-notes']);
    });
});
