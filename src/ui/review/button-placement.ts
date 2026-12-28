type Box = Pick<DOMRect, 'left' | 'right' | 'top' | 'bottom'>;

// Position in viewport coordinates; the selected lines and native toolbar are exclusion zones.
export function placeReviewButton(lines: Box[], toolbars: Box[], bounds: Box, width: number, height: number) {
    const gap = 5;
    const last = lines[lines.length - 1];
    if (!last || bounds.right - bounds.left < width || bounds.bottom - bounds.top < height) return null;
    const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(n, max));
    const preferredX = clamp(last.right - width / 2, bounds.left, bounds.right - width);
    const preferredY = last.bottom + gap;
    const xs = [preferredX, last.right + gap, last.left - width - gap];
    const ys = [preferredY, lines[0].top - height - gap, last.top];
    for (const rect of toolbars) {
        xs.push(rect.left - width - gap, rect.right + gap);
        ys.push(rect.top - height - gap, rect.bottom + gap);
    }
    const obstacles = [...lines, ...toolbars];
    let best: {left: number; top: number} | null = null;
    let minDistance = Infinity;
    for (const x of xs) for (const y of ys) {
        const left = clamp(x, bounds.left, bounds.right - width);
        const top = clamp(y, bounds.top, bounds.bottom - height);
        const distance = Math.hypot(left - preferredX, top - preferredY);
        if (distance < minDistance && obstacles.every(r => left + width <= r.left - gap || left >= r.right + gap
            || top + height <= r.top - gap || top >= r.bottom + gap)) {
            best = {left, top};
            minDistance = distance;
        }
    }
    return best;
}
