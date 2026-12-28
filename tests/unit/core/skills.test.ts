import { TOOL_REGISTRY } from '@/mcp/tool-registry';
import { buildDefaultToolConfig } from '@/core/config';
import { describe, expect, it } from 'vitest';

import {
    MCP_SKILLS,
    getMcpPrompt,
    listMcpPrompts,
    renderMcpSkillIndex,
} from '@/core/skills';
import {
    ANNOTATION_VARIANTS,
    MEMORY_VARIANTS,
    AV_VARIANTS,
    BLOCK_VARIANTS,
    DOCUMENT_VARIANTS,
    EXTENSION_VARIANTS,
    FILE_VARIANTS,
    FLASHCARD_VARIANTS,
    FS_VARIANTS,
    NOTEBOOK_VARIANTS,
    SEARCH_VARIANTS,
    SYSTEM_VARIANTS,
    TAG_VARIANTS,
    TIMELINE_VARIANTS,
} from '@/tools/index';
import { scenarios } from '../../../skills/source/scenarios.mjs';

const variantsByTool: Record<string, Array<{ action: string; schema: Record<string, any> }>> = {
    annotation: ANNOTATION_VARIANTS,
    memory: MEMORY_VARIANTS,
    av: AV_VARIANTS,
    block: BLOCK_VARIANTS,
    document: DOCUMENT_VARIANTS,
    extension: EXTENSION_VARIANTS,
    file: FILE_VARIANTS,
    flashcard: FLASHCARD_VARIANTS,
    fs: FS_VARIANTS,
    notebook: NOTEBOOK_VARIANTS,
    search: SEARCH_VARIANTS,
    system: SYSTEM_VARIANTS,
    tag: TAG_VARIANTS,
    timeline: TIMELINE_VARIANTS,
};

describe('core/skills', () => {
    it('embeds valid MCP skills without CLI invocation examples', () => {
        expect(MCP_SKILLS).toHaveLength(scenarios.length);
        expect(new Set(MCP_SKILLS.map((skill) => skill.name)).size).toBe(scenarios.length);
        expect(new Set(MCP_SKILLS.map((skill) => skill.promptName)).size).toBe(scenarios.length);

        for (const skill of MCP_SKILLS) {
            expect(skill.text).toContain(`name: ${skill.name}`);
            expect(skill.text).not.toMatch(/\bsiyuan-sisyphus\s+(fs|notebook|document|block|annotation|av|file|search|tag|timeline|system|flashcard|mascot|feedback)\b/);
        }
    });

    it('renders a discoverable index and scenario prompts', () => {
        const index = renderMcpSkillIndex();
        const prompts = listMcpPrompts();
        const prompt = getMcpPrompt('siyuan_create_edit', 'Append a summary.');

        expect(index).toContain('siyuan://help/action/{tool}/{action}');
        expect(prompts).toHaveLength(scenarios.length);
        expect(index).toContain('siyuan-mcp-timeline');
        expect(prompts).toContainEqual(expect.objectContaining({ name: 'siyuan_timeline' }));
        expect(prompts.find((item) => item.name === 'siyuan_create_edit')?.arguments).toEqual([
            expect.objectContaining({ name: 'task', required: false }),
        ]);
        expect(prompt?.messages[0].content.text).toContain('Append a summary.');
        expect(prompt?.messages[0].content.text).toContain('name: siyuan-mcp-create-edit');
        expect(getMcpPrompt('unknown')).toBeNull();
    });

    it('keeps import migration guidance generic and explicit about unsupported native gaps', () => {
        const skill = MCP_SKILLS.find((candidate) => candidate.name === 'siyuan-mcp-import-migration');
        expect(skill?.text).toContain('caller-preprocessed Markdown');
        expect(skill?.text).toContain('does not parse arbitrary local files');
        expect(skill?.text).toContain('NodeCallout');
        expect(skill?.text).toContain('Schema/data PASS never implies functional or presentation completion');
        expect(skill?.text).toContain('FLO.W');
        expect(skill?.text).not.toContain('exam/question-bank');
        expect(skill?.text).not.toContain('/Users/');
        expect(skill?.text).not.toMatch(/[A-Z]:\\/);
    });

    it('keeps visual asset guidance semantic and explicit about UI acceptance', () => {
        const skill = MCP_SKILLS.find((candidate) => candidate.name === 'siyuan-mcp-visual-assets');
        expect(skill?.text).toContain('data-chart-key');
        expect(skill?.text).toContain('NodeHTMLBlock');
        expect(skill?.text).toContain('real SiYuan UI review');
        expect(skill?.text).toContain('does not add a picture-generation tool');
        expect(skill?.text).not.toContain('/Users/');
        expect(skill?.text).not.toContain('qlmanage');
        expect(skill?.text).not.toContain('sips');
    });

    it('keeps every structured example aligned with the live action schemas', () => {
        for (const scenario of scenarios) {
            for (const [callName, call] of Object.entries(scenario.calls) as Array<[string, { tool: string; action: string; args: Record<string, unknown> }]>) {
                const helpSchema = call.action === 'help'
                    ? TOOL_REGISTRY[call.tool].listTools(buildDefaultToolConfig()[call.tool])[0]
                        .inputSchema['x-sisyphus-actionSchemas'].find((schema) => schema.properties?.action?.const === 'help')
                    : undefined;
                const variant = helpSchema ? { schema: helpSchema } : variantsByTool[call.tool]?.find((item) => item.action === call.action);
                if (helpSchema) expect(helpSchema.properties.topic.enum).toContain(call.args.topic);
                expect(variant, `${scenario.id}.${callName} action`).toBeDefined();

                const properties = variant?.schema.properties ?? {};
                for (const key of Object.keys(call.args)) {
                    expect(properties, `${scenario.id}.${callName} field ${key}`).toHaveProperty(key);
                }
                for (const required of variant?.schema.required ?? []) {
                    if (required === 'action') continue;
                    expect(call.args, `${scenario.id}.${callName} required ${required}`).toHaveProperty(required);
                }
            }
        }
    });
});
