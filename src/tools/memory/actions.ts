import { defineActionSpecs, mutation, read } from '../../core/action-spec';

export const MEMORY_ACTION_SPECS = defineActionSpecs({
    boot: { tier: 'basic', policy: read(), defaultEnabled: true },
    recall: { tier: 'basic', policy: read(), defaultEnabled: true },
    projects: { tier: 'basic', policy: read(), defaultEnabled: true },
    remember: { tier: 'basic', policy: mutation('state'), defaultEnabled: false },
    summarize: { tier: 'basic', policy: mutation('state'), defaultEnabled: false },
    update: { tier: 'basic', policy: mutation('state'), defaultEnabled: false },
    link: { tier: 'advanced', policy: mutation('state'), defaultEnabled: false },
    review: { tier: 'advanced', policy: read(), defaultEnabled: false },
    approve: { tier: 'advanced', policy: mutation('structure'), defaultEnabled: false },
    forget: { tier: 'advanced', policy: mutation('structure'), defaultEnabled: false, dangerous: true },
    restore: { tier: 'advanced', policy: mutation('structure'), defaultEnabled: false },
});
