import { describe, expect, it } from 'vitest';
import { buildDefaultToolConfig, TOOL_CATEGORIES } from '@/core/config';
import { calculateMcpInitialTokenCost } from '@/mcp/mcp-initial-cost';
import { buildServerInstructions } from '@/core/server-instructions';
import { listAllTools, TOOL_REGISTRY } from '@/mcp/tool-registry';
import { readHelpResource } from '@/mcp/resources';
import { AV_VARIANTS } from '@/tools/av';
import { DOCUMENT_VARIANTS } from '@/tools/document';
import { getRegisteredActionSchemas, validateRegisteredToolArguments } from '@/tools/internal/define-tool';
import { buildActionHelp } from '@/tools/internal/help-render';
import { createMockClient } from '../../helpers/mock-client';
import { createMockPermissionManager } from '../../helpers/mock-permissions';
import { parseResult } from '../../helpers/parse-result';

describe('MCP progressive disclosure contract', () => {
    it.each([false, true])('bounds the real serialized mount payload (all static actions: %s)', (allActions) => {
        const config = buildDefaultToolConfig();
        if (allActions) for (const category of TOOL_CATEGORIES) {
            config[category].enabled = true;
            for (const action of Object.keys(config[category].actions)) config[category].actions[action] = true;
        }
        const tools = listAllTools(config);
        const instructions = buildServerInstructions(config).trim();
        const payload = JSON.stringify({ tools });
        const cost = calculateMcpInitialTokenCost(config);
        expect(tools).toHaveLength(TOOL_CATEGORIES.filter(key => config[key].enabled).length);
        expect(cost.mcpInitialChars).toBe(instructions.length + payload.length);
        expect(instructions.length).toBeLessThan(4_000);
        expect(cost.mcpInitialChars).toBeLessThan(allActions ? 66_000 : 64_000);
        expect(JSON.stringify(tools.find(tool => tool.name === 'av')).length).toBeLessThan(12_500);
        expect(payload).not.toContain('x-sisyphus-actionSchemas');
        expect(payload).not.toContain('Parameter contract per action');
        expect(payload).not.toContain('[Required by');
    });

    it('keeps the default mount budget with one-step writes enabled', () => {
        const config = buildDefaultToolConfig();
        const before = calculateMcpInitialTokenCost(config).mcpInitialChars;
        config.writeSafety.oneStep = 'low_risk';
        const tools = listAllTools(config);
        const instructions = buildServerInstructions(config).trim();
        const cost = calculateMcpInitialTokenCost(config);
        expect(cost.mcpInitialChars).toBe(instructions.length + JSON.stringify({ tools }).length);
        expect(cost.mcpInitialChars).toBeGreaterThan(before);
        expect(instructions.length).toBeLessThan(4_000);
        expect(cost.mcpInitialChars).toBeLessThan(64_000);
        expect(JSON.stringify(tools.find(tool => tool.name === 'av')).length).toBeLessThan(12_500);
    });

    it('serves the complete collapsed filter schema through both help routes', async () => {
        const config = buildDefaultToolConfig();
        const schema = AV_VARIANTS.find(variant => variant.action === 'update_view')!.schema;
        const mounted = listAllTools(config).find(tool => tool.name === 'av')!.inputSchema as any;
        expect(JSON.stringify(mounted.properties.filters).length).toBeLessThan(400);
        const client = createMockClient();
        const help = parseResult(await TOOL_REGISTRY.av.callTool(client,
            { action: 'help', topic: 'update_view' }, config.av, createMockPermissionManager())) as any;
        expect(help.parameters).toEqual(schema);
        expect(help.parameters.properties.filters.items.properties.operator.enum).toContain('Contains');
        const resource = readHelpResource('siyuan://help/action/av/update_view')!;
        const schemaText = resource.text.split('## Parameter schema\n\n')[1].split('```json\n')[1].split('\n```')[0];
        expect(JSON.parse(schemaText)).toEqual(schema);
        expect(client.request).not.toHaveBeenCalled();
    });

    it('still rejects malformed nested filters before issuing write credentials', async () => {
        const config = buildDefaultToolConfig();
        const args = { action: 'update_view', avID: 'av-1', blockID: 'db-1', viewID: 'view-1',
            filters: [{ combination: 'and', filters: [{ operator: '=' }] }] };
        expect(() => validateRegisteredToolArguments('av', args)).toThrow();
        expect(() => validateRegisteredToolArguments('av', { ...args,
            filters: [{ combination: 'and', filters: [{ column: 'key-1', operator: '=' }] }],
        })).not.toThrow();
        const client = createMockClient();
        const result = await TOOL_REGISTRY.av.callTool(client, args, config.av, createMockPermissionManager());
        expect(result.isError).toBe(true);
        expect(client.request).not.toHaveBeenCalled();
    });

    it('resolves every collapsed parameter to complete enabled action help without reading notes', async () => {
        const config = buildDefaultToolConfig();
        const schemas = getRegisteredActionSchemas();
        const client = createMockClient();
        const permissions = createMockPermissionManager();
        let checked = 0;
        for (const tool of listAllTools(config)) {
            const mounted = tool.inputSchema as any;
            const collapsed = Object.entries(mounted.properties).filter(([, value]: [string, any]) =>
                value.description?.includes('Read action="help", topic="<action>"'));
            if (collapsed.length === 0) continue;
            for (const action of mounted.properties.action.enum) {
                if (action === 'help') continue;
                const schema = schemas[tool.name]?.[action] as any;
                if (!collapsed.some(([field]) => schema?.properties?.[field])) continue;
                const help = parseResult(await TOOL_REGISTRY[tool.name].callTool(client,
                    { action: 'help', topic: action }, config[tool.name], permissions)) as any;
                expect(help.parameters, `${tool.name}.${action}`).toEqual(schema);
                const resource = readHelpResource(help.fullDocResource)!;
                const schemaText = resource.text.split('## Parameter schema\n\n')[1].split('```json\n')[1].split('\n```')[0];
                expect(JSON.parse(schemaText), help.fullDocResource).toEqual(schema);
                checked++;
            }
        }
        expect(checked).toBeGreaterThan(0);
        expect(client.request).not.toHaveBeenCalled();
    });

    it('serves the advertised layout help without requiring resource support', async () => {
        const config = buildDefaultToolConfig();
        const client = createMockClient();
        const help = parseResult(await TOOL_REGISTRY.fs.callTool(client,
            { action: 'help', topic: 'ai-layout-guide' }, config.fs, createMockPermissionManager())) as any;
        expect(help.text).toBe(readHelpResource('siyuan://help/ai-layout-guide')!.text);
        expect(client.request).not.toHaveBeenCalled();
    });

    it('keeps alternate required shapes and examples in document create help', () => {
        const help = buildActionHelp('document', 'create', DOCUMENT_VARIANTS);
        expect(help.requiredFields).toEqual([['notebook', 'path'], ['notebook', 'parentPath', 'title'], ['notebook', 'docs']]);
        expect(help.example).toEqual(expect.objectContaining({
            action: 'create', notebook: expect.any(String), path: expect.any(String),
        }));
        const resource = readHelpResource('siyuan://help/action/document/create')!.text;
        expect(resource).toContain('notebook + path');
        expect(resource).toContain('notebook + parentPath + title');
    });

    it('preserves the original root and reference targets in action help', () => {
        const schema = { type: 'object', properties: { action: { const: 'read' }, node: { $ref: '#/$defs/node' } },
            required: ['action', 'node'], $defs: { node: { type: 'object', properties: { parent: { $ref: '#' } } } } };
        expect(buildActionHelp('fs', 'read', [{ action: 'read', schema }]).parameters).toEqual(schema);
    });

    it('keeps disabled actions out of listing and inline help', async () => {
        const config = buildDefaultToolConfig();
        config.av.actions.update_view = false;
        const mounted = listAllTools(config).find(tool => tool.name === 'av')!;
        expect((mounted.inputSchema as any).properties.action.enum).not.toContain('update_view');
        expect(mounted.description).not.toContain('update_view(');
        const result = await TOOL_REGISTRY.av.callTool(createMockClient(),
            { action: 'help', topic: 'update_view' }, config.av, createMockPermissionManager());
        expect(result.isError).toBe(true);
    });
});
