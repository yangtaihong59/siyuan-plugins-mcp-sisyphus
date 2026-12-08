import { afterEach, describe, expect, it, vi } from 'vitest';

import { buildDefaultHttpServerSettings } from '@/ui/setting/tool-config-storage';
import { buildDefaultTelemetryConfig } from '@/core/telemetry-config';
import {
    generateAntigravityConfig,
    generateCodexConfig,
    generatePresetSnippet,
    getCurrentWorkspaceApiUrl,
    parseChangelogEntries,
    replacePromptTokens,
} from '@/ui/setting/mcp-config/http-server-panel-logic';
import { buildDailyHeatmap, buildHeatmapMonths, buildTelemetryItems, formatChars, formatTimestamp, getUiLocale } from '@/ui/setting/mcp-config/telemetry-panel-logic';

const label = (_key: string, fallback: string) => fallback;

describe('settings panel logic', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('renders the telemetry endpoint as a form-input "textinput" field', () => {
        const endpoint = buildTelemetryItems(buildDefaultTelemetryConfig(), label).find((item) => item.key === 'telemetry__endpoint');
        expect(endpoint?.type).toBe('textinput');
    });

    it('generates Codex TOML for HTTP with and without auth', () => {
        const settings = { ...buildDefaultHttpServerSettings(), host: '127.0.0.1' as const, port: 36806, authEnabled: false };
        expect(generateCodexConfig(settings, 'http')).toBe('[mcp_servers.siyuan-sisyphus]\nurl = "http://127.0.0.1:36806/mcp"\nenabled = true');
        expect(generateCodexConfig({ ...settings, authEnabled: true, token: 'a"b' }, 'http'))
            .toContain('http_headers = { "Authorization" = "Bearer a\\"b" }');
    });

    it('generates Antigravity mcp_config.json for HTTP/HTTPS and stdio', () => {
        const settings = { ...buildDefaultHttpServerSettings(), host: '127.0.0.1' as const, port: 36806, tlsEnabled: false, authEnabled: false, token: 'secret-token' };
        expect(JSON.parse(generatePresetSnippet(settings, 'antigravity', 'http'))).toEqual({
            mcpServers: {
                'siyuan-sisyphus': {
                    serverUrl: 'http://127.0.0.1:36806/mcp',
                },
            },
        });
        expect(JSON.parse(generateAntigravityConfig({ ...settings, tlsEnabled: true, authEnabled: true }, 'http'))).toEqual({
            mcpServers: {
                'siyuan-sisyphus': {
                    serverUrl: 'https://127.0.0.1:36806/mcp',
                    headers: {
                        Authorization: 'Bearer secret-token',
                    },
                },
            },
        });
        vi.stubGlobal('window', {
            siyuan: {
                config: {
                    system: { workspaceDir: '/workspaces/SiYuan' },
                    api: { token: 'kernel-token' },
                },
            },
        });
        expect(JSON.parse(generatePresetSnippet(settings, 'antigravity', 'stdio'))).toEqual({
            mcpServers: {
                'siyuan-sisyphus': {
                    command: 'node',
                    args: ['/workspaces/SiYuan/data/plugins/siyuan-plugins-mcp-sisyphus/mcp-server.cjs'],
                    env: {
                        SIYUAN_API_URL: 'http://127.0.0.1:6806',
                        SIYUAN_TOKEN: 'kernel-token',
                    },
                },
            },
        });
    });

    it('generates client-specific MCP configs for Claude Desktop, VS Code, Gemini/Qwen, Windsurf, Trae, Cline, Roo Code, and Zed', () => {
        vi.stubGlobal('window', {
            siyuan: {
                config: {
                    system: { workspaceDir: '/workspaces/SiYuan' },
                    api: { token: 'kernel-token' },
                },
            },
        });
        const base = { ...buildDefaultHttpServerSettings(), host: '127.0.0.1' as const, port: 36806, tlsEnabled: false, authEnabled: false, token: 'secret-token' };
        const authedHttps = { ...base, tlsEnabled: true, authEnabled: true };
        const expectedStdio = {
            command: 'node',
            args: ['/workspaces/SiYuan/data/plugins/siyuan-plugins-mcp-sisyphus/mcp-server.cjs'],
            env: { SIYUAN_API_URL: 'http://127.0.0.1:6806', SIYUAN_TOKEN: 'kernel-token' },
        };

        // Claude Desktop: mcp-remote bridge for HTTP/HTTPS, standard stdio otherwise
        expect(JSON.parse(generatePresetSnippet(base, 'claude-desktop', 'http'))).toEqual({
            mcpServers: {
                'siyuan-sisyphus': {
                    command: 'npx',
                    args: ['-y', 'mcp-remote@latest', 'http://127.0.0.1:36806/mcp'],
                },
            },
        });
        expect(JSON.parse(generatePresetSnippet({ ...base, host: '0.0.0.0' as const, authEnabled: true }, 'claude-desktop', 'http'))).toEqual({
            mcpServers: {
                'siyuan-sisyphus': {
                    command: 'npx',
                    args: ['-y', 'mcp-remote@latest', 'http://0.0.0.0:36806/mcp', '--allow-http', '--header', 'Authorization: Bearer secret-token'],
                },
            },
        });
        expect(JSON.parse(generatePresetSnippet(authedHttps, 'claude-desktop', 'http'))).toEqual({
            mcpServers: {
                'siyuan-sisyphus': {
                    command: 'npx',
                    args: ['-y', 'mcp-remote@latest', 'https://127.0.0.1:36806/mcp', '--header', 'Authorization: Bearer secret-token'],
                },
            },
        });
        expect(JSON.parse(generatePresetSnippet(base, 'claude-desktop', 'stdio'))).toEqual({
            mcpServers: { 'siyuan-sisyphus': expectedStdio },
        });

        // VS Code: top-level `servers` with explicit `type`
        expect(JSON.parse(generatePresetSnippet(authedHttps, 'vscode', 'http'))).toEqual({
            servers: {
                'siyuan-sisyphus': {
                    type: 'http',
                    url: 'https://127.0.0.1:36806/mcp',
                    headers: { Authorization: 'Bearer secret-token' },
                },
            },
        });
        expect(JSON.parse(generatePresetSnippet(base, 'vscode', 'stdio'))).toEqual({
            servers: { 'siyuan-sisyphus': { ...expectedStdio, type: 'stdio' } },
        });

        // Gemini CLI & Qwen Code: `httpUrl` for Streamable HTTP
        for (const preset of ['gemini-cli', 'qwen-code'] as const) {
            expect(JSON.parse(generatePresetSnippet(authedHttps, preset, 'http'))).toEqual({
                mcpServers: {
                    'siyuan-sisyphus': {
                        httpUrl: 'https://127.0.0.1:36806/mcp',
                        headers: { Authorization: 'Bearer secret-token' },
                    },
                },
            });
            expect(JSON.parse(generatePresetSnippet(base, preset, 'stdio'))).toEqual({
                mcpServers: { 'siyuan-sisyphus': expectedStdio },
            });
        }

        // Windsurf: `serverUrl`
        expect(JSON.parse(generatePresetSnippet(base, 'windsurf', 'http'))).toEqual({
            mcpServers: { 'siyuan-sisyphus': { serverUrl: 'http://127.0.0.1:36806/mcp' } },
        });

        // Trae (`http`), Cline (`streamableHttp`), Roo Code (`streamable-http`)
        expect(JSON.parse(generatePresetSnippet(base, 'trae', 'http'))).toEqual({
            mcpServers: { 'siyuan-sisyphus': { type: 'http', url: 'http://127.0.0.1:36806/mcp' } },
        });
        expect(JSON.parse(generatePresetSnippet(base, 'cline', 'http'))).toEqual({
            mcpServers: { 'siyuan-sisyphus': { type: 'streamableHttp', url: 'http://127.0.0.1:36806/mcp' } },
        });
        expect(JSON.parse(generatePresetSnippet(base, 'roo-code', 'http'))).toEqual({
            mcpServers: { 'siyuan-sisyphus': { type: 'streamable-http', url: 'http://127.0.0.1:36806/mcp' } },
        });

        // Zed: `context_servers`
        expect(JSON.parse(generatePresetSnippet(authedHttps, 'zed', 'http'))).toEqual({
            context_servers: {
                'siyuan-sisyphus': {
                    url: 'https://127.0.0.1:36806/mcp',
                    headers: { Authorization: 'Bearer secret-token' },
                },
            },
        });
        expect(JSON.parse(generatePresetSnippet(base, 'zed', 'stdio'))).toEqual({
            context_servers: { 'siyuan-sisyphus': expectedStdio },
        });
    });

    it('parses changelog lines with optional dates and bold segments', () => {
        expect(parseChangelogEntries('`0.6.13` · 2026-10-20 — **Fix** DSH\nplain line')).toEqual([
            { version: '0.6.13', date: '2026-10-20', description: 'Fix DSH', segments: [{ text: 'Fix', strong: true }, { text: ' DSH', strong: false }] },
            { version: '', date: '', description: 'plain line', segments: [{ text: 'plain line', strong: false }] },
        ]);
    });

    it('fills prompt tokens and falls back to the default API URL outside an http(s) origin', () => {
        expect(replacePromptTokens('{{apiUrl}} / {{apiUrl}}', { apiUrl: 'x' })).toBe('x / x');
        vi.stubGlobal('window', { location: { origin: 'app://siyuan' } });
        expect(getCurrentWorkspaceApiUrl()).toBe('http://127.0.0.1:6806');
        vi.stubGlobal('window', { location: { origin: 'http://127.0.0.1:6806' } });
        expect(getCurrentWorkspaceApiUrl()).toBe('http://127.0.0.1:6806');
    });

    it('formats character counts for the telemetry summary', () => {
        expect(typeof formatChars(12345)).toBe('string');
    });

    it('formats usage dates in the SiYuan UI language rather than the OS locale', () => {
        expect(getUiLocale('en_US')).toBe('en-US');
        expect(getUiLocale('zh-CN')).toBe('zh-CN');
        expect(getUiLocale('zh_CHT')).toBe('zh-TW');
        expect(getUiLocale('not a locale!')).toBeUndefined();
        vi.stubGlobal('window', { siyuan: { config: { lang: 'en_US' } } });
        expect(getUiLocale()).toBe('en-US');

        const days = buildDailyHeatmap([]);
        expect(buildHeatmapMonths(days, 'en-US').map((month) => month.label)).not.toContain('1月');
        expect(buildHeatmapMonths(days, 'en-US').map((month) => month.label)).toContain('Jan');
        expect(buildHeatmapMonths(days, 'zh-CN').map((month) => month.label)).toContain('1月');
        expect(formatTimestamp(Date.UTC(2026, 9, 29, 1, 2, 3), 'en-US')).toMatch(/10\/2[89]\/2026/);
    });

    it('lays out the heatmap in local calendar days ending with the current week', () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date(2026, 9, 29, 7, 30));
        try {
            const days = buildDailyHeatmap([{ date: '2026-10-29', count: 3, errorCount: 1 }]);
            expect(days).toHaveLength(52 * 7);
            expect(days[0].date).toBe('2025-11-02');
            expect(days.slice(1).every((day, index) => Date.parse(day.date) - Date.parse(days[index].date) === 24 * 60 * 60 * 1000)).toBe(true);
            expect(days.find((day) => day.date === '2026-10-29')).toMatchObject({ count: 3, errorCount: 1, level: 4, future: false });
            expect(days.find((day) => day.date === '2026-10-30')?.future).toBe(true);
        } finally {
            vi.useRealTimers();
        }
    });
});
