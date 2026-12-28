import { defineActionSpecs, mutation, read } from '../../core/action-spec';

export const ANNOTATION_ACTION_SPECS = defineActionSpecs({
    list: { tier: 'basic', policy: read(), defaultEnabled: true },
    update: { tier: 'basic', policy: mutation('state'), defaultEnabled: true },
    reply: { tier: 'basic', policy: mutation('state'), defaultEnabled: true },
});
