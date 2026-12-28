const CONTAINER_PREFIX = /^([ \t]*(?:>[ \t]*)*)((?:[-*+]|\d+[.)])[ \t]+(?:\[[ xX]\][ \t]+)?)?/;
const ATTRIBUTE = /([^\s=}"']+)\s*=\s*(?:"([^"]*)"|'([^']*)')/;
const ATTRIBUTE_LIST = new RegExp('^\\{:\\s*((?:' + ATTRIBUTE.source + '\\s*)+)\\}');
const SIYUAN_BLOCK_ID = /^\d{14}-[a-z0-9]{7}$/;

type MarkdownFence = { marker: string; length: number };

export function updateMarkdownFence(line: string, state: MarkdownFence | null): MarkdownFence | null {
    const [prefix, , listMarker] = CONTAINER_PREFIX.exec(line)!;
    const match = /^(`{3,}|~{3,}|\$\$)(.*)$/.exec(line.slice(prefix.length));
    if (!match) return state;

    const [, fence, rest] = match;
    const next = { marker: fence[0], length: fence.length };
    if (!state) {
        // A formula or backtick span closed on the same line does not start a block fence.
        return (next.marker === '$' || next.marker === '`') && rest.trimEnd().endsWith(fence) ? null : next;
    }
    return !listMarker && next.marker === state.marker && next.length >= state.length && !rest.trim() ? null : state;
}

export function stripKramdownBlockAttributes(markdown: string, scope: 'document' | 'container' | 'list'): string {
    const lines: string[] = [];
    let fence: MarkdownFence | null = null;
    let droppedQuotedAttribute = false;

    for (const rawLine of markdown.split(/\r?\n/)) {
        if (fence) {
            lines.push(rawLine);
            fence = updateMarkdownFence(rawLine, fence);
            continue;
        }

        const [prefix, quotePrefix, listMarker] = CONTAINER_PREFIX.exec(rawLine)!;
        const quoted = quotePrefix.includes('>');
        const content = rawLine.slice(prefix.length);
        const attributes = scope === 'list' && quoted ? null : ATTRIBUTE_LIST.exec(content);
        const id = attributes && [...attributes[1].matchAll(new RegExp(ATTRIBUTE.source, 'g'))]
            .find(([, name]) => name === 'id');
        let line = rawLine;
        if (attributes && id && (scope !== 'document' || SIYUAN_BLOCK_ID.test(id[2] ?? id[3]))) {
            const remaining = content.slice(attributes[0].length);
            if (listMarker && remaining.trim()) {
                line = prefix + remaining.trimStart();
            } else if (!remaining.trim()) {
                // This marker can introduce content on the next line, such as a fenced code block.
                if (listMarker) lines.push(prefix.trimEnd());
                droppedQuotedAttribute = quoted && !listMarker;
                continue;
            }
        }

        if (droppedQuotedAttribute && quoted && !listMarker && !content.trim()) continue;
        droppedQuotedAttribute = false;
        lines.push(line);
        fence = updateMarkdownFence(line, fence);
    }

    return lines.join('\n').trimEnd();
}
