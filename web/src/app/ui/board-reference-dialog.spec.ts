import 'fake-indexeddb/auto';
import { deserialize, serialize } from 'node:v8';
import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { TestBed } from '@angular/core/testing';
import { createBoard, createNode, ROOT_KEY, SCHEMA_VERSION, textDoc } from '../core/model';
import { EditorStore } from '../editor/editor-store';
import { BOARD_REPOSITORY, MemoryBoardRepository } from '../persistence/board-repository';
import { BoardSession } from '../persistence/board-session';
import { AccountBoardCache } from '../persistence/account-cache';
import { BoardReferenceDialog } from './board-reference-dialog';

describe('cross-board references', () => {
  const originalClone = globalThis.structuredClone;
  beforeAll(() => { globalThis.structuredClone = (value) => deserialize(serialize(value)); });
  afterAll(() => { globalThis.structuredClone = originalClone; });
  let repo: MemoryBoardRepository;
  let session: BoardSession;
  let store: EditorStore;
  let close: jest.Mock;

  beforeEach(async () => {
    localStorage.clear();
    repo = new MemoryBoardRepository();
    close = jest.fn();
    TestBed.configureTestingModule({ providers: [
      { provide: BOARD_REPOSITORY, useValue: repo },
      { provide: DIALOG_DATA, useValue: { boardId: 'source', nodeId: 'from', repository: repo } },
      { provide: DialogRef, useValue: { close } },
    ] });
    store = TestBed.inject(EditorStore);
    session = TestBed.inject(BoardSession);
    const source = createBoard('Source', 'source');
    source.nodes['from'] = createNode({ id: 'from', text: textDoc('Start') });
    source.children[ROOT_KEY] = ['from'];
    const target = createBoard('Target', 'target');
    target.nodes['parent'] = createNode({ id: 'parent', text: textDoc('Parent'), collapsed: true });
    target.nodes['to'] = createNode({ id: 'to', parentId: 'parent', text: textDoc('Destination') });
    target.children[ROOT_KEY] = ['parent'];
    target.children['parent'] = ['to'];
    const camera = { x: 0, y: 0, zoom: 1 };
    await repo.save({ id: source.id, name: source.name, doc: source, camera, updatedAt: 2, schemaVersion: SCHEMA_VERSION }, null);
    await repo.save({ id: target.id, name: target.name, doc: target, camera, updatedAt: 1, schemaVersion: SCHEMA_VERSION }, null);
    await session.init();
    await session.open('source');
  });

  async function addLink() {
    const fixture = TestBed.createComponent(BoardReferenceDialog);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    const board = root.querySelector<HTMLSelectElement>('#bm-reference-board')!;
    board.value = 'target';
    board.dispatchEvent(new Event('change'));
    await fixture.whenStable();
    const node = root.querySelector<HTMLSelectElement>('#bm-reference-node')!;
    node.value = 'to';
    node.dispatchEvent(new Event('change'));
    await fixture.whenStable();
    [...root.querySelectorAll('button')].find((button) => button.textContent?.trim() === 'Add link')!.click();
    await fixture.whenStable();
    return { fixture, root };
  }

  it('creates a durable link and follows it to a collapsed target', async () => {
    const { fixture, root } = await addLink();
    await session.flush();
    expect(Object.values(store.doc().references ?? {})).toMatchObject([{ from: 'from', boardId: 'target', nodeId: 'to' }]);
    expect((await repo.load('source'))?.doc).toMatchObject({ references: store.doc().references });
    [...root.querySelectorAll('button')].find((button) => button.textContent?.includes('Target / Destination'))!.click();
    await fixture.whenStable();
    expect(store.doc().id).toBe('target');
    expect(store.visibleIds()).toContain('to');
    expect(store.selectedIds()).toEqual(['to']);
    expect(close).toHaveBeenCalled();
  });

  it('keeps the reference and explains an unavailable destination', async () => {
    const { fixture, root } = await addLink();
    const link = [...root.querySelectorAll('button')].find((button) => button.textContent?.includes('Target / Destination'))!;
    await repo.delete('target');
    link.click();
    await fixture.whenStable();
    expect(root.querySelector('[role="alert"]')?.textContent).toContain('unavailable');
    expect(store.doc().id).toBe('source');
    expect(Object.values(store.doc().references ?? {})).toHaveLength(1);
    expect(close).not.toHaveBeenCalled();
  });

  it('removes a reference without changing either board hierarchy', async () => {
    const { fixture, root } = await addLink();
    root.querySelector<HTMLButtonElement>('[aria-label^="Remove link to"]')!.click();
    await fixture.whenStable();
    await session.flush();
    expect(Object.values(store.doc().references ?? {})).toHaveLength(0);
    expect(store.doc().children[ROOT_KEY]).toEqual(['from']);
    expect((await repo.load('target'))?.doc).toMatchObject({ children: { [ROOT_KEY]: ['parent'], parent: ['to'] } });
  });

  it('does not access a previous workspace after switching', async () => {
    const { fixture, root } = await addLink();
    const link = [...root.querySelectorAll('button')].find((button) => button.textContent?.includes('Target / Destination'))!;
    const account = new AccountBoardCache('00000000-0000-4000-8000-000000000001', 'admin');
    try {
      await session.switchRepository(account);
      expect(session.repository.workspace.kind).toBe('account');
      const load = jest.spyOn(repo, 'load');
      link.click();
      await fixture.whenStable();
      expect(load).not.toHaveBeenCalled();
      expect(root.textContent).not.toContain('Target / Destination');
      expect(close).not.toHaveBeenCalled();
    } finally { await account.close(); }
  });
});
