/**
 * @jest-environment node
 */
import 'fake-indexeddb/auto';
import { ROOT_KEY, SCHEMA_VERSION, createBoard, createNode, textDoc } from '../core/model';
import { AttachmentPolicyError, BoardRecord, MemoryBoardRepository, RevisionConflictError } from './board-repository';
import { IndexedDbBoardRepository } from './indexeddb-repository';
import { MIGRATIONS, NewerSchemaError, migrateBoard } from './migrations';

function record(id: string, name = 'B'): Omit<BoardRecord, 'revision'> {
  const doc = createBoard(name, id);
  return { id, name, schemaVersion: SCHEMA_VERSION, updatedAt: Date.now(), doc, camera: { x: 0, y: 0, zoom: 1 } };
}

describe.each([
  ['IndexedDB', () => new IndexedDbBoardRepository('test-' + Math.random())],
  ['memory', () => new MemoryBoardRepository()],
])('%s repository', (_name, make) => {
  it('increments revision on each save and lists boards', async () => {
    const repo = make();
    const result = await repo.save(record('a'), null);
    expect(result.revision).toBe(1);
    expect(result.cloud).toEqual({ status: 'not-applicable' });
    expect(result.localDurability).toBe(_name === 'memory' ? 'memory' : 'persistent');
    expect(repo.workspace).toEqual({ kind: 'guest' });
    expect((await repo.save(record('a'), 1)).revision).toBe(2);
    await repo.save(record('b', 'Other'), null);
    expect((await repo.load('a'))?.revision).toBe(2);
    expect((await repo.list()).map((b) => b.id).sort()).toEqual(['a', 'b']);
  });

  it('rejects stale writes', async () => {
    const repo = make();
    await repo.save(record('a'), null);
    await repo.save(record('a'), 1);
    await expect(repo.save(record('a'), 1)).rejects.toBeInstanceOf(RevisionConflictError);
    await expect(repo.save(record('a'), null)).rejects.toBeInstanceOf(RevisionConflictError);
    await expect(repo.save(record('a'), 99)).rejects.toBeInstanceOf(RevisionConflictError);
    await repo.delete('a');
    await expect(repo.save(record('a'), 2)).rejects.toBeInstanceOf(RevisionConflictError);
  });

  it('refuses unsupported and older-schema writes without changing the saved board', async () => {
    const repo = make();
    const current = record('schema', 'Current');
    const doc = createBoard('Current', 'schema');
    doc.nodes['source'] = createNode({ id: 'source' });
    doc.children[ROOT_KEY] = ['source'];
    doc.references = { ref: { id: 'ref', from: 'source', boardId: 'other', nodeId: 'target' } };
    doc.editStamps = { 'node/source/text': { timestamp: 100, writerId: 'device' } };
    doc.contentEditedAt = 100;
    current.doc = doc;
    await repo.save(current, null);
    await expect(repo.save({ ...current, schemaVersion: SCHEMA_VERSION - 1 }, 1)).rejects.toBeInstanceOf(NewerSchemaError);
    await expect(repo.save({ ...record('future'), schemaVersion: SCHEMA_VERSION + 1 }, null)).rejects.toBeInstanceOf(NewerSchemaError);
    const saved = await repo.load('schema');
    expect(saved).toMatchObject({ name: 'Current', schemaVersion: SCHEMA_VERSION, revision: 1 });
    expect(migrateBoard(saved).doc).toEqual(doc);
    expect(await repo.list()).toContainEqual({ id: 'schema', name: 'Current', updatedAt: current.updatedAt, contentEditedAt: 100 });
    expect(await repo.load('future')).toBeNull();
  });

  it('stores, lists and deletes attachments with the board', async () => {
    const repo = make();
    await repo.save(record('a'), null);
    const meta = { id: 'f1', name: 'x.txt', mime: 'text/plain', size: 3 };
    await repo.putAttachment('a', meta, new Blob(['abc'], { type: 'text/plain' }), { nodeId: 'n', attachments: [] });
    expect(await repo.listAttachmentIds('a')).toEqual(['f1']);
    const blob = await repo.getAttachment('a', 'f1');
    expect(await blob?.text()).toBe('abc');
    await repo.delete('a');
    expect(await repo.load('a')).toBeNull();
    expect(await repo.listAttachmentIds('a')).toEqual([]);
  });

  it('saves batched boards and copied files atomically', async () => {
    const repo = make();
    const source = record('source');
    const meta = { id: 'file', name: 'keep.txt', mime: 'text/plain', size: 4 };
    const sourceDoc = createBoard('Source', 'source');
    sourceDoc.nodes.node = createNode({ id: 'node', attachments: [meta] });
    sourceDoc.children[ROOT_KEY] = ['node'];
    await repo.save({ ...source, doc: sourceDoc }, null);
    await repo.putAttachment('source', meta, new Blob(['data']), { nodeId: 'node', attachments: [meta] });

    const destination = record('destination', 'Destination');
    const destinationDoc = createBoard('Destination', 'destination');
    destinationDoc.nodes.node = createNode({ id: 'node', attachments: [meta] });
    destinationDoc.children[ROOT_KEY] = ['node'];
    const writes = [
      { record: { ...destination, doc: destinationDoc }, expectedRevision: null },
      { record: { ...source, doc: sourceDoc, name: 'Source updated' }, expectedRevision: 1 },
    ];
    await expect(repo.saveBatch(writes, [{
      sourceBoardId: 'source', sourceId: meta.id, boardId: 'destination', meta,
      context: { nodeId: 'node', attachments: [meta] },
    }])).resolves.toHaveLength(2);
    expect(await (await repo.getAttachment('destination', meta.id))?.text()).toBe('data');
    expect((await repo.load('source'))?.revision).toBe(2);
    expect((await repo.load('source'))?.name).toBe('Source updated');

    const failed = record('failed');
    await expect(repo.saveBatch([
      { record: failed, expectedRevision: null },
      { record: { ...source, name: 'Must not apply' }, expectedRevision: 2 },
    ], [{
      sourceBoardId: 'source', sourceId: 'missing', boardId: 'failed',
      meta: { ...meta, id: 'missing-copy' }, context: { nodeId: 'node', attachments: [] },
    }])).rejects.toThrow();
    expect(await repo.load('failed')).toBeNull();
    expect((await repo.load('source'))?.name).toBe('Source updated');
    expect((await repo.load('source'))?.revision).toBe(2);
  });

  it('stores meta values', async () => {
    const repo = make();
    await repo.setMeta('lastBoard', 'a');
    expect(await repo.getMeta('lastBoard')).toBe('a');
  });

  it('requires node context and actual-byte metadata and enforces exact guest limits', async () => {
    const repo = make();
    const meta = { id: 'f', name: 'file.bin', mime: 'application/octet-stream', size: 5_242_880 };
    const blob = new Blob([new Uint8Array(meta.size)]);
    await repo.putAttachment('a', meta, blob, { nodeId: 'node', attachments: [] });
    expect((await repo.getAttachment('a', meta.id))?.size).toBe(meta.size);
    await expect(repo.putAttachment('a', { ...meta, id: 'large', size: meta.size + 1 },
      new Blob([new Uint8Array(meta.size + 1)]), { nodeId: 'node', attachments: [] })).rejects.toMatchObject({ violation: 'size' });
    await expect(repo.putAttachment('a', { ...meta, id: 'second' }, blob,
      { nodeId: 'node', attachments: [meta] })).rejects.toMatchObject({ violation: 'count' });
    await expect(repo.putAttachment('a', { ...meta, size: 1 }, blob,
      { nodeId: 'node', attachments: [] })).rejects.toBeInstanceOf(AttachmentPolicyError);
  });
});

it('keeps legacy over-limit IndexedDB bytes readable and removable without migrating guest data', async () => {
  const { openDB } = await import('idb');
  const name = 'legacy-' + Math.random();
  const repo = new IndexedDbBoardRepository(name);
  await repo.save(record('legacy'), null);
  const db = await openDB(name);
  const meta = { id: 'large', name: 'legacy.bin', mime: 'application/octet-stream', size: 10 * 1024 * 1024 };
  await db.put('attachments', { boardId: 'legacy', id: meta.id, meta, data: new Uint8Array(meta.size).buffer });
  expect(db.version).toBe(1);
  expect((await repo.getAttachment('legacy', meta.id))?.size).toBe(meta.size);
  await repo.deleteAttachment('legacy', meta.id);
  expect(await repo.getAttachment('legacy', meta.id)).toBeNull();
  db.close();
});

describe('migrations', () => {
  it('creates deterministic adjacent checklist copies without altering legacy child subtrees', () => {
    const doc = createBoard('Legacy todos', 'legacy-todos');
    const longTitle = 'a'.repeat(2501);
    doc.nodes['root'] = createNode({ id: 'root', text: textDoc('Parent'), todo: true });
    doc.nodes['child'] = createNode({
      id: 'child', parentId: 'root', text: textDoc(longTitle), checked: true, todo: true,
      note: textDoc('Keep note'), attachments: [{ id: 'file', name: 'file.txt', mime: 'text/plain', size: 3 }],
    });
    doc.nodes['grandchild'] = createNode({ id: 'grandchild', parentId: 'child', text: textDoc('Nested'), checked: false });
    doc.children[ROOT_KEY] = ['root'];
    doc.children['root'] = ['child'];
    doc.children['child'] = ['grandchild'];
    doc.links['link'] = { id: 'link', from: 'root', to: 'grandchild' };
    const input = { schemaVersion: 3, doc, camera: { x: 0, y: 0, zoom: 1 }, updatedAt: 1 };
    const first = migrateBoard(input);
    const second = migrateBoard(input);
    expect(second.doc).toEqual(first.doc);
    expect(first.doc.nodes['child']).toEqual(doc.nodes['child']);
    expect(first.doc.nodes['grandchild']).toEqual(doc.nodes['grandchild']);
    expect(first.doc.links).toEqual(doc.links);
    const parentCopy = first.doc.children[ROOT_KEY][1];
    const nestedCopy = first.doc.children['root'][1];
    expect(first.doc.nodes[parentCopy]).toMatchObject({
      kind: 'checklist', parentId: null, items: [{ text: longTitle, checked: true }],
    });
    expect(first.doc.nodes[nestedCopy]).toMatchObject({
      kind: 'checklist', parentId: 'root', items: [{ text: 'Nested', checked: false }],
    });
    expect(first.doc.children['child']).toEqual(['grandchild']);
    expect(migrateBoard(first).doc).toEqual(first.doc);
  });

  it('migrates the former 20,000-node maximum without exceeding the new node limit', () => {
    const doc = createBoard('Maximum', 'maximum');
    for (let i = 0; i < 20_000; i++) {
      const id = `n${i}`;
      doc.nodes[id] = createNode({ id, todo: true });
      doc.children[ROOT_KEY].push(id);
    }
    const migrated = migrateBoard({ schemaVersion: 3, doc });
    expect(Object.keys(migrated.doc.nodes)).toHaveLength(40_000);
    expect(migrated.doc.children[ROOT_KEY]).toHaveLength(40_000);
    expect(new TextEncoder().encode(JSON.stringify(migrated.doc)).byteLength).toBeLessThan(16 * 1024 * 1024);
    expect(migrateBoard(migrated).doc).toEqual(migrated.doc);
  }, 30_000);

  it('avoids existing node identities and assigns colliding migration identities deterministically', () => {
    const doc = createBoard('Collisions', 'collisions');
    const a = 'p'.repeat(70) + 'a';
    const b = 'p'.repeat(70) + 'b';
    const occupied = `legacy-todo:${'p'.repeat(70)}`;
    for (const id of [b, occupied, a]) doc.nodes[id] = createNode({ id, ...(id !== occupied ? { todo: true } : {}) });
    doc.children[ROOT_KEY] = [a, occupied, b];
    const reverse = { ...doc, nodes: Object.fromEntries(Object.entries(doc.nodes).reverse()) };
    const first = migrateBoard({ schemaVersion: 3, doc }).doc;
    const second = migrateBoard({ schemaVersion: 3, doc: reverse }).doc;
    expect(first.children[ROOT_KEY]).toEqual(second.children[ROOT_KEY]);
    expect(first.children[ROOT_KEY]).toHaveLength(5);
    expect(first.nodes[occupied]).toEqual(doc.nodes[occupied]);
  });

  it('passes current version through with validation', () => {
    const b = migrateBoard({ ...record('a'), revision: 3 });
    expect(b.schemaVersion).toBe(SCHEMA_VERSION);
    expect(b.revision).toBe(3);
    expect(b.doc.id).toBe('a');
  });

  it('loads a v1 board with no offsets or edge styles', () => {
    const doc = createBoard('Old', 'old');
    doc.nodes['r'] = createNode({ id: 'r' });
    doc.nodes['c'] = createNode({
      id: 'c', parentId: 'r', x: 40, y: 8, note: textDoc('keep this note'),
      attachments: [{ id: 'file', name: 'file.txt', mime: 'text/plain', size: 3 }],
    });
    doc.children[ROOT_KEY] = ['r'];
    doc.children['r'] = ['c'];
    doc.links['link'] = { id: 'link', from: 'r', to: 'c' };
    const b = migrateBoard({ schemaVersion: 1, doc, camera: { x: 0, y: 0, zoom: 1 } });
    expect(b.schemaVersion).toBe(SCHEMA_VERSION);
    expect(b.doc.nodes['c'].parentId).toBe('r');
    expect(b.doc.nodes['c'].x).toBe(40);
    expect(b.doc.nodes['c'].layoutOffset).toBeUndefined();
    expect(b.doc.nodes['c'].edgeStyle).toBeUndefined();
    expect(b.doc.nodes['c'].note).toEqual(doc.nodes['c'].note);
    expect(b.doc.nodes['c'].attachments).toEqual(doc.nodes['c'].attachments);
    expect(b.doc.links).toEqual(doc.links);
    expect(b.doc.contentEditedAt).toBeUndefined();
  });

  it('preserves versioned references and edit stamps without inventing legacy edit times', () => {
    const original = createBoard('New', 'board');
    original.nodes['source'] = createNode({ id: 'source' });
    original.children[ROOT_KEY] = ['source'];
    const doc = {
      ...original,
      contentEditedAt: 12345,
      references: { ref: { id: 'ref', from: 'source', boardId: 'other', nodeId: 'target' } },
      editStamps: { 'node/source/text': { timestamp: 12345, writerId: 'device-a' } },
    };
    const current = migrateBoard({ ...record('board'), doc }).doc;
    expect(current).toEqual(doc);
    expect(migrateBoard({ ...record('board'), schemaVersion: 2, doc: original }).doc.contentEditedAt).toBeUndefined();
    expect(() => migrateBoard({ ...record('board'), doc: { ...doc, contentEditedAt: -1 } })).toThrow();
    expect(() => migrateBoard({ ...record('board'), doc: { ...doc, references: { ref: { ...doc.references.ref, from: 'missing' } } } })).toThrow();
    expect(() => migrateBoard({ ...record('board'), doc: { ...doc, editStamps: { key: { timestamp: NaN, writerId: 'device' } } } })).toThrow();
  });

  it('preserves valid sibling order while removing duplicate and unrelated entries', () => {
    const doc = createBoard('Order', 'order');
    for (const id of ['a', 'b', 'c']) doc.nodes[id] = createNode({ id, parentId: 'root' });
    doc.nodes['root'] = createNode({ id: 'root' });
    doc.children[ROOT_KEY] = ['root'];
    doc.children['root'] = ['c', 'missing', 'c', 'a'];
    expect(migrateBoard({ schemaVersion: SCHEMA_VERSION, doc }).doc.children['root']).toEqual(['c', 'a', 'b']);
  });

  it('validates deep hierarchies and breaks cycles without detaching unrelated ancestors', () => {
    const doc = createBoard('Deep', 'deep');
    for (let i = 0; i < 16_000; i++) {
      const id = `n${i}`;
      doc.nodes[id] = createNode({ id, parentId: i < 15_999 ? `n${i + 1}` : null });
    }
    doc.nodes['n15999'].parentId = 'n15998';
    const result = migrateBoard({ schemaVersion: SCHEMA_VERSION, doc }).doc;
    expect(result.nodes['n0'].parentId).toBe('n1');
    expect(result.nodes['n15998'].parentId).toBeNull();
    expect(result.nodes['n15999'].parentId).toBe('n15998');
    expect(result.children[ROOT_KEY]).toEqual(['n15998']);
  });

  it('keeps valid offsets and edge styles and drops invalid ones', () => {
    const doc = createBoard('New', 'new');
    doc.nodes['r'] = createNode({ id: 'r' });
    doc.nodes['c'] = createNode({
      id: 'c',
      parentId: 'r',
      layoutOffset: { x: 10, y: -5 },
      edgeStyle: { pattern: 'dashed', color: 'red', width: 4 },
    });
    doc.nodes['d'] = createNode({ id: 'd', parentId: 'r' });
    (doc.nodes['d'] as unknown as Record<string, unknown>)['edgeStyle'] = { pattern: 'wavy', color: 'nope', width: 'x' };
    doc.children[ROOT_KEY] = ['r'];
    doc.children['r'] = ['c', 'd'];
    doc.links['l'] = { id: 'l', from: 'c', to: 'd', edgeStyle: { pattern: 'dotted' } };
    const b = migrateBoard({ schemaVersion: SCHEMA_VERSION, doc, camera: { x: 0, y: 0, zoom: 1 } });
    expect(b.doc.nodes['c'].layoutOffset).toEqual({ x: 10, y: -5 });
    expect(b.doc.nodes['c'].edgeStyle).toEqual({ pattern: 'dashed', color: 'red', width: 4 });
    expect(b.doc.nodes['d'].edgeStyle).toBeUndefined();
    expect(b.doc.links['l'].edgeStyle).toEqual({ pattern: 'dotted' });
  });

  it('accepts palette and older color keys for nodes, tags and edges, and drops unknown ones', () => {
    const doc = createBoard('Colors', 'colors');
    doc.nodes['r'] = createNode({ id: 'r', color: 'rose' });
    doc.nodes['a'] = createNode({ id: 'a', parentId: 'r', color: 'green', edgeStyle: { color: 'navy' } });
    doc.nodes['b'] = createNode({ id: 'b', parentId: 'r' });
    (doc.nodes['b'] as unknown as Record<string, unknown>)['color'] = 'chartreuse';
    doc.tags['t'] = { id: 't', name: 'work', color: 'mint' };
    doc.tags['old'] = { id: 'old', name: 'legacy', color: 'slate' };
    doc.children[ROOT_KEY] = ['r'];
    doc.children['r'] = ['a', 'b'];
    const b = migrateBoard({ schemaVersion: SCHEMA_VERSION, doc, camera: { x: 0, y: 0, zoom: 1 } });
    expect(b.doc.nodes['r'].color).toBe('rose');
    expect(b.doc.nodes['a'].color).toBe('green');
    expect(b.doc.nodes['a'].edgeStyle?.color).toBe('navy');
    expect(b.doc.nodes['b'].color).toBeUndefined();
    expect(b.doc.tags['t'].color).toBe('mint');
    expect(b.doc.tags['old'].color).toBe('slate');
  });

  it('refuses newer versions', () => {
    expect(() => migrateBoard({ ...record('a'), schemaVersion: SCHEMA_VERSION + 1 })).toThrow(NewerSchemaError);
  });

  it('runs ordered migration steps', () => {
    const steps = { 1: (r: Record<string, unknown>) => ({ ...r, camera: { x: 5, y: 0, zoom: 1 } }) };
    const b = migrateBoard({ ...record('a'), schemaVersion: 1 }, steps, 2);
    expect(b.camera.x).toBe(5);
    expect(Object.keys(MIGRATIONS)).toEqual(['1', '2', '3']);
  });
});
