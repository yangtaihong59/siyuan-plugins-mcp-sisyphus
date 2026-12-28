interface ReviewProtyle { block: { rootID: string }; wysiwyg?: {element: HTMLElement} }
export interface IEventBusMap {
    'switch-protyle': { protyle: ReviewProtyle };
    'open-menu-content': { protyle: ReviewProtyle; range: Range; menu: {addItem(options: object): void} };
}
export function getFrontend() { return 'desktop'; }
export async function openTab(_options: object) {}

export class Plugin {
    declare app: object;
    declare eventBus: {on(type: string, handler: Function): void; off(type: string, handler: Function): void};
    declare addCommand?: (options: object) => void;
    declare addDock?: (options: {type: string; config: object; data: object; init(dock: {element: HTMLElement}): void; update(): void; destroy(): void}) => unknown;
    name = 'siyuan-plugins-mcp-sisyphus';
    i18n: Record<string, string> = {};

    constructor(_options?: unknown) {}

    loadData(_name: string): Promise<unknown> {
        return Promise.resolve(undefined);
    }

    saveData(_name: string, _data: unknown): Promise<void> {
        return Promise.resolve();
    }

    removeData(_name: string): Promise<void> {
        return Promise.resolve();
    }
}

export class Dialog {
    element: HTMLElement;

    constructor(_options?: unknown) {
        this.element = document.createElement('div');
    }
}

export function fetchPost(_url: string, _data?: unknown, _callback?: (response: any) => void, _headers?: unknown): void {}

export function showMessage(_message?: string, _timeout?: number, _type?: string): void {}

export function getAllEditor(): any[] {
    return [];
}
