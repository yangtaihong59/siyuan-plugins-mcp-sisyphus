import { queryMemory } from '../../core/memory-query';
import { reviewMemory } from '../../core/memory-review';
import { parseMemoryBinding } from '../../core/memory-scope';
import type { ToolConfig } from '../../core/config';
import type { ToolActionHandler } from '../internal/define-tool';
import { createJsonResult } from '../internal/shared';
import { prepareMemoryWrite } from './write';
import * as schema from './schemas';

export const readMemory: ToolActionHandler = async ({ client, permMgr, categoryConfig, rawArgs }) => {
    const config = categoryConfig as ToolConfig['memory'];
    const binding = parseMemoryBinding(config.binding);
    if (!binding || !permMgr.canRead(binding.notebookId)) throw new Error('Missing or unreadable memory space.');
    if (rawArgs.action === 'projects') {
        schema.projects.parse(rawArgs);
        return createJsonResult({ projects: binding.entries.map(e => e.name) });
    }
    if (rawArgs.action === 'review') return createJsonResult(await reviewMemory(client, permMgr, binding, schema.review.parse(rawArgs)));
    const args = rawArgs.action === 'boot' ? schema.boot.parse(rawArgs) : schema.recall.parse(rawArgs);
    return createJsonResult(await queryMemory(client, permMgr, config, args));
};

export const writeMemory: ToolActionHandler = async ({ client, permMgr, categoryConfig, rawArgs }) => {
    const plan = await prepareMemoryWrite(client, permMgr, categoryConfig as ToolConfig['memory'], rawArgs);
    return plan.execute();
};
