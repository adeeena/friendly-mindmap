import { TestBed } from '@angular/core/testing';
import * as cmd from '../core/commands';
import { removeAttachment } from '../core/commands';
import { createBoard, createNode, ROOT_KEY, SCHEMA_VERSION } from '../core/model';
import { EditorStore } from '../editor/editor-store';
import { AttachmentPolicyError, BOARD_REPOSITORY, MemoryBoardRepository } from './board-repository';
import { BoardSession, defaultBoardName } from './board-session';

describe('guest attachment session', () => {
  let repo: MemoryBoardRepository;
  let session: BoardSession;
  let store: EditorStore;

  beforeEach(() => {
    localStorage.clear();
    repo = new MemoryBoardRepository();
    TestBed.configureTestingModule({ providers: [{ provide: BOARD_REPOSITORY, useValue: repo }] });
    session = TestBed.inject(BoardSession);
    store = TestBed.inject(EditorStore);
    const doc = createBoard('Guest', 'guest');
    doc.nodes['node'] = createNode({ id: 'node' });
    doc.children[ROOT_KEY] = ['node'];
    store.loadBoard({ doc, camera: { x: 0, y: 0, zoom: 1 } });
  });

  it('opens a preserved copy when the original was deleted without awaiting its own in-flight save', async () => {
    const doc = store.doc();
    await repo.save({ id: doc.id, name: doc.name, doc, schemaVersion: SCHEMA_VERSION,
      updatedAt: Date.now(), camera: store.camera() }, null);
    await session.init();
    await repo.delete(doc.id);
    store.renameBoard('Local after deletion');
    await session.flush();
    expect(store.doc().id).not.toBe(doc.id);
    expect(store.doc().name).toContain('Local after deletion');
    expect(await repo.load(doc.id)).toBeNull();
    expect(store.readOnly()).toBe(false);
  });

  it('moves a subtree with files and repairs internal, crossing, and inbound relationships', async () => {
    const source = store.doc();
    const sourceId = source.id;
    const file = { id: 'moving-file', name: 'keep.txt', mime: 'text/plain', size: 4 };
    source.nodes.parent = createNode({ id: 'parent', parentId: 'node' });
    source.nodes.moving = createNode({ id: 'moving', parentId: 'parent', attachments: [file] });
    source.nodes.grandchild = createNode({ id: 'grandchild', parentId: 'moving' });
    source.nodes.staying = createNode({ id: 'staying', parentId: 'parent' });
    source.children[ROOT_KEY] = ['node'];
    source.children.node = ['parent'];
    source.children.parent = ['moving', 'staying'];
    source.children.moving = ['grandchild'];
    source.children.grandchild = [];
    source.children.staying = [];
    source.links.internal = { id: 'internal', from: 'moving', to: 'grandchild' };
    source.links.crossing = { id: 'crossing', from: 'moving', to: 'staying' };
    source.references = {
      outbound: { id: 'outbound', from: 'moving', boardId: 'other', nodeId: 'other-node' },
      inbound: { id: 'inbound', from: 'staying', boardId: sourceId, nodeId: 'moving' },
      internal: { id: 'internal', from: 'moving', boardId: sourceId, nodeId: 'grandchild' },
    };
    await repo.save({
      id: sourceId, name: source.name, schemaVersion: SCHEMA_VERSION, updatedAt: 10,
      doc: source, camera: store.camera(),
    }, null);
    await repo.putAttachment(sourceId, file, new Blob(['data']), { nodeId: 'moving', attachments: [file] });
    const other = createBoard('Other', 'other');
    other.nodes['other-node'] = createNode({ id: 'other-node' });
    other.children[ROOT_KEY] = ['other-node'];
    other.references = {
      incoming: { id: 'incoming', from: 'other-node', boardId: sourceId, nodeId: 'moving' },
    };
    await repo.save({
      id: other.id, name: other.name, schemaVersion: SCHEMA_VERSION, updatedAt: 1,
      doc: other, camera: store.camera(),
    }, null);
    await session.init();

    const destinationId = await session.moveSubtreeToNewBoard('moving', 'Extracted');
    const destination = (await repo.load(destinationId))!;
    const moved = destination.doc as typeof source;
    const remaining = (await repo.load(sourceId))!.doc as typeof source;
    const updatedOther = (await repo.load('other'))!.doc as typeof other;

    expect(moved.children[ROOT_KEY]).toEqual(['moving']);
    expect(moved.nodes.moving?.parentId).toBeNull();
    expect(moved.children.moving).toEqual(['grandchild']);
    expect(moved.links.internal).toMatchObject({ from: 'moving', to: 'grandchild' });
    expect(moved.nodes.moving?.attachments).toEqual([file]);
    expect((await repo.getAttachment(destinationId, file.id))?.size).toBe(4);
    expect(remaining.nodes.moving).toBeUndefined();
    expect(remaining.nodes.staying).toBeDefined();
    expect(remaining.references?.inbound?.boardId).toBe(destinationId);
    expect(Object.values(moved.references ?? {})).toEqual(expect.arrayContaining([
      expect.objectContaining({ from: 'moving', boardId: sourceId, nodeId: 'staying' }),
      expect.objectContaining({ from: 'moving', boardId: 'other', nodeId: 'other-node' }),
    ]));
    expect(Object.values(remaining.references ?? {})).toEqual(expect.arrayContaining([
      expect.objectContaining({ from: 'staying', boardId: destinationId, nodeId: 'moving' }),
    ]));
    expect(updatedOther.references?.incoming?.boardId).toBe(destinationId);
  });

  it('leaves the source subtree and attachment untouched when batch persistence fails', async () => {
    const source = store.doc();
    source.nodes.parent = createNode({ id: 'parent', parentId: 'node' });
    source.nodes.moving = createNode({
      id: 'moving', parentId: 'parent',
      attachments: [{ id: 'file', name: 'keep.txt', mime: 'text/plain', size: 4 }],
    });
    source.children[ROOT_KEY] = ['node'];
    source.children.node = ['parent'];
    source.children.parent = ['moving'];
    source.children.moving = [];
    const saved = await repo.save({
      id: source.id, name: source.name, schemaVersion: SCHEMA_VERSION, updatedAt: Date.now(),
      doc: source, camera: store.camera(),
    }, null);
    await repo.putAttachment(source.id, source.nodes.moving!.attachments![0]!, new Blob(['data']), {
      nodeId: 'moving', attachments: source.nodes.moving!.attachments!,
    });
    await session.init();
    jest.spyOn(repo, 'saveBatch').mockRejectedValue(new Error('Storage unavailable'));

    await expect(session.moveSubtreeToNewBoard('moving', 'Extracted')).rejects.toThrow('Storage unavailable');
    expect((await repo.load(source.id))?.revision).toBe(saved.revision);
    expect(((await repo.load(source.id))?.doc as typeof source).nodes.moving).toBeDefined();
    expect((await repo.getAttachment(source.id, 'file'))?.size).toBe(4);
    expect(await repo.list()).toHaveLength(1);
  });

  it('rejects a subtree that exceeds the destination attachment policy without changing the source', async () => {
    const source = store.doc();
    source.nodes.parent = createNode({ id: 'parent', parentId: 'node' });
    const files = [
      { id: 'first', name: 'one.txt', mime: 'text/plain', size: 1 },
      { id: 'second', name: 'two.txt', mime: 'text/plain', size: 1 },
    ];
    source.nodes.moving = createNode({ id: 'moving', parentId: 'parent', attachments: files });
    source.children[ROOT_KEY] = ['node'];
    source.children.node = ['parent'];
    source.children.parent = ['moving'];
    source.children.moving = [];
    const saved = await repo.save({
      id: source.id, name: source.name, schemaVersion: SCHEMA_VERSION, updatedAt: Date.now(),
      doc: source, camera: store.camera(),
    }, null);
    await repo.putAttachment(source.id, files[0]!, new Blob(['x']), { nodeId: 'moving', attachments: [] });
    await session.init();

    await expect(session.moveSubtreeToNewBoard('moving', 'Extracted')).rejects.toBeInstanceOf(AttachmentPolicyError);
    expect((await repo.load(source.id))?.revision).toBe(saved.revision);
    expect(((await repo.load(source.id))?.doc as typeof source).nodes.moving?.attachments).toEqual(files);
    expect(await repo.list()).toHaveLength(1);
    expect((await repo.getAttachment(source.id, files[0]!.id))?.size).toBe(1);
  });

  it('preserves attachment bytes when unsaved editor work collides with an external local revision', async () => {
    const doc = store.doc();
    await repo.save({ id: doc.id, name: doc.name, doc, schemaVersion: SCHEMA_VERSION,
      updatedAt: Date.now(), camera: store.camera() }, null);
    await session.init();
    expect(await session.attach('node', new File(['Local bytes'], 'keep.txt'))).toEqual({ ok: true });
    await session.flush();
    const before = (await repo.load(doc.id))!;
    const mine = store.doc();
    const meta = mine.nodes['node']!.attachments![0]!;
    await repo.save({ ...before, name: 'External edit', doc: { ...mine, name: 'External edit' } }, before.revision);
    store.renameBoard('Local edit');
    await session.flush();
    const copy = (await repo.list()).find((board) => board.id !== doc.id)!;
    expect(copy.name).toContain('Local edit');
    expect((await repo.getAttachment(copy.id, meta.id))?.size).toBe(11);
    expect((await repo.load(doc.id))?.name).toBe('External edit');
    expect(store.doc().name).toBe('External edit');
    expect(store.readOnly()).toBe(false);
  });

  it('surfaces recovery storage failures while still attempting IndexedDB persistence', async () => {
    const doc = store.doc();
    await repo.save({ id: doc.id, name: doc.name, doc, schemaVersion: SCHEMA_VERSION,
      updatedAt: Date.now(), camera: store.camera() }, null);
    await session.init();
    const quota = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Device storage is full', 'QuotaExceededError');
    });

    try {
      store.renameBoard('Durable without journal');
      await session.flush();
      expect((await repo.load('guest'))?.name).toBe('Durable without journal');
      expect(session.storageWarning()?.key).toBe('msg.recoveryUnavailable');
    } finally { quota.mockRestore(); }
  });

  it('reports an interrupted local write as not saved, keeps the edit dirty and succeeds once storage recovers', async () => {
    const doc = store.doc();
    await repo.save({ id: doc.id, name: doc.name, doc, schemaVersion: SCHEMA_VERSION,
      updatedAt: Date.now(), camera: store.camera() }, null);
    await session.init();
    const interrupted = jest.spyOn(repo, 'save').mockRejectedValue(new DOMException('Device storage is full', 'QuotaExceededError'));
    store.renameBoard('Interrupted write');
    const failed = await session.saveNow();
    expect(failed.ok).toBe(false);
    expect(session.status()).toBe('error');
    expect((await repo.load('guest'))?.name).not.toBe('Interrupted write');
    interrupted.mockRestore();
    const retried = await session.saveNow();
    expect(retried.ok).toBe(true);
    expect((await repo.load('guest'))?.name).toBe('Interrupted write');
  });

  it('does not switch boards when saving the current edits fails', async () => {
    const doc = store.doc();
    const other = createBoard('Other', 'other');
    await repo.save({ id: doc.id, name: doc.name, doc, schemaVersion: SCHEMA_VERSION,
      updatedAt: 2, camera: store.camera() }, null);
    await repo.save({ id: other.id, name: other.name, doc: other, schemaVersion: SCHEMA_VERSION,
      updatedAt: 1, camera: store.camera() }, null);
    await session.init();
    jest.spyOn(repo, 'save').mockRejectedValue(new Error('Storage unavailable'));
    store.renameBoard('Unsaved work');
    expect(await session.open(other.id)).toBe(false);
    expect(store.doc().id).toBe(doc.id);
    expect(store.doc().name).toBe('Unsaved work');
  });

  it('retains the recovery journal after a memory-only save', async () => {
    const doc = store.doc();
    await repo.save({ id: doc.id, name: doc.name, doc, schemaVersion: SCHEMA_VERSION,
      updatedAt: Date.now(), camera: store.camera() }, null);
    await session.init();
    store.renameBoard('Memory fallback');
    await session.flush();
    expect(Object.keys(localStorage).some((key) => key.startsWith('better-mindmap-recovery:guest:'))).toBe(true);
  });

  it('does not journal or save a read-only board', async () => {
    const doc = store.doc();
    await repo.save({ id: doc.id, name: doc.name, doc, schemaVersion: SCHEMA_VERSION,
      updatedAt: Date.now(), camera: store.camera() }, null);
    await session.init();
    const save = jest.spyOn(repo, 'save');
    store.readOnly.set(true);
    store.renameBoard('Do not persist');
    await session.flush();
    expect(store.doc().name).toBe(doc.name);
    expect(save).not.toHaveBeenCalled();
    expect(localStorage.length).toBe(0);
  });

  it('records content edits but not camera-only saves as last-content-edit time', async () => {
    const doc = store.doc();
    await repo.save({ id: doc.id, name: doc.name, doc, schemaVersion: SCHEMA_VERSION,
      updatedAt: 1, camera: store.camera() }, null);
    await session.init();
    const clock = jest.spyOn(Date, 'now').mockReturnValue(1000);
    try {
      store.camera.set({ x: 10, y: 20, zoom: 1 });
      await session.saveNow();
      expect((await repo.load(doc.id))?.doc).not.toHaveProperty('contentEditedAt');
      store.commitText('node', { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Edited' }] }] }, 'text');
      await session.flush();
      expect((await repo.load(doc.id))?.doc).toMatchObject({ contentEditedAt: 1000 });
      clock.mockReturnValue(2000);
      store.camera.set({ x: 30, y: 20, zoom: 1 });
      await session.saveNow();
      expect((await repo.load(doc.id))?.doc).toMatchObject({ contentEditedAt: 1000 });
    } finally { clock.mockRestore(); }
  });

  it('upgrades and timestamps a renamed legacy board that is not open', async () => {
    const active = store.doc();
    const legacy = createBoard('Legacy', 'legacy');
    await repo.save({ id: active.id, name: active.name, doc: active, schemaVersion: SCHEMA_VERSION,
      updatedAt: 1, camera: store.camera() }, null);
    await repo.save({ id: legacy.id, name: legacy.name, doc: legacy, schemaVersion: SCHEMA_VERSION - 1,
      updatedAt: 1, camera: store.camera() }, null);
    await session.init();
    await session.open(active.id);
    const clock = jest.spyOn(Date, 'now').mockReturnValue(3000);
    try {
      await session.rename(legacy.id, 'Renamed');
      expect(await repo.load(legacy.id)).toMatchObject({
        schemaVersion: SCHEMA_VERSION, doc: { name: 'Renamed', contentEditedAt: 3000 },
      });
    } finally { clock.mockRestore(); }
  });

  it('does not delete unknown attachment bytes when opening a newer-schema board', async () => {
    const doc = store.doc();
    await repo.save({ id: doc.id, name: doc.name, doc, schemaVersion: SCHEMA_VERSION,
      updatedAt: Date.now(), camera: store.camera() }, null);
    const meta = { id: 'future-file', name: 'file.txt', mime: 'text/plain', size: 3 };
    await repo.putAttachment(doc.id, meta, new Blob(['abc']), { nodeId: 'node', attachments: [] });
    const load = repo.load.bind(repo);
    jest.spyOn(repo, 'load').mockImplementation(async (id) => {
      const record = await load(id);
      return record ? { ...record, schemaVersion: SCHEMA_VERSION + 1 } : null;
    });
    await session.init();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(store.readOnly()).toBe(true);
    expect((await repo.getAttachment(doc.id, meta.id))?.size).toBe(3);
  });
  it('accepts exact 5 MiB, rejects a second file, and rejects boundary plus one', async () => {
    const exact = new File([new Uint8Array(5_242_880)], 'exact.bin');
    expect(await session.attach('node', exact)).toEqual({ ok: true });
    expect(await session.attach('node', new File(['x'], 'second.txt'))).toEqual({
      ok: false, reason: 'Only one attachment per block is allowed.',
    });
    expect(await session.attach('node', new File([new Uint8Array(5_242_881)], 'large.bin'))).toEqual({
      ok: false, reason: '“large.bin” is larger than the 5 MiB limit.',
    });
    expect(store.doc().nodes['node'].attachments).toHaveLength(1);
  });

  it('reserves an in-flight local node slot', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const put = repo.putAttachment.bind(repo);
    jest.spyOn(repo, 'putAttachment').mockImplementation(async (...args) => { await gate; await put(...args); });
    const first = session.attach('node', new File(['one'], 'first.txt'));
    expect(await session.attach('node', new File(['two'], 'second.txt'))).toMatchObject({ ok: false });
    release();
    expect(await first).toEqual({ ok: true });
    expect(store.doc().nodes['node'].attachments).toHaveLength(1);
  });

  it('does not attach a delayed file to a different board', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const put = repo.putAttachment.bind(repo);
    jest.spyOn(repo, 'putAttachment').mockImplementation(async (...args) => { await gate; await put(...args); });
    const attaching = session.attach('node', new File(['one'], 'file.txt'));
    const other = createBoard('Other', 'other');
    other.nodes['node'] = createNode({ id: 'node' });
    other.children[ROOT_KEY] = ['node'];
    store.loadBoard({ doc: other, camera: { x: 0, y: 0, zoom: 1 } });
    release();
    expect(await attaching).toMatchObject({ ok: false });
    expect(store.doc().nodes['node'].attachments).toBeUndefined();
    expect(await repo.listAttachmentIds('guest')).toEqual([]);
  });

  it('starts local persistence synchronously with a document mutation, before the autosave delay', async () => {
    session.ready.set(true);
    const save = jest.spyOn(repo, 'save');
    store.renameBoard('Immediate');
    expect(save).toHaveBeenCalledTimes(1);
    await session.flush();
    expect((await repo.load('guest'))?.name).toBe('Immediate');
  });

  it('does not mark newer edits saved when an older in-flight snapshot completes', async () => {
    session.ready.set(true);
    let first!: () => void;
    let second!: () => void;
    const firstGate = new Promise<void>((resolve) => { first = resolve; });
    const secondGate = new Promise<void>((resolve) => { second = resolve; });
    const save = repo.save.bind(repo);
    let calls = 0;
    jest.spyOn(repo, 'save').mockImplementation(async (...args) => {
      await (++calls === 1 ? firstGate : secondGate);
      return save(...args);
    });
    store.renameBoard('First');
    store.renameBoard('Second');
    first();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect((await repo.load('guest'))?.name).toBe('First');
    expect(store.doc().name).toBe('Second');
    expect(session.status()).toBe('saving');
    second();
    await session.flush();
    expect((await repo.load('guest'))?.name).toBe('Second');
    expect(session.status()).toBe('saved');
  });

  describe('replacing an attachment', () => {
    const png = (bytes: number) => new File([new Uint8Array(bytes)], 'photo.png', { type: 'image/png' });
    const webp = (bytes: number) => new File([new Uint8Array(bytes)], 'photo.webp', { type: 'image/webp' });
    const currentFiles = () => store.doc().nodes['node']!.attachments;

    async function attachOriginal(): Promise<{ id: string }> {
      expect(await session.attach('node', png(4000))).toEqual({ ok: true });
      store.sealHistory();
      return currentFiles()![0]!;
    }

    it('swaps a file for its optimised version in a single undoable step', async () => {
      const original = await attachOriginal();
      expect(await session.replaceAttachment('node', original.id, webp(900))).toEqual({ ok: true });
      const [replacement] = currentFiles()!;
      expect(currentFiles()).toHaveLength(1);
      expect(replacement).toMatchObject({ name: 'photo.webp', mime: 'image/webp', size: 900 });
      expect(replacement!.id).not.toBe(original.id);
      expect((await session.getAttachment(replacement!.id))?.size).toBe(900);

      store.undo();
      expect(currentFiles()).toHaveLength(1);
      expect(currentFiles()![0]!.id).toBe(original.id);
      expect((await session.getAttachment(original.id))?.size).toBe(4000);
    });

    it('is allowed at the one-file limit yet still enforces the size limit and keeps the original on failure', async () => {
      const original = await attachOriginal();
      expect(await session.replaceAttachment('node', original.id, new File([new Uint8Array(5_242_881)], 'big.png', { type: 'image/png' })))
        .toEqual({ ok: false, reason: '“big.png” is larger than the 5 MiB limit.' });
      expect(currentFiles()!.map((a) => a.id)).toEqual([original.id]);
      expect(await repo.listAttachmentIds('guest')).toEqual([original.id]);
    });

    it('refuses an unknown attachment and a read-only board', async () => {
      const original = await attachOriginal();
      expect(await session.replaceAttachment('node', 'missing', webp(10))).toMatchObject({ ok: false });
      store.readOnly.set(true);
      expect(await session.replaceAttachment('node', original.id, webp(10))).toMatchObject({ ok: false });
      expect(currentFiles()!.map((a) => a.id)).toEqual([original.id]);
    });

    it('discards the new bytes when the original was removed while it was being stored', async () => {
      const original = await attachOriginal();
      let release!: () => void;
      const gate = new Promise<void>((resolve) => { release = resolve; });
      const put = repo.putAttachment.bind(repo);
      jest.spyOn(repo, 'putAttachment').mockImplementation(async (...args) => { await gate; await put(...args); });
      const replacing = session.replaceAttachment('node', original.id, webp(900));
      store.mutate((doc) => removeAttachment(doc, 'node', original.id), { label: 'Remove attachment' });
      release();
      expect(await replacing).toMatchObject({ ok: false });
      expect(currentFiles()).toBeUndefined();
      expect(await repo.listAttachmentIds('guest')).toEqual([original.id]);
    });
  });
});

describe('board naming rules', () => {
  let repo: MemoryBoardRepository;
  let session: BoardSession;

  beforeEach(() => {
    localStorage.clear();
    repo = new MemoryBoardRepository();
    TestBed.configureTestingModule({ providers: [{ provide: BOARD_REPOSITORY, useValue: repo }] });
    session = TestBed.inject(BoardSession);
    TestBed.inject(EditorStore);
  });

  it('defaultBoardName formats "Board YYYY-MM-DD HH:mm" in local time', () => {
    const d = new Date(2026, 10, 10, 15, 4, 0);
    expect(defaultBoardName(d.getTime())).toBe('Board 2026-11-10 15:04');
  });

  it('create with an empty name gets a timestamped default', async () => {
    await session.init();
    const r = await session.create('   ');
    expect(r.ok).toBe(true);
    expect(r.name).toMatch(/^Board \d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
  });

  it('rejects duplicate names case-sensitively on create and rename; allows different case and self-rename', async () => {
    await session.init();
    const a = await session.create('Trip');
    expect(a.ok).toBe(true);
    expect(await session.create('Trip')).toEqual({ ok: false, reason: 'duplicate', name: 'Trip' });
    const lower = await session.create('trip');
    expect(lower.ok).toBe(true);
    expect((await session.rename(lower.id!, 'Trip')).ok).toBe(false);
    expect((await session.rename(a.id!, 'Trip')).ok).toBe(true);
    const empty = await session.rename(a.id!, '  ');
    expect(empty.ok).toBe(true);
    expect(empty.name).toMatch(/^Board \d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
  });
});

describe('moveSubtreeToBoard', () => {
  let repo: MemoryBoardRepository;
  let session: BoardSession;
  let store: EditorStore;

  beforeEach(() => {
    localStorage.clear();
    repo = new MemoryBoardRepository();
    TestBed.configureTestingModule({ providers: [{ provide: BOARD_REPOSITORY, useValue: repo }] });
    session = TestBed.inject(BoardSession);
    store = TestBed.inject(EditorStore);
  });

  const text = (s: string) => ({ type: 'doc' as const, content: [{ type: 'paragraph' as const, content: [{ type: 'text' as const, text: s }] }] });

  it('moves a root subtree with attachments to another board and drops dangling links', async () => {
    await session.init();
    const root = store.createRootAt({ x: 0, y: 0 }, { edit: false });
    const child = store.addChild(root, false);
    const other = store.createRootAt({ x: 400, y: 0 }, { edit: false });
    store.mutate((d) => {
      cmd.setText(d, root, text('Root'));
      cmd.setText(d, child, text('Child'));
      cmd.addLink(d, child, other);
    }, { label: 'setup' });
    await session.attach(root, new File(['hello'], 'a.txt', { type: 'text/plain' }));
    await session.flush();
    const srcId = store.doc().id;
    const oldAttId = store.doc().nodes[root].attachments![0].id;

    const targetDoc = createBoard('Target', 'target-id');
    await repo.save({ id: 'target-id', name: 'Target', schemaVersion: SCHEMA_VERSION, updatedAt: Date.now(), doc: targetDoc, camera: { x: 0, y: 0, zoom: 1 } }, null);
    await session.refreshList();

    const r = await session.moveSubtreeToBoard(root, 'target-id');
    expect(r).toEqual({ moved: 2 });

    const t = (await repo.load('target-id'))!;
    const tNodes = Object.values(t.doc.nodes);
    expect(tNodes).toHaveLength(2);
    const tRoot = tNodes.find((n) => !n.parentId)!;
    expect(cmd.childrenOf(t.doc, tRoot.id)).toHaveLength(1);
    expect(tRoot.attachments).toHaveLength(1);
    expect(tRoot.attachments![0].id).not.toBe(oldAttId);
    expect((await repo.getAttachment('target-id', tRoot.attachments![0].id))!.size).toBe(5);
    // The link to the node that stayed behind is not carried over.
    expect(Object.keys(t.doc.links)).toHaveLength(0);

    await session.flush();
    const s = (await repo.load(srcId))!;
    expect(s.doc.nodes[root]).toBeUndefined();
    expect(s.doc.nodes[other]).toBeDefined();
    expect(Object.keys(s.doc.links)).toHaveLength(0);
  });

  it('refuses non-root nodes', async () => {
    await session.init();
    const root = store.createRootAt({ x: 0, y: 0 }, { edit: false });
    const child = store.addChild(root, false);
    await session.flush();
    await expect(session.moveSubtreeToBoard(child, 'whatever')).resolves.toBeNull();
  });
});
