// Reserve space in the active editor, independently of the global window or
// other splits. Below this width a side column would leave too little to type.
export function marginLayout(width: number, height: number) {
    const rail = Math.max(256, Math.min(320, Math.round(width * .29)));
    const inset = Math.max(16, Math.min(36, Math.round(width * .025)));
    if (width - rail - inset < 410) {
        return {mode: 'below', reserve: Math.min(325, Math.round(height * .43)), inset: 0} as const;
    }
    return {mode: 'side', reserve: rail + inset, inset} as const;
}
