/* Pure helpers for HttpServerPanel: MCP client config generators, URLs and changelog parsing. */
import { type HttpServerSettings } from "../tool-config-storage";
import { getWorkspaceApiUrl } from "@/shared/workspace-api-url";

export const MCP_SERVER_NAME = "siyuan-sisyphus";

export const MCP_CLIENT_PRESETS = [
    {
        id: "claude-code",
        titleKey: "mcpPresetClaudeCodeTitle",
        titleFallback: "Claude Code",
        descKey: "mcpPresetClaudeCodeDesc",
        descFallback: "Copy .mcp.json / mcpServers JSON for Claude Code.",
    },
    {
        id: "claude-desktop",
        titleKey: "mcpPresetClaudeDesktopTitle",
        titleFallback: "Claude Desktop",
        descKey: "mcpPresetClaudeDesktopDesc",
        descFallback: "Copy claude_desktop_config.json (Settings -> Developer -> Edit Config). HTTP/HTTPS bridges via npx mcp-remote.",
    },
    {
        id: "codex",
        titleKey: "mcpPresetCodexTitle",
        titleFallback: "Codex CLI",
        descKey: "mcpPresetCodexDesc",
        descFallback: "Copy ~/.codex/config.toml mcp_servers configuration.",
    },
    {
        id: "antigravity",
        titleKey: "mcpPresetAntigravityTitle",
        titleFallback: "Antigravity",
        descKey: "mcpPresetAntigravityDesc",
        descFallback: "Copy mcp_config.json configuration for Antigravity (global ~/.gemini/config/mcp_config.json or workspace .agents/mcp_config.json).",
    },
    {
        id: "gemini-cli",
        titleKey: "mcpPresetGeminiCliTitle",
        titleFallback: "Gemini CLI",
        descKey: "mcpPresetGeminiCliDesc",
        descFallback: "Copy ~/.gemini/settings.json or .gemini/settings.json mcpServers configuration (uses httpUrl for Streamable HTTP).",
    },
    {
        id: "qwen-code",
        titleKey: "mcpPresetQwenCodeTitle",
        titleFallback: "Qwen Code",
        descKey: "mcpPresetQwenCodeDesc",
        descFallback: "Copy ~/.qwen/settings.json or .qwen/settings.json mcpServers configuration (uses httpUrl for Streamable HTTP).",
    },
    {
        id: "kimi",
        titleKey: "mcpPresetKimiTitle",
        titleFallback: "Kimi Code",
        descKey: "mcpPresetKimiDesc",
        descFallback: "Copy ~/.kimi/mcp.json compatible configuration.",
    },
    {
        id: "opencode",
        titleKey: "mcpPresetOpenCodeTitle",
        titleFallback: "OpenCode",
        descKey: "mcpPresetOpenCodeDesc",
        descFallback: "Copy OpenCode opencode.jsonc mcp configuration.",
    },
    {
        id: "vscode",
        titleKey: "mcpPresetVsCodeTitle",
        titleFallback: "VS Code (Copilot)",
        descKey: "mcpPresetVsCodeDesc",
        descFallback: "Copy .vscode/mcp.json or user mcp.json servers configuration for VS Code.",
    },
    {
        id: "windsurf",
        titleKey: "mcpPresetWindsurfTitle",
        titleFallback: "Windsurf",
        descKey: "mcpPresetWindsurfDesc",
        descFallback: "Copy ~/.codeium/windsurf/mcp_config.json configuration (uses serverUrl for HTTP/HTTPS).",
    },
    {
        id: "trae",
        titleKey: "mcpPresetTraeTitle",
        titleFallback: "Trae",
        descKey: "mcpPresetTraeDesc",
        descFallback: "Copy .trae/mcp.json or Trae MCP raw JSON configuration.",
    },
    {
        id: "cline",
        titleKey: "mcpPresetClineTitle",
        titleFallback: "Cline",
        descKey: "mcpPresetClineDesc",
        descFallback: "Copy cline_mcp_settings.json configuration (uses streamableHttp for HTTP/HTTPS).",
    },
    {
        id: "roo-code",
        titleKey: "mcpPresetRooCodeTitle",
        titleFallback: "Roo Code",
        descKey: "mcpPresetRooCodeDesc",
        descFallback: "Copy mcp_settings.json or .roo/mcp.json configuration (uses streamable-http for HTTP/HTTPS).",
    },
    {
        id: "zed",
        titleKey: "mcpPresetZedTitle",
        titleFallback: "Zed",
        descKey: "mcpPresetZedDesc",
        descFallback: "Copy Zed settings.json context_servers configuration.",
    },
    {
        id: "dsh",
        titleKey: "mcpPresetDshTitle",
        titleFallback: "DSH (DeepSeek Harness)",
        descKey: "mcpPresetDshDesc",
        descFallback: "Copy Cordis YAML patch configuration for DSH.",
    },
    {
        id: "cherry-studio",
        titleKey: "mcpPresetCherryTitle",
        titleFallback: "Cherry Studio",
        descKey: "mcpPresetCherryDesc",
        descFallback: "Copy fields for Settings -> MCP Server -> Add server.",
    },
    {
        id: "cc-switch",
        titleKey: "mcpPresetCcSwitchTitle",
        titleFallback: "CC Switch",
        descKey: "mcpPresetCcSwitchDesc",
        descFallback: "Copy CC Switch server-map JSON.",
    },
    {
        id: "generic-json",
        titleKey: "mcpPresetGenericTitle",
        titleFallback: "Cursor / Generic JSON",
        descKey: "mcpPresetGenericDesc",
        descFallback: "Copy the common mcpServers JSON used by Cursor, Qoder, CodeBuddy, Chatbox, DeepChat, and other standard MCP clients.",
    },
] as const;

export type McpClientPresetId = (typeof MCP_CLIENT_PRESETS)[number]["id"];

export const MCP_TRANSPORT_PRESETS = [
    {
        id: "stdio",
        titleKey: "mcpTransportStdioTitle",
        titleFallback: "stdio",
    },
    {
        id: "http",
        titleKey: "mcpTransportHttpTitle",
        titleFallback: "HTTP/HTTPS",
    },
] as const;

export type McpTransportId = (typeof MCP_TRANSPORT_PRESETS)[number]["id"];

export function parseChangelogDescription(description: string): Array<{ text: string; strong: boolean }> {
    const segments: Array<{ text: string; strong: boolean }> = [];
    const strongPattern = /\*\*(.+?)\*\*/g;
    let cursor = 0;
    for (const match of description.matchAll(strongPattern)) {
        const index = match.index ?? 0;
        if (index > cursor) segments.push({ text: description.slice(cursor, index), strong: false });
        segments.push({ text: match[1], strong: true });
        cursor = index + match[0].length;
    }
    if (cursor < description.length) segments.push({ text: description.slice(cursor), strong: false });
    return segments.length > 0 ? segments : [{ text: description, strong: false }];
}

export function parseChangelogEntries(text: string): Array<{ version: string; date: string; description: string; segments: Array<{ text: string; strong: boolean }> }> {
    return text
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
        .map((line) => {
            const match = line.match(/^`?([^`\s]+)`?(?:\s*·\s*(\d{4}-\d{2}-\d{2}))?\s*[—–]\s*(.+)$/);
            const description = match ? match[3] : line;
            return {
                version: match?.[1] ?? "",
                date: match?.[2] ?? "",
                description: description.replace(/\*\*/g, ""),
                segments: parseChangelogDescription(description),
            };
        });
}

export function getWorkspaceScriptPath(): string {
    const workspaceDir = (window as any)?.siyuan?.config?.system?.workspaceDir;
    if (typeof workspaceDir !== "string" || !workspaceDir.trim()) {
        return "{SIYUAN_PATH}/data/plugins/siyuan-plugins-mcp-sisyphus/mcp-server.cjs";
    }
    return `${workspaceDir.replace(/[\\/]+$/, "")}/data/plugins/siyuan-plugins-mcp-sisyphus/mcp-server.cjs`;
}

export function getSiYuanApiToken(): string {
    const token = (window as any)?.siyuan?.config?.api?.token;
    if (typeof token !== "string" || !token.trim()) {
        return "xxxxxx";
    }
    return token;
}

export function getHttpMcpUrl(s: HttpServerSettings): string {
    const scheme = s.tlsEnabled ? "https" : "http";
    return `${scheme}://${s.host}:${s.port}/mcp`;
}

export function getHttpAuthHeaders(s: HttpServerSettings): Record<string, string> | undefined {
    return s.authEnabled ? { Authorization: `Bearer ${s.token}` } : undefined;
}

export function getStdioServerConfig(includeType = false) {
    const config: any = {
        command: "node",
        args: [getWorkspaceScriptPath()],
        env: {
            SIYUAN_API_URL: "http://127.0.0.1:6806",
            SIYUAN_TOKEN: getSiYuanApiToken(),
        },
    };
    if (includeType) config.type = "stdio";
    return config;
}

export function generateClaudeCodeConfig(s: HttpServerSettings, mode: McpTransportId): string {
    const url = getHttpMcpUrl(s);
    if (mode === "http") {
        const headers = getHttpAuthHeaders(s);
        const obj: any = { mcpServers: { [MCP_SERVER_NAME]: { type: "http", url } } };
        if (headers) obj.mcpServers[MCP_SERVER_NAME].headers = headers;
        return JSON.stringify(obj, null, 2);
    }
    return JSON.stringify({ mcpServers: { [MCP_SERVER_NAME]: getStdioServerConfig(true) } }, null, 2);
}

export function generateCursorJsonConfig(s: HttpServerSettings, mode: McpTransportId): string {
    if (mode === "http") {
        const server: any = { url: getHttpMcpUrl(s) };
        const headers = getHttpAuthHeaders(s);
        if (headers) server.headers = headers;
        return JSON.stringify({ mcpServers: { [MCP_SERVER_NAME]: server } }, null, 2);
    }
    return JSON.stringify({ mcpServers: { [MCP_SERVER_NAME]: getStdioServerConfig() } }, null, 2);
}

export function tomlString(value: string): string {
    return JSON.stringify(value);
}

export function generateCodexConfig(s: HttpServerSettings, transport: McpTransportId): string {
    if (transport === "stdio") {
        const stdio = getStdioServerConfig();
        return [
            `[mcp_servers.${MCP_SERVER_NAME}]`,
            `command = ${tomlString(stdio.command)}`,
            `args = [${stdio.args.map(tomlString).join(", ")}]`,
            `env = { "SIYUAN_API_URL" = ${tomlString(stdio.env.SIYUAN_API_URL)}, "SIYUAN_TOKEN" = ${tomlString(stdio.env.SIYUAN_TOKEN)} }`,
            "enabled = true",
        ].join("\n");
    }
    const lines = [
        `[mcp_servers.${MCP_SERVER_NAME}]`,
        `url = ${tomlString(getHttpMcpUrl(s))}`,
        "enabled = true",
    ];
    if (s.authEnabled) {
        lines.push(`http_headers = { "Authorization" = ${tomlString(`Bearer ${s.token}`)} }`);
    }
    return lines.join("\n");
}

export function generateDshConfig(s: HttpServerSettings, transport: McpTransportId): string {
    const lines = [
        "- insert:",
        `    - id: mcp-${MCP_SERVER_NAME}`,
        '      name: "@deepseek-ai/dsh-mcp-client"',
        "      config:",
        `        serverName: ${MCP_SERVER_NAME}`,
        `        transport: ${transport === "http" ? "streamable-http" : "stdio"}`,
    ];
    if (transport === "http") {
        lines.push(`        url: ${JSON.stringify(getHttpMcpUrl(s))}`);
        if (s.authEnabled) lines.push("        headers:", `          Authorization: !!js "'Bearer ' + process.env.MCP_TOKEN"`);
    } else {
        const stdio = getStdioServerConfig();
        lines.push(
            `        command: ${JSON.stringify(stdio.command)}`,
            `        args: ${JSON.stringify(stdio.args)}`,
            "        env:",
            `          SIYUAN_API_URL: ${JSON.stringify(stdio.env.SIYUAN_API_URL)}`,
            stdio.env.SIYUAN_TOKEN ? "          SIYUAN_TOKEN: !!js process.env.SIYUAN_TOKEN" : '          SIYUAN_TOKEN: ""',
        );
    }
    lines.push("        failOnStartupError: true");
    return lines.join("\n");
}

export function generateKimiConfig(s: HttpServerSettings, transport: McpTransportId): string {
    if (transport === "stdio") {
        return JSON.stringify({ mcpServers: { [MCP_SERVER_NAME]: getStdioServerConfig() } }, null, 2);
    }
    const server: any = { url: getHttpMcpUrl(s), transport: "http" };
    const headers = getHttpAuthHeaders(s);
    if (headers) server.headers = headers;
    return JSON.stringify({ mcpServers: { [MCP_SERVER_NAME]: server } }, null, 2);
}

export function generateOpenCodeConfig(s: HttpServerSettings, transport: McpTransportId): string {
    const stdio = getStdioServerConfig();
    const server: any = transport === "http"
        ? {
            type: "remote",
            url: getHttpMcpUrl(s),
            enabled: true,
        }
        : {
            type: "local",
            command: [stdio.command, ...stdio.args],
            enabled: true,
            environment: stdio.env,
        };
    const headers = getHttpAuthHeaders(s);
    if (transport === "http" && headers) server.headers = headers;
    return JSON.stringify({
        $schema: "https://opencode.ai/config.json",
        mcp: { [MCP_SERVER_NAME]: server },
    }, null, 2);
}

export function generateCherryStudioConfig(s: HttpServerSettings, transport: McpTransportId): string {
    if (transport === "http") {
        const server: any = {
            type: "streamableHttp",
            url: getHttpMcpUrl(s),
            headers: { "Content-Type": "application/json" },
        };
        if (s.authEnabled) {
            server.headers["Authorization"] = `Bearer ${s.token}`;
        }
        return JSON.stringify({ mcpServers: { [MCP_SERVER_NAME]: server } }, null, 2);
    }
    const stdio = getStdioServerConfig();
    const server: any = {
        command: stdio.command,
        args: stdio.args,
    };
    if (stdio.env && Object.keys(stdio.env).length > 0) {
        server.env = stdio.env;
    }
    return JSON.stringify({ mcpServers: { [MCP_SERVER_NAME]: server } }, null, 2);
}

export function generateCcSwitchConfig(s: HttpServerSettings, transport: McpTransportId): string {
    if (transport === "stdio") {
        return JSON.stringify({ [MCP_SERVER_NAME]: getStdioServerConfig() }, null, 2);
    }
    const server: any = {
        type: "http",
        url: getHttpMcpUrl(s),
    };
    const headers = getHttpAuthHeaders(s);
    if (headers) server.headers = headers;
    return JSON.stringify({ [MCP_SERVER_NAME]: server }, null, 2);
}

function generateWrappedMcpConfig(
    s: HttpServerSettings,
    transport: McpTransportId,
    options: {
        rootKey?: string;
        httpUrlKey?: "url" | "httpUrl" | "serverUrl";
        httpType?: string;
        includeStdioType?: boolean;
    } = {},
): string {
    const rootKey = options.rootKey ?? "mcpServers";
    if (transport === "http") {
        const server: Record<string, unknown> = {};
        if (options.httpType) server.type = options.httpType;
        server[options.httpUrlKey ?? "url"] = getHttpMcpUrl(s);
        const headers = getHttpAuthHeaders(s);
        if (headers) server.headers = headers;
        return JSON.stringify({ [rootKey]: { [MCP_SERVER_NAME]: server } }, null, 2);
    }
    return JSON.stringify({ [rootKey]: { [MCP_SERVER_NAME]: getStdioServerConfig(options.includeStdioType ?? false) } }, null, 2);
}

export function generateClaudeDesktopConfig(s: HttpServerSettings, transport: McpTransportId): string {
    if (transport === "http") {
        const args = ["-y", "mcp-remote@latest", getHttpMcpUrl(s)];
        if (!s.tlsEnabled && s.host !== "127.0.0.1") {
            args.push("--allow-http");
        }
        if (s.authEnabled) {
            args.push("--header", `Authorization: Bearer ${s.token}`);
        }
        return JSON.stringify({ mcpServers: { [MCP_SERVER_NAME]: { command: "npx", args } } }, null, 2);
    }
    return JSON.stringify({ mcpServers: { [MCP_SERVER_NAME]: getStdioServerConfig() } }, null, 2);
}

export function generateAntigravityConfig(s: HttpServerSettings, transport: McpTransportId): string {
    return generateWrappedMcpConfig(s, transport, { httpUrlKey: "serverUrl" });
}

export function generateGeminiCliConfig(s: HttpServerSettings, transport: McpTransportId): string {
    return generateWrappedMcpConfig(s, transport, { httpUrlKey: "httpUrl" });
}

export function generateQwenCodeConfig(s: HttpServerSettings, transport: McpTransportId): string {
    return generateWrappedMcpConfig(s, transport, { httpUrlKey: "httpUrl" });
}

export function generateVsCodeConfig(s: HttpServerSettings, transport: McpTransportId): string {
    return generateWrappedMcpConfig(s, transport, { rootKey: "servers", httpType: "http", includeStdioType: true });
}

export function generateWindsurfConfig(s: HttpServerSettings, transport: McpTransportId): string {
    return generateWrappedMcpConfig(s, transport, { httpUrlKey: "serverUrl" });
}

export function generateTraeConfig(s: HttpServerSettings, transport: McpTransportId): string {
    return generateWrappedMcpConfig(s, transport, { httpType: "http" });
}

export function generateClineConfig(s: HttpServerSettings, transport: McpTransportId): string {
    return generateWrappedMcpConfig(s, transport, { httpType: "streamableHttp" });
}

export function generateRooCodeConfig(s: HttpServerSettings, transport: McpTransportId): string {
    return generateWrappedMcpConfig(s, transport, { httpType: "streamable-http" });
}

export function generateZedConfig(s: HttpServerSettings, transport: McpTransportId): string {
    return generateWrappedMcpConfig(s, transport, { rootKey: "context_servers" });
}

export function generatePresetSnippet(s: HttpServerSettings, preset: McpClientPresetId, transport: McpTransportId): string {
    if (preset === "claude-code") return generateClaudeCodeConfig(s, transport);
    if (preset === "claude-desktop") return generateClaudeDesktopConfig(s, transport);
    if (preset === "kimi") return generateKimiConfig(s, transport);
    if (preset === "opencode") return generateOpenCodeConfig(s, transport);
    if (preset === "codex") return generateCodexConfig(s, transport);
    if (preset === "antigravity") return generateAntigravityConfig(s, transport);
    if (preset === "gemini-cli") return generateGeminiCliConfig(s, transport);
    if (preset === "qwen-code") return generateQwenCodeConfig(s, transport);
    if (preset === "vscode") return generateVsCodeConfig(s, transport);
    if (preset === "windsurf") return generateWindsurfConfig(s, transport);
    if (preset === "trae") return generateTraeConfig(s, transport);
    if (preset === "cline") return generateClineConfig(s, transport);
    if (preset === "roo-code") return generateRooCodeConfig(s, transport);
    if (preset === "zed") return generateZedConfig(s, transport);
    if (preset === "dsh") return generateDshConfig(s, transport);
    if (preset === "cherry-studio") return generateCherryStudioConfig(s, transport);
    if (preset === "cc-switch") return generateCcSwitchConfig(s, transport);
    return generateCursorJsonConfig(s, transport);
}

export function replacePromptTokens(template: string, values: Record<string, string>): string {
    return Object.entries(values).reduce(
        (result, [key, value]) => result.split(`{{${key}}}`).join(value),
        template,
    );
}

// getWorkspaceApiUrl throws outside an http(s) origin; the prompt still needs a usable default.
export function getCurrentWorkspaceApiUrl(): string {
    try {
        return getWorkspaceApiUrl(window?.location?.origin);
    } catch {
        return "http://127.0.0.1:6806";
    }
}
