import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { reviewMemory } from '@/core/memory-review';
import { queryMemory } from '@/core/memory-query';
import { normalizeToolConfig } from '@/core/config';
import { binding, orderedMemoryKernel } from '../../helpers/memory-kernel';
import { createMockPermissionManager } from '../../helpers/mock-permissions';

it('returns a complete review excerpt with headings and paragraphs in kernel order', async () => {
    const body = '先给出背景。\n\n## 回答偏好\n\n我喜欢先看结论。\n\n请保留这一段。';
    const {db, client, documentID} = orderedMemoryKernel(body, binding.pending);
    try {
        expect((await reviewMemory(client, createMockPermissionManager(), binding, {})).items).toMatchObject([
            {documentID, excerpt: body, truncated: false},
        ]);
    } finally { db.close(); }
});

it('marks review excerpts that exceed the preview budget', async () => {
    const body = '## 回答偏好\n\n' + '我喜欢先看结论。'.repeat(50) + '\n\n请保留这一段。';
    const {db, client} = orderedMemoryKernel(body, binding.pending);
    try {
        const [item] = (await reviewMemory(client, createMockPermissionManager(), binding, {})).items;
        expect(item.excerpt).toBe(body.slice(0, 320));
        expect(item.truncated).toBe(true);
    } finally { db.close(); }
});

it('never reads review bodies without notebook access or when the live path leaves the queue', async () => {
    const {db, client, documentID, livePaths} = orderedMemoryKernel('不应读取。', binding.pending);
    try {
        await expect(reviewMemory(client, createMockPermissionManager({canRead: () => false}), binding, {}))
            .rejects.toThrow('not readable');
        livePaths.set(documentID, '/' + [binding.rootId, binding.core, documentID].join('/') + '.sy');
        expect((await reviewMemory(client, createMockPermissionManager(), binding, {})).items).toEqual([]);
        expect(client.requestRead.mock.calls.some(([endpoint]) => endpoint === '/api/block/getBlockKramdown')).toBe(false);
    } finally { db.close(); }
});

const ial = '{: id="20261220000000-0000101" updated="20261220000000"}';
const reorderedIal = '{: updated="20261220000000" id="20261220000000-0000102"}';
const cases = [
    {
        label: 'inline list attributes',
        kramdown: `- ${ial}先看结论\n  ${reorderedIal}\n- ${reorderedIal}用中文`,
        body: '- 先看结论\n- 用中文',
    },
    {
        label: 'attributes with updated before id',
        kramdown: `正文\n${reorderedIal}`,
        body: '正文',
    },
    {
        label: 'a code fence opening inside an attributed list item',
        kramdown: ['- ' + ial + '```text', '  ' + ial, '  ```', '  ' + reorderedIal, ial, '', '后文', reorderedIal].join('\n'),
        body: ['- ```text', '  ' + ial, '  ```', '', '后文'].join('\n'),
    },
    {
        label: 'a complete formula on one line in an attributed list item',
        kramdown: ['- ' + ial + '$$x$$', '  ' + reorderedIal, '- ' + ial + '下一项', reorderedIal].join('\n'),
        body: '- $$x$$\n- 下一项',
    },
    {
        label: 'triple-backtick inline code followed by an attribute line',
        kramdown: ['- ' + ial + '```inline```', '  ' + reorderedIal, '- ' + ial + '下一项'].join('\n'),
        body: '- ```inline```\n- 下一项',
    },
    {
        label: 'a quoted task list and a math fence',
        kramdown: [`> - [x] ${ial}检查`, `>   ${reorderedIal}`, '', '$$', ial, '$$', reorderedIal].join('\n'),
        body: ['> - [x] 检查', '', '$$', ial, '$$'].join('\n'),
    },
];
const config = normalizeToolConfig({ memory: { enabled: true, binding } }).memory;
const permissions = createMockPermissionManager();

// Captured by querying block Kramdown in a disposable SiYuan 3.8.12 workspace.
const kernelCases: typeof cases = JSON.parse(readFileSync(
    new URL('../../fixtures/memory-kramdown-3.8.12.json', import.meta.url), 'utf8',
));

it.each([...cases, ...kernelCases])('cleans $label in the boot and review excerpts', async ({body, kramdown}) => {
    const core = orderedMemoryKernel(body, binding.core, kramdown);
    const pending = orderedMemoryKernel(body, binding.pending, kramdown);
    try {
        const boot = await queryMemory(core.client, permissions, config, {action: 'boot'});
        const review = await reviewMemory(pending.client, permissions, binding, {});
        expect(boot).toMatchObject({items: [{excerpt: body}], truncated: false});
        expect(review.items).toMatchObject([{excerpt: body, truncated: false}]);
    } finally {
        core.db.close();
        pending.db.close();
    }
});
