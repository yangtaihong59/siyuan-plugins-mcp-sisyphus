interface ToggleOptions {
    labels: Record<string, string>;
    expanded: boolean;
    caption?: string;
}

// Both the editor overlay and the Svelte dock use the same native disclosure.
// The two translations share a grid cell so neither state changes the hit area.
export function comparisonToggle(button: HTMLButtonElement, options: ToggleOptions) {
    button.classList.add('sisyphus-compare-toggle');
    const caption = document.createElement('span');
    caption.className = 'sisyphus-compare-caption';
    const words = document.createElement('span');
    words.className = 'sisyphus-compare-words';
    const compare = document.createElement('span'), collapse = document.createElement('span');
    words.append(compare, collapse);
    button.append(caption, words);
    function update({labels, expanded, caption: context}: ToggleOptions) {
        caption.hidden = !context;
        caption.textContent = context ?? '';
        compare.textContent = labels.review_compare;
        collapse.textContent = labels.review_collapse;
        compare.setAttribute('aria-hidden', String(expanded));
        collapse.setAttribute('aria-hidden', String(!expanded));
        button.setAttribute('aria-expanded', String(expanded));
        button.title = expanded ? labels.review_collapse : labels.review_compare_here;
    }
    update(options);
    return {update};
}
