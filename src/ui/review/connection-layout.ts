// For annotations on the same line, route the one nearest the dock above the
// others. Its shorter leader then ends before the longer leaders turn upward.
export interface QuoteEndpoint { x: number; y: number }

export function compareQuoteEndpoints(a: QuoteEndpoint, b: QuoteEndpoint, dockOnRight: boolean) {
    return a.y - b.y || (dockOnRight ? b.x - a.x : a.x - b.x);
}

// Work in document coordinates, not screen coordinates. Spend spare space on
// alignment, reserving room for cards following a dense cluster of quotes.
export function cardMargins(cards: {top: number; height: number}[], available: number, gap: number, pinned = -1) {
    let spare = available - Math.max(0, cards.length - 1) * gap;
    for (const card of cards) spare -= card.height;
    let cursor = 0;
    const margins: number[] = [];
    for (const [index, {top, height}] of cards.entries()) {
        if (index === pinned && cursor > top) {
            // Move preceding cards up together without ever reversing their order.
            for (let i = index - 1; i >= 0 && cursor > top; i--) {
                const shift = Math.min(margins[i], cursor - top);
                margins[i] -= shift;
                cursor -= shift;
                spare += shift;
            }
        }
        const margin = Math.max(0, Math.min(spare, top - cursor));
        spare -= margin;
        cursor += height + gap + margin;
        margins.push(margin);
    }
    return margins;
}

// Give collinear underlines separate horizontal tracks without reaching the
// next line of text. The caller supplies endpoints in visual card order.
export function leaderTracks(points: QuoteEndpoint[]): number[] {
    const tracks: number[] = [];
    for (let first = 0; first < points.length;) {
        const y = points[first].y;
        let end = first + 1;
        while (end < points.length && points[end].y === y) end++;
        const room = Math.min(7, ((points[end]?.y ?? y + 14) - y) / 2);
        const step = Math.min(2, room / Math.max(1, end - first - 1));
        for (let i = first; i < end; i++) tracks.push(y + (i - first) * step);
        first = end;
    }
    return tracks;
}

export interface Connector {
    source: QuoteEndpoint;
    textEdge: number;
    dest: QuoteEndpoint;
}

// Every path starts at the underline. Share the horizontal control points
// in the gutter so the curves stay ordered even for indented paragraphs.
export function connectorPaths(links: Connector[], right: boolean): string[] {
    if (!links.length) return [];
    const side = right ? 1 : -1;
    const near = Math.min(...links.map(l => side * l.dest.x));
    const edge = side * Math.min(near, Math.max(...links.map(l => Math.max(side * l.source.x, side * l.textEdge + 5))));
    const end = side * near;
    const bend = (edge + end) / 2;
    const tracks = leaderTracks(links.map(l => l.source));
    return links.map(({source, dest}, index) => {
        const y = tracks[index];
        return `M ${source.x} ${source.y} V ${y} H ${edge} C ${bend} ${y} ${bend} ${dest.y} ${end} ${dest.y} H ${dest.x}`;
    });
}
