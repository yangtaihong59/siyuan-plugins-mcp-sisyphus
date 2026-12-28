import type { ToolConfig } from '../../core/config';
import { isRecord } from '../../shared/record';

// Definitions are ordered parent first. The settings panel and renderer both
// resolve the same dependency graph. Stored preferences never contain a pause.
export const reviewFeatures = {
    desktop: {initial: true},
    notes: {initial: true, parent: 'desktop', icon: 'annotation'},
    quick: {initial: true, parent: 'notes'},
    menu: {initial: true, parent: 'notes'},
    shortcut: {initial: true, parent: 'notes'},
    highlight: {initial: true, parent: 'notes'},
    lines: {initial: true, parent: 'notes', requires: 'highlight'},
    round: {initial: true, parent: 'notes'},
    step: {initial: true, parent: 'notes'},
    reading: {initial: true, parent: 'desktop', icon: 'book'},
    remind: {initial: true, parent: 'reading'},
    readDiff: {initial: true, parent: 'reading'},
    readKeys: {initial: true, parent: 'reading'},
} as const;
export type ReviewFeature = keyof typeof reviewFeatures;
export type ReviewPreferences = Record<ReviewFeature, boolean>;
export type ReviewState = ReviewPreferences & {canRequestReply: boolean; canReplace: boolean};
export const reviewKeys = Object.keys(reviewFeatures) as ReviewFeature[];

export const otherFeatures = [
    {id: 'version', icon: 'history', setting: 'versionControl__enabled'},
    {id: 'puppy', icon: 'paw', setting: 'puppy__visible'},
    {id: 'tree', icon: 'lock', setting: 'permissionDisplay__showInFileTree'},
] as const;

export const annotationFeatures = [
    {id: 'list', setting: 'annotation__action__list'},
    {id: 'update', setting: 'annotation__action__update'},
    {id: 'reply', setting: 'annotation__action__reply'},
    {id: 'replace', setting: 'annotation__allowReplacement', requires: 'reply'},
] as const;

const storageName = 'reviewFeatures';
type Storage = {loadData(name: string): Promise<unknown>; saveData(name: string, data: unknown): Promise<void>};

export function normalizeReviewPreferences(raw: unknown, legacyEnabled = true): ReviewPreferences {
    const values = isRecord(raw) ? raw : {};
    const result = {} as ReviewPreferences;
    for (const key of reviewKeys) {
        const saved = values[key];
        result[key] = typeof saved === 'boolean' ? saved : key === 'desktop' ? legacyEnabled : reviewFeatures[key].initial;
    }
    return result;
}

export async function loadReviewPreferences(storage: Storage, legacyEnabled: boolean) {
    const raw = await storage.loadData(storageName);
    const preferences = normalizeReviewPreferences(raw, legacyEnabled);
    // Persist the migration before any subsequent MCP-only switch can change
    // the old value. Older clients disabled the whole dock via annotation.enabled.
    if (!isRecord(raw) || typeof raw.desktop !== 'boolean') await storage.saveData(storageName, preferences);
    return preferences;
}

export async function saveReviewPreferences(storage: Storage, preferences: ReviewPreferences) {
    await storage.saveData(storageName, normalizeReviewPreferences(preferences));
}

export function blocker(key: ReviewFeature, enabled: ReviewPreferences): ReviewFeature | undefined {
    const feature = reviewFeatures[key];
    if ('parent' in feature && !enabled[feature.parent]) return feature.parent;
    if ('requires' in feature && !enabled[feature.requires]) return feature.requires;
}

export function resolveReview(preferences: ReviewPreferences, ai: ToolConfig['annotation']): ReviewState {
    const enabled = {...preferences};
    for (const key of reviewKeys) if (blocker(key, enabled)) enabled[key] = false;
    const canRequestReply = ai.enabled && ai.actions.list && ai.actions.reply;
    return {...enabled, canRequestReply, canReplace: canRequestReply && ai.allowReplacement !== false};
}

// Reconcile only changed features. Each mount owns its teardown and children
// release their resources before a shared dependency is stopped.
type Dispose = () => void;
export class FeatureLifecycle<K extends string> {
    private active = new Map<K, Dispose>();
    constructor(private mounts: Partial<Record<K, () => Dispose>>) {}
    sync(state: Partial<Record<K, boolean>>) {
        const keys = Object.keys(this.mounts) as K[];
        for (const key of [...keys].reverse()) {
            if (state[key] || !this.active.has(key)) continue;
            const stop = this.active.get(key);
            this.active.delete(key);
            stop();
        }
        for (const key of keys) {
            if (state[key] && !this.active.has(key)) this.active.set(key, this.mounts[key]());
        }
    }
    dispose() { this.sync({}); }
}
