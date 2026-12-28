import { marginLayout } from './margin-layout';

// Restoring just scrollTop loses the reader's place when lines wrap. Anchor
// to a block that's on screen and let the comparison layer lay out first.
export function captureReadingPosition(editor: HTMLElement | null, selected?: string) {
    const viewport = editor?.closest<HTMLElement>('.protyle-content');
    if (!viewport || (!selected && viewport.scrollTop < 1)) return;
    const clip = viewport.getBoundingClientRect();
    let block = selected ? editor.querySelector<HTMLElement>(`[data-node-id="${CSS.escape(selected)}"]`) : null;
    if (!block) {
        for (const child of editor.children) {
            if (!(child instanceof HTMLElement) || !child.dataset.nodeId) continue;
            const rect = child.getBoundingClientRect();
            if (rect.top >= clip.bottom) break;
            if (rect.top >= clip.top) { block = child; break; }
            // Only use a clipped paragraph when it fills the entire viewport.
            if (rect.bottom > clip.top) block = child;
        }
    }
    if (!block) return;
    const y = block.getBoundingClientRect().top - clip.top;
    return () => {
        if (!block.isConnected || !viewport.clientHeight || !editor.contains(block)) return;
        viewport.scrollTop += block.getBoundingClientRect().top - viewport.getBoundingClientRect().top - y;
    };
}

// Keep all controls outside SiYuan's editable tree. The pencil occupies the
// same slot as the former dock icon, but never allocates a layout window.
export class EditorMargin {
    readonly element = document.createElement('aside');
    readonly button = document.createElement('button');
    private readonly resize = new ResizeObserver(() => this.layout());
    private readonly dockChanges = new MutationObserver(() => this.placeButton());
    private dock: HTMLElement | null = null;
    private root: HTMLElement | null = null;
    private viewport: HTMLElement | null = null;
    private expanded = false;

    constructor(private labels: Record<string, string>, toggle: (options: boolean) => void) {
        const button = this.button;
        button.type = 'button';
        button.className = 'sisyphus-review-toggle ariaLabel';
        button.innerHTML = '<svg aria-hidden="true"><use href="#iconEdit"/></svg>';
        const handle = document.createElement('span');
        handle.className = 'sisyphus-review-handle';
        handle.title = labels.review_options;
        button.append(handle);
        const position = () => {
            const rect = button.getBoundingClientRect();
            handle.style.left = (rect.left - 20) + 'px';
            handle.style.top = rect.top + 'px';
        };
        button.addEventListener('pointerenter', position);
        button.addEventListener('focus', position);
        button.addEventListener('mousedown', event => {
            event.preventDefault();
            event.stopPropagation();
        });
        button.addEventListener('click', event => {
            event.stopPropagation();
            toggle(handle.contains(event.target as Node));
        });
        button.addEventListener('contextmenu', event => {
            event.preventDefault();
            event.stopPropagation();
            toggle(true);
        });
        button.addEventListener('keydown', event => {
            if (event.key !== 'ArrowLeft') return;
            event.preventDefault();
            event.stopPropagation();
            toggle(true);
        });
        this.element.className = 'sisyphus-review-margin';
        this.element.setAttribute('aria-label', labels.features_desktop);
        this.element.id = 'sisyphus-review-margin';
        this.placeButton();
    }

    placeButton() {
        const dock = document.getElementById('dockRight');
        if (this.dock !== dock) {
            this.dock = dock;
            this.dockChanges.disconnect();
            if (dock) this.dockChanges.observe(dock, {childList: true, subtree: true, attributes: true, attributeFilter: ['class']});
        }
        const group = dock?.querySelector<HTMLElement>('.dock__items');
        const target = group && dock.offsetWidth ? group : this.root?.querySelector('.protyle-breadcrumb');
        if (target && this.button.parentElement !== target) target.append(this.button);
        if (!target) this.button.remove();
    }

    update(editor: HTMLElement | null, expanded: boolean) {
        const viewport = editor?.closest<HTMLElement>('.protyle-content') ?? null;
        const root = viewport?.closest<HTMLElement>('.protyle') ?? null;
        if (this.viewport !== viewport) {
            this.detach();
            this.root = root;
            this.viewport = viewport;
            if (root && viewport) {
                this.resize.observe(root);
                this.resize.observe(viewport);
            }
        }
        const show = expanded && !!root;
        this.button.disabled = !root;
        this.button.setAttribute('aria-expanded', String(show));
        const label = show ? this.labels.review_collapse_margin : this.labels.review_open_margin;
        this.button.setAttribute('aria-label', label + ' · ' + this.labels.review_options_hint);
        this.placeButton();
        if (!show) this.button.removeAttribute('aria-controls');
        if (show === this.expanded) return;
        this.expanded = show;
        if (show) {
            this.button.setAttribute('aria-controls', this.element.id);
            root.append(this.element);
        } else {
            this.element.remove();
        }
        this.layout();
    }

    private layout() {
        const {root, viewport} = this;
        if (!root || !viewport) return;
        this.placeButton();
        if (!this.expanded || !viewport.clientWidth) {
            this.clearSpace();
            this.element.hidden = true;
            return;
        }
        const top = viewport.offsetTop;
        const {mode, reserve, inset} = marginLayout(root.clientWidth, root.clientHeight - top);
        this.element.hidden = false;
        if (root.dataset.sisyphusReview !== mode) root.dataset.sisyphusReview = mode;
        root.style.setProperty('--sisyphus-reserve', reserve + 'px');
        this.element.style.setProperty('--sisyphus-edge', inset + 'px');
        this.element.style.setProperty('--sisyphus-top', top + 'px');
    }

    private clearSpace() {
        this.root?.removeAttribute('data-sisyphus-review');
        this.root?.style.removeProperty('--sisyphus-reserve');
    }

    private detach() {
        this.resize.disconnect();
        this.clearSpace();
        this.element.remove();
        this.expanded = false;
        this.root = this.viewport = null;
    }

    destroy() {
        this.dockChanges.disconnect();
        this.button.remove();
        this.detach();
    }
}

// The right dock can be far from the editor in split view. Keep the menu
// by the pencil and above the editor's scroll clip and connector overlay.
export function positionReviewOptions(menu: HTMLElement, pencil: HTMLElement) {
    menu.popover = 'manual';
    menu.showPopover?.();
    const place = () => {
        const rect = pencil.getBoundingClientRect();
        menu.style.left = Math.max(6, rect.left - menu.offsetWidth - 24) + 'px';
        menu.style.top = Math.max(6, Math.min(rect.top - 4, innerHeight - menu.offsetHeight - 6)) + 'px';
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(menu);
    window.addEventListener('resize', place);
    return {destroy() {
        observer.disconnect();
        window.removeEventListener('resize', place);
    }};
}
