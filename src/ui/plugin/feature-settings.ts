import type { Plugin } from 'siyuan';
import type { ToolConfig } from '../../core/config';
import { loadPersistedPermissionDisplaySettings, loadPersistedPuppySettings, loadPersistedToolConfig,
    loadPersistedVersionControlSettings, type PuppySettings, type VersionControlSettings, type PermissionDisplaySettings } from '../setting/tool-config-storage';
import { loadReviewPreferences, resolveReview, type ReviewPreferences, type ReviewState } from './builtin-features';
import type { NoteReviewFeature } from './note-review-feature';

type AnnotationConfig = ToolConfig['annotation'];
type Snapshot = {
    config: ToolConfig;
    preferences: ReviewPreferences;
    puppy: PuppySettings;
    version: VersionControlSettings;
    tree: PermissionDisplaySettings;
};

// Messages carry no settings or permissions. Always reread the receiving
// workspace, including on sync, without restarting the HTTP worker.
export class FeatureSettings {
    private channel?: BroadcastChannel;
    private revision = 0;
    private started = false;
    private starting?: Promise<void>;
    private current?: ReviewState;
    private readonly subscribers = new Set<(snapshot: Snapshot) => void>();

    constructor(private plugin: Plugin, private review: NoteReviewFeature,
        private applyOthers: (value: Snapshot) => void) {}

    async start(ai: AnnotationConfig) {
        this.started = true;
        const revision = ++this.revision;
        try {
            if (!this.channel && typeof window.BroadcastChannel === 'function') {
                this.channel = new window.BroadcastChannel(this.plugin.name + '-features');
                this.channel.onmessage = () => void this.reload();
            }
        } catch (error) {
            console.warn('[Sisyphus] Failed to open the feature settings channel', error);
        }

        // Publish the startup promise before the first read can trigger a sync callback.
        const starting = Promise.resolve().then(async () => {
            const preferences = await loadReviewPreferences(this.plugin, ai.enabled);
            if (revision === this.revision) this.apply(resolveReview(preferences, ai));
        });
        this.starting = starting;
        try {
            await starting;
        } finally {
            if (this.starting === starting) this.starting = undefined;
        }
    }

    subscribe(fn: (snapshot: Snapshot) => void) {
        this.subscribers.add(fn);
        return () => { this.subscribers.delete(fn); };
    }

    private apply(state: ReviewState) {
        if (JSON.stringify(this.current) === JSON.stringify(state)) return;
        const wasActive = this.current?.notes || this.current?.reading;
        this.current = state;
        if (state.notes || state.reading) this.review.register(state);
        else if (wasActive || wasActive === undefined) this.review.disable();
    }

    changed(preferences?: ReviewPreferences, ai?: AnnotationConfig) {
        if (!this.started || (!this.current && (!preferences || !ai))) return;
        ++this.revision;
        if (preferences && ai) this.apply(resolveReview(preferences, ai));
        this.channel?.postMessage('changed');
    }

    async reload() {
        if (!this.started) return;
        if (this.starting) {
            const revision = this.revision;
            await this.starting.catch(() => undefined);
            if (!this.started || revision !== this.revision) return;
        }
        const revision = ++this.revision;
        try {
            const [config, puppy, version, tree] = await Promise.all([loadPersistedToolConfig(this.plugin),
                loadPersistedPuppySettings(this.plugin), loadPersistedVersionControlSettings(this.plugin),
                loadPersistedPermissionDisplaySettings(this.plugin)]);
            if (revision !== this.revision) return;
            const preferences = await loadReviewPreferences(this.plugin, config.annotation.enabled);
            if (revision !== this.revision) return;
            const snapshot = {config, preferences, puppy, version, tree};
            this.apply(resolveReview(preferences, config.annotation));
            this.applyOthers(snapshot);
            for (const fn of this.subscribers) fn(snapshot);
        } catch (error) { console.warn('[Sisyphus] Failed to refresh feature settings', error); }
    }

    dispose() {
        this.started = false;
        this.starting = undefined;
        ++this.revision;
        this.current = undefined;
        this.subscribers.clear();
        const channel = this.channel;
        this.channel = undefined;
        try {
            if (channel) {
                channel.onmessage = null;
                channel.close();
            }
        } finally {
            this.review.unregister();
        }
    }
}
