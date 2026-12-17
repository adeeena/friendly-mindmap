import 'fake-indexeddb/auto';
import { TestBed } from '@angular/core/testing';
import { Component, input } from '@angular/core';
import { DialogRef } from '@angular/cdk/dialog';
import { APP_INFO } from '../app-info';
import { ColorKey, PALETTE_KEYS } from '../core/model';
import { DICTIONARIES, Language, setLanguage } from '../i18n';
import { SETTINGS_STORAGE_KEY, SettingsService } from '../settings.service';
import { EditorStore } from '../editor/editor-store';
import { BOARD_REPOSITORY, MemoryBoardRepository } from '../persistence/board-repository';
import { CommandRegistry } from '../editor/commands';
import { BoardSession } from '../persistence/board-session';
import { WorkspaceSession } from '../persistence/workspace-session';
import { WorkspaceFolderStore } from '../persistence/workspace-folders';
import { NodeView } from './node-view';
import { AccountActions } from './account-actions';
import { EditorActions, Toaster } from './editor-actions';
import { SettingsDialog } from './settings-dialog';
import { Toolbar } from './toolbar';
import { ContextToolbar } from './context-toolbar';
import { EdgeLayer } from './edge-layer';
import { EdgeMenu } from './edge-menu';
import { ColorPalette } from './color-palette';
import { TagManager } from './tag-manager';
import { BoardSwitcher } from './board-dialogs';

if (typeof globalThis.structuredClone !== 'function') {
  globalThis.structuredClone = <T>(value: T): T => JSON.parse(JSON.stringify(value));
}

class ResizeObserverStub {
  observe(): void {}
  disconnect(): void {}
}

@Component({
  selector: 'bm-test-host',
  imports: [NodeView],
  template: `<div class="bm-viewport"><bm-node [nodeId]="id()" /></div>`,
})
class NodeHost {
  readonly id = input.required<string>();
}

describe('UI components', () => {
  let store: EditorStore;

  beforeAll(() => {
    (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = ResizeObserverStub;
  });

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [{ provide: BOARD_REPOSITORY, useValue: new MemoryBoardRepository() }] });
    store = TestBed.inject(EditorStore);
  });

  it('keeps recovery information without a successful-sync toast', async () => {
    const workspace = TestBed.inject(WorkspaceSession);
    workspace.account.set({ id: 'account', username: 'test', display_name: 'Test', role: 'admin' });
    jest.spyOn(TestBed.inject(BoardSession), 'saveNow').mockResolvedValue({ ok: true, boardId: 'board', revision: 1 });
    jest.spyOn(workspace, 'syncBoardNow').mockImplementation(async () => {
      workspace.recoveryMessage.set({ key: 'sync.recovered', params: { name: 'Recovered' } });
      return 'acknowledged';
    });
    await TestBed.inject(EditorActions).saveWorkspace();
    expect(workspace.recoveryMessage()?.key).toBe('sync.recovered');
    expect(TestBed.inject(Toaster).toasts()).toEqual([]);
  });

  describe('BoardSwitcher', () => {
    beforeEach(() => {
      TestBed.resetTestingModule();
      TestBed.configureTestingModule({ providers: [
        { provide: BOARD_REPOSITORY, useValue: new MemoryBoardRepository() },
        { provide: DialogRef, useValue: { close: jest.fn() } },
      ] });
      setLanguage('en');
    });

    it('sorts known edit dates in either direction, leaving unknown dates last and breaking ties by name', async () => {
      TestBed.inject(BoardSession).boards.set([
        { id: 'z', name: 'Zulu', updatedAt: 9, contentEditedAt: 1000 },
        { id: 'u', name: 'Unknown', updatedAt: 99 },
        { id: 'a', name: 'Alpha', updatedAt: 1, contentEditedAt: 2000 },
        { id: 'b', name: 'Beta', updatedAt: 2, contentEditedAt: 1000 },
      ]);
      const fixture = TestBed.createComponent(BoardSwitcher);
      await fixture.whenStable();
      const root = fixture.nativeElement as HTMLElement;
      const names = () => [...root.querySelectorAll('.bm-board-title')].map((item) => item.textContent?.trim());
      const sort = root.querySelector<HTMLSelectElement>('.bm-bd-sort select')!;
      expect(names()).toEqual(['Alpha', 'Beta', 'Unknown', 'Zulu']);
      expect(root.textContent).toContain('Last edit: unavailable');
      expect(root.textContent).toContain(new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeStyle: 'short' }).format(1000));
      sort.value = 'oldest';
      sort.dispatchEvent(new Event('change'));
      await fixture.whenStable();
      expect(names()).toEqual(['Beta', 'Zulu', 'Alpha', 'Unknown']);
      sort.value = 'newest';
      sort.dispatchEvent(new Event('change'));
      await fixture.whenStable();
      expect(names()).toEqual(['Alpha', 'Beta', 'Zulu', 'Unknown']);
    });

    it('uses the board ID to break equal-name and equal-date ties and localizes the controls', async () => {
      const session = TestBed.inject(BoardSession);
      session.boards.set([
        { id: 'b', name: 'Same', updatedAt: 1, contentEditedAt: 1000 },
        { id: 'a', name: 'Same', updatedAt: 1, contentEditedAt: 1000 },
      ]);
      const open = jest.spyOn(session, 'open').mockResolvedValue(true);
      const fixture = TestBed.createComponent(BoardSwitcher);
      setLanguage('fr');
      try {
        await fixture.whenStable();
        const root = fixture.nativeElement as HTMLElement;
        expect(root.textContent).toContain('Trier les tableaux');
        expect(root.textContent).toContain('Dernière modification : plus récente');
        root.querySelector<HTMLButtonElement>('.bm-board-open')!.click();
        expect(open).toHaveBeenCalledWith('a');
      } finally { setLanguage('en'); }
    });

    it('navigates and manages nested folders and board placement with accessible controls', async () => {
      const workspace = TestBed.inject(WorkspaceSession);
      const folderStore = new WorkspaceFolderStore({ kind: 'account', accountId: '4ea21251-4b9c-45ee-a826-55cefae883c2' });
      workspace.folders.set(folderStore);
      await folderStore.create('Alpha');
      const rootFolder = await folderStore.create('Philips');
      const childFolder = await folderStore.create('Projects', rootFolder.id);
      await folderStore.placeBoard('appendix', childFolder.id);
      await folderStore.placeBoard('review', childFolder.id);
      TestBed.inject(BoardSession).boards.set([
        { id: 'appendix', name: 'Appendix', updatedAt: 1, contentEditedAt: 100 },
        { id: 'review', name: 'Review', updatedAt: 1, contentEditedAt: 200 },
      ]);
      const fixture = TestBed.createComponent(BoardSwitcher);
      try {
        await fixture.whenStable();
        await folderStore.list();
        await new Promise((resolve) => setTimeout(resolve, 0));
        await fixture.whenStable();
        const root = fixture.nativeElement as HTMLElement;
        const text = () => root.textContent ?? '';
        expect(text()).toContain('Philips');
        expect(text()).toContain('Projects');
        expect(text()).toContain('Appendix');
        expect([...root.querySelectorAll('.bm-bd-folder-row .bm-folder-name')].map((item) => item.textContent?.trim()))
          .toEqual(['Alpha', 'Philips', 'Projects']);
        const sort = root.querySelector<HTMLSelectElement>('.bm-bd-sort select')!;
        sort.value = 'newest';
        sort.dispatchEvent(new Event('change'));
        await fixture.whenStable();
        expect([...root.querySelectorAll('.bm-board-title')].map((item) => item.textContent?.trim()))
          .toEqual(['Review', 'Appendix']);
        const toggle = root.querySelector<HTMLButtonElement>('[aria-label="Expand or collapse Philips"]')!;
        expect(toggle.getAttribute('aria-expanded')).toBe('true');
        toggle.click();
        await fixture.whenStable();
        expect(root.querySelector('[aria-label="Expand or collapse Projects"]')).toBeNull();
        expect(root.querySelector('#bm-board-folder-appendix')).toBeNull();
        toggle.click();
        await fixture.whenStable();
        const placement = root.querySelector<HTMLSelectElement>('#bm-board-folder-appendix')!;
        placement.value = '';
        placement.dispatchEvent(new Event('change'));
        await fixture.whenStable();
        expect(await folderStore.boardFolder('appendix')).toBeNull();

        const moveFolder = () => root.querySelector<HTMLSelectElement>('#bm-folder-move-' + childFolder.id)!;
        const moveSpy = jest.spyOn(folderStore, 'move');
        moveFolder().value = '';
        moveFolder().dispatchEvent(new Event('change'));
        await new Promise((resolve) => setTimeout(resolve, 0));
        await fixture.whenStable();
        expect(moveSpy).toHaveBeenCalledTimes(1);
        expect((await folderStore.list()).find((folder) => folder.id === childFolder.id)?.parentId).toBeNull();
        expect(moveFolder().value).toBe('');
        moveFolder().value = rootFolder.id;
        expect(moveFolder().value).toBe(rootFolder.id);
        moveFolder().dispatchEvent(new Event('change'));
        await new Promise((resolve) => setTimeout(resolve, 0));
        await fixture.whenStable();
        expect(moveSpy).toHaveBeenCalledTimes(2);
        expect((await folderStore.list()).find((folder) => folder.id === childFolder.id)?.parentId).toBe(rootFolder.id);

        const newName = root.querySelector<HTMLInputElement>('#bm-new-folder')!;
        newName.value = 'Archive';
        const createForm = newName.closest('form')!;
        createForm.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        await fixture.whenStable();
        expect((await folderStore.list()).some((folder) => folder.name === 'Archive')).toBe(true);

        root.querySelector<HTMLButtonElement>('[aria-label="Rename folder Projects"]')!.click();
        await fixture.whenStable();
        const rename = root.querySelector<HTMLInputElement>('#bm-folder-rename-' + childFolder.id)!;
        rename.value = 'Appendices';
        rename.closest('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        await fixture.whenStable();
        expect((await folderStore.list()).some((folder) => folder.name === 'Appendices')).toBe(true);
      } finally {
        fixture.destroy();
        await folderStore.close();
        await WorkspaceFolderStore.discard(folderStore.workspace);
      }
    });
  });

  describe('NodeView', () => {
    it('does not render a child checkbox for retained legacy todo metadata', async () => {
      const parent = store.createRootAt({ x: 0, y: 0 }, { edit: false });
      const child = store.addChild(parent, false)!;
      store.mutate((doc) => { doc.nodes[parent].todo = true; doc.nodes[child].checked = true; });
      const fixture = TestBed.createComponent(NodeHost);
      fixture.componentRef.setInput('id', child);
      await fixture.whenStable();
      expect((fixture.nativeElement as HTMLElement).querySelector('input[type="checkbox"]')).toBeNull();
    });

    it('counts only direct children in a collapsed node badge and labels', async () => {
      const id = store.createRootAt({ x: 0, y: 0 }, { edit: false });
      const child = store.addChild(id, false)!;
      store.addChild(id, false);
      store.addChild(child, false);
      store.mutate((doc) => { doc.nodes[id].collapsed = true; });
      const fixture = TestBed.createComponent(NodeHost);
      fixture.componentRef.setInput('id', id);
      await fixture.whenStable();
      const node = (fixture.nativeElement as HTMLElement).querySelector('[data-node-id]')!;
      const toggle = node.querySelector('.bm-collapse')!;
      expect(toggle.textContent?.trim()).toBe('2');
      expect(toggle.getAttribute('aria-label')).toBe('Expand 2 direct children');
      expect(node.getAttribute('aria-label')).toContain('2 direct children hidden');
    });

    it.each(['none', 'rectangle', 'rounded'] as const)('renders the %s shape', async (shape) => {
      const id = store.createRootAt({ x: 40, y: 80 }, { shape, edit: false });
      const fixture = TestBed.createComponent(NodeHost);
      fixture.componentRef.setInput('id', id);
      await fixture.whenStable();
      const el = (fixture.nativeElement as HTMLElement).querySelector('[data-node-id]') as HTMLElement;
      expect(el.classList).toContain(`shape-${shape}`);
      expect(el.getAttribute('role')).toBe('treeitem');
      expect(el.style.transform).toBe('translate(40px, 80px)');
    });

    it('shows color, emoji, tag chips and checklist progress', async () => {
      const id = store.createRootAt({ x: 0, y: 0 }, { edit: false });
      store.mutate((d) => {
        d.tags['t'] = { id: 't', name: 'work', color: 'blue' };
        d.nodes[id].tags = ['t'];
        d.nodes[id].color = 'green';
        d.nodes[id].emoji = '🛒';
        d.nodes[id].kind = 'checklist';
        d.nodes[id].items = [
          { id: 'a', text: 'milk', checked: true },
          { id: 'b', text: 'eggs', checked: false },
        ];
      });
      const fixture = TestBed.createComponent(NodeHost);
      fixture.componentRef.setInput('id', id);
      await fixture.whenStable();
      const el = (fixture.nativeElement as HTMLElement).querySelector('[data-node-id]') as HTMLElement;
      expect(el.classList).toContain('colored');
      expect(el.style.getPropertyValue('--node-color')).toBe('var(--c-green)');
      expect(el.textContent).toContain('🛒');
      expect(el.querySelector('.bm-chip')?.textContent).toContain('work');
      expect(el.textContent).toContain('1/2');
      expect(el.getAttribute('aria-label')).toContain('1 of 2 done');
    });

    it('labels the bottom handle as sibling and the right handle as child', async () => {
      const id = store.createRootAt({ x: 0, y: 0 }, { edit: false });
      store.select([id]);
      const fixture = TestBed.createComponent(NodeHost);
      fixture.componentRef.setInput('id', id);
      await fixture.whenStable();
      const root = fixture.nativeElement as HTMLElement;
      const bottomHandle = root.querySelector('.bm-handle.side-bottom') as HTMLButtonElement;
      const rightHandle = root.querySelector('.bm-handle.side-right') as HTMLButtonElement;

      expect(bottomHandle.title).toBe('Add sibling');
      expect(rightHandle.title).toBe('Add child');

      const existing = new Set(Object.keys(store.doc().nodes));
      bottomHandle.click();
      await fixture.whenStable();
      const siblingId = Object.keys(store.doc().nodes).find((nodeId) => !existing.has(nodeId))!;
      expect(store.doc().nodes[siblingId].parentId).toBe(store.doc().nodes[id].parentId);

      store.select([id]);
      fixture.detectChanges();
      const childHandle = root.querySelector('.bm-handle.side-right') as HTMLButtonElement;
      const beforeChild = new Set(Object.keys(store.doc().nodes));
      childHandle.click();
      await fixture.whenStable();
      const childId = Object.keys(store.doc().nodes).find((nodeId) => !beforeChild.has(nodeId))!;
      expect(store.doc().nodes[childId].parentId).toBe(id);
    });
  });

  describe('EdgeLayer', () => {
    const setup = async () => {
      const a = store.createRootAt({ x: 0, y: 0 }, { edit: false });
      const b = store.addChild(a, false)!;
      const c = store.createRootAt({ x: 0, y: 400 }, { edit: false });
      const linkId = store.addLink(b, c)!;
      const fixture = TestBed.createComponent(EdgeLayer);
      await fixture.whenStable();
      const root = fixture.nativeElement as HTMLElement;
      const hier = () => root.querySelector('.bm-edge') as SVGPathElement;
      const link = () => root.querySelector('.bm-link:not(.preview)') as SVGPathElement;
      return { a, b, c, linkId, fixture, hier, link };
    };

    it('draws both relation types with the same solid, untapered default', async () => {
      const { hier, link } = await setup();
      for (const el of [hier(), link()]) {
        expect(el.style.getPropertyValue('stroke-width')).toBe('2px');
        expect(el.style.getPropertyValue('stroke-dasharray')).toBe('');
        expect(el.style.getPropertyValue('stroke')).toBe('');
        expect(el.getAttribute('marker-end')).toBeNull();
        expect(el.getAttribute('d')).not.toContain('Z');
      }
    });

    it('applies per-edge pattern, color and width only to the styled edge', async () => {
      const { b, linkId, fixture, hier, link } = await setup();
      store.mutate((d) => {
        d.nodes[b].edgeStyle = { pattern: 'dashed', color: 'red', width: 4 };
        d.links[linkId].edgeStyle = { pattern: 'dotted', width: 1 };
      });
      await fixture.whenStable();
      expect(hier().style.getPropertyValue('stroke')).toBe('var(--c-red)');
      expect(hier().style.getPropertyValue('stroke-width')).toBe('4px');
      expect(hier().style.getPropertyValue('stroke-dasharray')).toBe('16 12');
      expect(link().style.getPropertyValue('stroke-width')).toBe('1px');
      expect(link().style.getPropertyValue('stroke-dasharray')).toBe('0.1 2.5');
      expect(link().style.getPropertyValue('stroke')).toBe('');
    });

    it('renders legacy edges without style fields using the default', async () => {
      const { b, fixture, hier } = await setup();
      expect(store.doc().nodes[b].edgeStyle).toBeUndefined();
      await fixture.whenStable();
      expect(hier().style.getPropertyValue('stroke-width')).toBe('2px');
    });
  });

  describe('EdgeMenu', () => {
    it('edits pattern, color and thickness of only the selected edge', async () => {
      const a = store.createRootAt({ x: 0, y: 0 }, { edit: false });
      const b = store.addChild(a, false)!;
      const c = store.addChild(a, false)!;
      store.openEdgeMenu({ type: 'hierarchy', childId: b }, { x: 5, y: 5 });
      const fixture = TestBed.createComponent(EdgeMenu);
      await fixture.whenStable();
      const root = fixture.nativeElement as HTMLElement;
      const radio = (group: string, name: string) =>
        [...root.querySelectorAll<HTMLButtonElement>(`[role="group"][aria-label="${group}"] [role="menuitemradio"]`)].find(
          (el) => (el.getAttribute('aria-label') ?? el.textContent?.trim()) === name,
        )!;
      expect(radio('Pattern', 'Solid').getAttribute('aria-checked')).toBe('true');
      radio('Pattern', 'Dashed').click();
      radio('Color', 'Rose').click();
      radio('Thickness', '4 px').click();
      await fixture.whenStable();
      expect(store.doc().nodes[b].edgeStyle).toEqual({ pattern: 'dashed', color: 'rose', width: 4 });
      expect(store.doc().nodes[c].edgeStyle).toBeUndefined();
      expect(radio('Pattern', 'Dashed').getAttribute('aria-checked')).toBe('true');
      (root.querySelector('[role="menuitem"]') as HTMLButtonElement).click();
      expect(store.doc().nodes[b].edgeStyle).toBeUndefined();
    });

    it('edits a cross-link', async () => {
      const a = store.createRootAt({ x: 0, y: 0 }, { edit: false });
      const b = store.createRootAt({ x: 0, y: 400 }, { edit: false });
      const link = store.addLink(a, b)!;
      store.openEdgeMenu({ type: 'link', id: link }, { x: 5, y: 5 });
      const fixture = TestBed.createComponent(EdgeMenu);
      await fixture.whenStable();
      const dotted = [...(fixture.nativeElement as HTMLElement).querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]')].find(
        (el) => el.textContent?.trim() === 'Dotted',
      )!;
      dotted.click();
      expect(store.doc().links[link].edgeStyle).toEqual({ pattern: 'dotted' });
    });
  });

  describe('Settings dialog and localization', () => {
    const closeSpy = jest.fn();

    beforeEach(() => {
      localStorage.clear();
      TestBed.resetTestingModule();
      TestBed.configureTestingModule({
        providers: [
          { provide: BOARD_REPOSITORY, useValue: new MemoryBoardRepository() },
          { provide: DialogRef, useValue: { close: closeSpy } },
        ],
      });
      store = TestBed.inject(EditorStore);
    });

    afterEach(() => {
      setLanguage('en');
      localStorage.clear();
    });

    const open = async (lang?: Language) => {
      const settings = TestBed.inject(SettingsService);
      if (lang) settings.setLanguage(lang);
      const fixture = TestBed.createComponent(SettingsDialog);
      await fixture.whenStable();
      return { fixture, root: fixture.nativeElement as HTMLElement };
    };

    it('has Appearance, Language and Emojis tabs, with the version in the side pane', async () => {
      const { root } = await open();
      const tabs = [...root.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
      expect(tabs.map((b) => b.textContent?.trim())).toEqual(['Appearance', 'Language', 'Emojis']);
      expect(tabs[0].getAttribute('aria-selected')).toBe('true');
      expect(root.querySelector('h2')?.textContent).toContain('Appearance');
      expect(root.querySelector('.bm-set-version')?.textContent).toContain(`Version ${APP_INFO.version}`);
      expect(root.textContent).not.toContain('About');
    });

    it('offers only the active themes while retaining Pale Rose', async () => {
      const { root } = await open();
      const options = [...root.querySelectorAll<HTMLOptionElement>('#bm-theme-select option')];
      expect(options.map((option) => option.value)).toEqual(['system', 'light', 'dark', 'pale-rose']);
      expect(options[3].textContent).toContain('Pale Rose');
    });

    it('credits the author in the footer with a link to the homepage', async () => {
      const { root } = await open();
      const footer = root.querySelector('.bm-set-footer') as HTMLElement;
      expect(footer.textContent).toContain('Made by');
      const link = footer.querySelector('a') as HTMLAnchorElement;
      expect(link.textContent).toContain('Muráncsik Adéna Auróra');
      expect(link.href).toBe('https://adena.dev/');
      expect(link.target).toBe('_blank');
      expect(link.rel).toContain('noopener');
    });

    it('persists the chosen theme and language and re-renders in the new language', async () => {
      const { fixture, root } = await open();
      const settings = TestBed.inject(SettingsService);
      const radio = (name: string, value: string) => root.querySelector<HTMLInputElement>(`input[name="${name}"][value="${value}"]`)!;
      const themeSelect = root.querySelector<HTMLSelectElement>('#bm-theme-select')!;
      themeSelect.value = 'dark';
      themeSelect.dispatchEvent(new Event('change'));
      root.querySelectorAll<HTMLButtonElement>('[role="tab"]')[1].click();
      await fixture.whenStable();
      radio('bm-language', 'fr').click();
      await fixture.whenStable();
      expect(settings.theme()).toBe('dark');
      expect(settings.language()).toBe('fr');
      expect(root.querySelector('h2')?.textContent).toContain('Langue');
      expect(root.querySelector('#bm-settings-title')?.textContent).toContain('Paramètres');
      expect(JSON.parse(localStorage.getItem(SETTINGS_STORAGE_KEY)!)).toEqual({ theme: 'dark', language: 'fr' });
    });

    it.each(['en', 'fr', 'hu'] as const)('renders the dialog fully in %s', async (lang) => {
      const { root } = await open(lang);
      const d = DICTIONARIES[lang];
      expect(root.querySelector('#bm-settings-title')?.textContent).toContain(d['settings.title']);
      expect(root.querySelector('h2')?.textContent).toContain(d['settings.appearance']);
      expect(root.textContent).toContain(d['theme.light']);
      expect(root.textContent).toContain(d['theme.system']);
      expect(root.textContent).toContain(d['settings.version']);
      expect(root.querySelector('.bm-set-footer')?.textContent).toContain(d['footer.madeBy']);
      expect(root.querySelector('.bm-set-close')?.getAttribute('aria-label')).toBe(d['common.close']);
    });

    it.each(['fr', 'hu'] as const)('translates the toolbar, selection toolbar and line menu in %s', async (lang) => {
      TestBed.inject(SettingsService).setLanguage(lang);
      const d = DICTIONARIES[lang];
      const a = store.createRootAt({ x: 0, y: 0 }, { edit: false });
      const b = store.addChild(a, false)!;
      store.select([a]);
      const toolbar = TestBed.createComponent(Toolbar);
      const selection = TestBed.createComponent(ContextToolbar);
      await toolbar.whenStable();
      await selection.whenStable();
      const labels = (el: HTMLElement) => [...el.querySelectorAll('[aria-label]')].map((e) => e.getAttribute('aria-label'));
      expect(labels(toolbar.nativeElement)).toEqual(expect.arrayContaining([d['tool.hand'], d['toolbar.undo']]));
      expect(labels(toolbar.nativeElement)).not.toContain(d['toolbar.settings']);
      expect(labels(selection.nativeElement)).toEqual(expect.arrayContaining([d['selection.color'], d['selection.delete']]));

      store.openEdgeMenu({ type: 'hierarchy', childId: b }, { x: 0, y: 0 });
      const menu = TestBed.createComponent(EdgeMenu);
      await menu.whenStable();
      expect(labels(menu.nativeElement)).toEqual(expect.arrayContaining([d['edge.pattern'], d['edge.thickness']]));
      expect((menu.nativeElement as HTMLElement).textContent).toContain(d['edge.reset']);
    });
  });

  describe('Board toolbar actions', () => {
    const setup = async () => {
      await TestBed.inject(BoardSession).init();
      const fixture = TestBed.createComponent(Toolbar);
      await fixture.whenStable();
      const root = fixture.nativeElement as HTMLElement;
      return { fixture, root };
    };

    it('keeps save, import, boards, settings, and inline rename out of the toolbar', async () => {
      const { root } = await setup();
      expect(root.querySelector(
        'button[aria-label="Save"], button[aria-label="Load"], button[aria-label="Rename board"], button[aria-label="Export"], button[aria-label^="Open boards"], button[aria-label="Settings"]',
      )).toBeNull();
      expect(root.querySelector('#bm-board-rename')).toBeNull();
    });
  });

  describe('Color palette and tags', () => {
    beforeEach(() => {
      TestBed.resetTestingModule();
      TestBed.configureTestingModule({
        providers: [
          { provide: BOARD_REPOSITORY, useValue: new MemoryBoardRepository() },
          { provide: DialogRef, useValue: { close: jest.fn() } },
        ],
      });
      store = TestBed.inject(EditorStore);
    });

    it('lists the palette with localized names, one current color and one tab stop', async () => {
      @Component({ selector: 'bm-palette-host', imports: [ColorPalette], template: `<bm-color-palette label="Color" [value]="value" (picked)="last = $event" />` })
      class PaletteHost {
        value: ColorKey | undefined = 'rose';
        last: string | null = null;
      }
      const fixture = TestBed.createComponent(PaletteHost);
      await fixture.whenStable();
      const root = fixture.nativeElement as HTMLElement;
      const swatches = [...root.querySelectorAll<HTMLButtonElement>('.bm-pal-swatch')];
      expect(swatches).toHaveLength(PALETTE_KEYS.length);
      expect(root.querySelectorAll('.bm-swatch-grid')[0].children).toHaveLength(12);
      expect(swatches.map((b) => b.getAttribute('aria-label'))).toEqual(PALETTE_KEYS.map((k) => DICTIONARIES.en[`color.${k}`]));
      expect(swatches.filter((b) => b.getAttribute('aria-checked') === 'true').map((b) => b.dataset['key'])).toEqual(['rose']);
      expect(swatches.filter((b) => b.tabIndex === 0).map((b) => b.dataset['key'])).toEqual(['rose']);
      swatches[0].click();
      expect(fixture.componentInstance.last).toBe('violet');
    });

    it('arrow keys move focus across the grid', async () => {
      @Component({ selector: 'bm-palette-host2', imports: [ColorPalette], template: `<bm-color-palette label="Color" />` })
      class PaletteHost {}
      const fixture = TestBed.createComponent(PaletteHost);
      await fixture.whenStable();
      const key = (k: string) => (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>(`[data-key="${k}"]`)!;
      key('violet').focus();
      key('violet').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
      expect(document.activeElement).toBe(key('orchid'));
      document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
      expect(document.activeElement).toBe(key('tangerine'));
    });

    it('tag manager picks the new tag color and recolors a tag from the palette', async () => {
      const fixture = TestBed.createComponent(TagManager);
      await fixture.whenStable();
      const root = fixture.nativeElement as HTMLElement;
      const click = async (el: Element | null) => {
        (el as HTMLElement).click();
        await fixture.whenStable();
      };
      await click(root.querySelector('button[aria-label^="Color"]'));
      await click(root.querySelector('[data-key="rose"]'));
      expect(root.querySelector('bm-color-palette')).toBeNull();
      const name = root.querySelector('#bm-tag-new') as HTMLInputElement;
      name.value = 'work';
      (root.querySelector('form') as HTMLFormElement).dispatchEvent(new Event('submit', { cancelable: true }));
      await fixture.whenStable();
      const tag = Object.values(store.doc().tags)[0];
      expect(tag).toMatchObject({ name: 'work', color: 'rose' });

      await click(root.querySelector('.bm-tag-item button[aria-label^="Tag color"]'));
      await click(root.querySelector('.bm-tag-item [data-key="navy"]'));
      expect(Object.values(store.doc().tags)[0].color).toBe('navy');
    });
  });

  describe('Toolbar', () => {
    it('reflects the active tool and toggles with aria-pressed', async () => {
      const registry = TestBed.inject(CommandRegistry);
      registry.register([
        { id: 'tool.hand', label: 'Hand', group: 'Tools', keys: ['h'], run: () => store.setTool('hand') },
        { id: 'toggle.snap', label: 'Snap', group: 'View', keys: ['g'], run: () => store.updateSettings({ snap: !store.settings().snap }) },
      ]);
      const fixture = TestBed.createComponent(Toolbar);
      await fixture.whenStable();
      const root = fixture.nativeElement as HTMLElement;
      const btn = (name: string) => root.querySelector(`button[aria-label="${name}"]`) as HTMLButtonElement;
      expect(btn('Pointer').getAttribute('aria-pressed')).toBe('true');
      btn('Hand').click();
      await fixture.whenStable();
      expect(btn('Hand').getAttribute('aria-pressed')).toBe('true');
      expect(btn('Pointer').getAttribute('aria-pressed')).toBe('false');
      expect(btn('Hand').getAttribute('title')).toBe('Hand (H)');
      expect(btn('Undo').disabled).toBe(true);
      const snapBefore = store.settings().snap;
      btn('Snap to grid').click();
      await fixture.whenStable();
      expect(btn('Snap to grid').getAttribute('aria-pressed')).toBe(String(!snapBefore));
      expect(btn('Undo').disabled).toBe(false);
    });

    it('shows a fixed-space progress indicator for local saves and cloud sync', async () => {
      const session = TestBed.inject(BoardSession);
      const workspace = TestBed.inject(WorkspaceSession);
      const fixture = TestBed.createComponent(AccountActions);
      await fixture.whenStable();
      const root = fixture.nativeElement as HTMLElement;

      expect(root.querySelector('.bm-account-save-progress')).toBeNull();
      expect(root.querySelector('.bm-save-spinner')).toBeNull();

      session.status.set('saving');
      fixture.detectChanges();
      expect(root.querySelector('.bm-account-save-progress .bm-save-spinner')).not.toBeNull();
      expect(root.querySelector('[role="status"]')?.textContent).toBe('Saving…');

      session.status.set('saved');
      workspace.account.set({ id: 'account', username: 'test', display_name: 'Test', role: 'basic' });
      workspace.syncState.set('syncing');
      fixture.detectChanges();
      expect(root.querySelector('.bm-account-save-progress .bm-save-spinner')).not.toBeNull();
      expect(root.querySelector('[role="status"]')?.textContent).toBe('Syncing to cloud');
    });
  });

  describe('ContextToolbar', () => {
    it('requires explicit confirmation before moving a child subtree to a new board', async () => {
      const session = TestBed.inject(BoardSession);
      await session.init();
      const parent = store.createRootAt({ x: 0, y: 0 }, { edit: false });
      store.select([parent]);
      const child = store.addChild(parent, false)!;
      store.select([child]);
      const fixture = TestBed.createComponent(ContextToolbar);
      await fixture.whenStable();
      const button = (fixture.nativeElement as HTMLElement)
        .querySelector<HTMLButtonElement>('button[aria-label="Move subtree to a new board"]');
      expect(button).not.toBeNull();
      button!.click();
      await fixture.whenStable();
      const dialog = document.querySelector<HTMLElement>('bm-move-subtree-dialog')!;
      expect(dialog.textContent).toContain('detached from its current parent');
      expect(dialog.querySelector<HTMLInputElement>('#bm-move-subtree-name')?.value).toBe(store.label(child));
      dialog.querySelector<HTMLButtonElement>('button:not(.bm-primary)')!.click();
      await fixture.whenStable();
      expect(store.doc().nodes[child]?.parentId).toBe(parent);
      expect(session.boards()).toHaveLength(1);
    });

    it('does not reparent a same-id board after the workspace changes', async () => {
      const session = TestBed.inject(BoardSession);
      await session.init();
      const source = store.createRootAt({ x: 0, y: 0 }, { edit: false });
      const target = store.createRootAt({ x: 100, y: 0 }, { edit: false });
      store.select([source]);
      const fixture = TestBed.createComponent(ContextToolbar);
      await fixture.whenStable();
      (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('button[aria-label="Attach to another parent"]')!.click();
      await fixture.whenStable();
      jest.spyOn(session, 'repository', 'get').mockReturnValue(new MemoryBoardRepository());
      const select = document.querySelector<HTMLSelectElement>('#bm-reparent-target')!;
      select.value = target;
      select.dispatchEvent(new Event('change'));
      await fixture.whenStable();
      const dialog = document.querySelector<HTMLElement>('bm-reparent-dialog')!;
      dialog.querySelector<HTMLButtonElement>('.bm-primary')!.click();
      await fixture.whenStable();
      expect(dialog.querySelector('[role=alert]')?.textContent).toContain('no longer available');
      expect(store.doc().nodes[source].parentId).toBeNull();
    });

    it('offers conversion of a checklist to text', async () => {
      const id = store.createRootAt({ x: 0, y: 0 }, { edit: false });
      store.mutate((doc) => {
        doc.nodes[id].kind = 'checklist';
        doc.nodes[id].items = [{ id: 'item', text: 'Milk', checked: true }];
      });
      store.select([id]);
      const fixture = TestBed.createComponent(ContextToolbar);
      await fixture.whenStable();
      const button = (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('button[aria-label="Convert checklist to text"]');
      expect(button).not.toBeNull();
      button!.click();
      expect(store.doc().nodes[id].kind).toBe('topic');
    });

    it('applies shape to selected nodes without offering child-todo mode', async () => {
      const a = store.createRootAt({ x: 0, y: 0 }, { edit: false });
      const b = store.createRootAt({ x: 0, y: 200 }, { edit: false });
      store.select([a, b]);
      const fixture = TestBed.createComponent(ContextToolbar);
      await fixture.whenStable();
      const root = fixture.nativeElement as HTMLElement;
      (root.querySelector('button[aria-label="Rectangle"]') as HTMLButtonElement).click();
      expect(store.doc().nodes[a].shape).toBe('rectangle');
      expect(store.doc().nodes[b].shape).toBe('rectangle');
      expect(root.querySelector('button[aria-label="Todo list for children"]')).toBeNull();
      store.beginEdit(a);
      await fixture.whenStable();
      fixture.detectChanges();
      expect(root.hidden).toBe(false);
      expect(root.querySelector('[aria-label="Color"]')).not.toBeNull();
      expect(root.querySelector('[aria-label="Emoji"]')).not.toBeNull();
      expect(root.querySelector('[aria-label="Tags"]')).not.toBeNull();
      expect(root.querySelector('[aria-label="Delete"]')).not.toBeNull();
    });
  });
});
