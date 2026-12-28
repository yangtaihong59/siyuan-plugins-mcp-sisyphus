import { describe, expect, it } from 'vitest';

import {
    buildDefaultToolConfig,
    loadToolConfigForExecution,
    loadToolConfigFromApiFileWithStatus,
    UnsupportedToolConfigVersionError,
} from '@/core/config';

const clientReading = (read: () => Promise<string>) => ({ readFile: read }) as never;

describe('shared tool-config load policy', () => {
    it('fails closed for executions on an unsupported config version', async () => {
        const client = clientReading(async () => '{"avActionsVersion":99}');
        await expect(loadToolConfigForExecution(client)).rejects.toBeInstanceOf(UnsupportedToolConfigVersionError);
        const status = await loadToolConfigFromApiFileWithStatus(client);
        expect(status).toMatchObject({ ok: false, unsupportedVersion: true });
        expect(status.config.av.enabled).toBe(false);
    });

    it('loads stored block settings with retired annotation actions', async () => {
        const client = clientReading(async () => JSON.stringify({
            block: { enabled: true, actions: { review_list: false, review_reply: false, append: false } },
        }));
        const loaded = await loadToolConfigForExecution(client);
        expect(loaded.block.actions).not.toHaveProperty('review_list');
        expect(loaded.block.actions).not.toHaveProperty('review_reply');
        expect(loaded.block.actions.append).toBe(false);
        expect(loaded.annotation).toEqual(buildDefaultToolConfig().annotation);
    });

    it('keeps the last good config across an unreadable or corrupt file', async () => {
        const previous = buildDefaultToolConfig();
        previous.block.enabled = false;
        await expect(loadToolConfigForExecution(clientReading(async () => { throw new Error('fetch failed'); }), previous)).resolves.toBe(previous);
        await expect(loadToolConfigForExecution(clientReading(async () => '{not json'), previous)).resolves.toBe(previous);
        expect((await loadToolConfigForExecution(clientReading(async () => '{not json'))).block.enabled).toBe(true);
    });
});
