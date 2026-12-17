/**
 * @jest-environment node
 */
import 'fake-indexeddb/auto';
import { randomUUID } from 'node:crypto';
import { openDB } from 'idb';
import { createBoard, createNode, ROOT_KEY, SCHEMA_VERSION, textDoc } from '../core/model';
import { AccountBoardCache, ACCOUNT_CHUNK_BYTES, PendingChangesError } from './account-cache';
import { BoardRecord } from './board-repository';
import { migrateBoard } from './migrations';

function record(id = randomUUID(), name = 'Base'): Omit<BoardRecord, 'revision'> {
  return { id, name, doc: createBoard(name, id), camera: { x: 0, y: 0, zoom: 1 }, schemaVersion: SCHEMA_VERSION, updatedAt: Date.now() };
}

describe('transactional remote conflict recovery', () => {
  let cache: AccountBoardCache;
  beforeEach(() => { cache = new AccountBoardCache(randomUUID(), 'admin'); });
  afterEach(async () => { await cache.close(); });

  it('preserves both devices with fresh attachment identities and bytes, and never duplicates recovery after restart', async () => {
    const base = record();
    await cache.cacheRemote(base, '1');
    const doc = createBoard('Local edits', base.id);
    const meta = { id: randomUUID(), name: 'local.bin', mime: 'application/octet-stream', size: ACCOUNT_CHUNK_BYTES + 3 };
    doc.nodes['node'] = createNode({ id: 'node', attachments: [meta] });
    doc.children[ROOT_KEY] = ['node'];
    await cache.putAttachment(base.id, meta, new Blob([new Uint8Array(meta.size).fill(37)]), { nodeId: 'node', attachments: [] });
    await cache.save({ ...base, doc, name: doc.name }, 1);
    const pending = (await cache.pending())[0]!;
    await cache.beginMutation(pending.id);
    const remote = { record: record(base.id, 'Other device'), revision: '2' };
    const changed = await cache.reconcileRemote(remote, 2, true, (name) => name + ' recovered');
    expect(changed.notice).toEqual({ name: 'Local edits recovered', deletion: false });
    expect((await cache.load(base.id))?.name).toBe('Other device');
    const copy = (await cache.list()).find((board) => board.id !== base.id)!;
    const recovered = migrateBoard(await cache.load(copy.id));
    const attachment = recovered.doc.nodes['node']!.attachments![0]!;
    expect(attachment.id).not.toBe(meta.id);
    expect((await cache.getAttachment(copy.id, attachment.id))?.size).toBe(meta.size);
    expect([...new Uint8Array(await (await cache.attachmentPart(copy.id, attachment.id, ACCOUNT_CHUNK_BYTES - 1, 4)).arrayBuffer())]).toEqual([37, 37, 37, 37]);
    const pendingOperations = await cache.pending();
    expect(pendingOperations).toHaveLength(2);
    const copyMutation = pendingOperations.find((operation) => operation.boardId === copy.id)!;
    const rebasedMutation = pendingOperations.find((operation) => operation.boardId === base.id)!;
    expect((await cache.beginMutation(copyMutation.id)).expectedRevision).toBeNull();
    expect((await cache.beginMutation(rebasedMutation.id)).expectedRevision).toBe('2');
    await cache.close();
    cache = new AccountBoardCache(cache.accountId, 'admin');
    await expect(cache.reconcileRemote(remote, 2, true, (name) => name + ' recovered')).rejects.toBeInstanceOf(PendingChangesError);
    expect(await cache.list()).toHaveLength(2);
    expect(await cache.getMeta('syncNotice')).toEqual(changed.notice);
  });

  it('honors remote tombstones while keeping offline edits under a separate ID', async () => {
    const base = record();
    await cache.cacheRemote(base, '7');
    await cache.save(record(base.id, 'Offline edits'), 1);
    await cache.reconcileRemote({ id: base.id, revision: '8', deleted: true }, 2, true, (name) => name + ' recovered');
    expect(await cache.load(base.id)).toBeNull();
    expect((await cache.syncBoard(base.id))?.deleted).toBe(true);
    expect(await cache.list()).toHaveLength(1);
    const copy = (await cache.list())[0]!;
    expect(copy.id).not.toBe(base.id);
    expect(copy.name).toBe('Offline edits recovered');
    expect((await cache.pending())[0]?.boardId).toBe(copy.id);
  });

  it('cancels a stale offline deletion without deleting the newer remote board and retains the local version', async () => {
    const base = record();
    await cache.cacheRemote(base, '5');
    await cache.delete(base.id);
    const change = await cache.reconcileRemote({ record: record(base.id, 'New remote content'), revision: '6' },
      2, true, (name) => name + ' recovered');
    expect(change.notice).toEqual({ name: 'Base recovered', deletion: true });
    expect((await cache.load(base.id))?.name).toBe('New remote content');
    expect((await cache.list()).map((board) => board.name).sort()).toEqual(['Base recovered', 'New remote content']);
    expect((await cache.pending()).map((op) => op.kind)).toEqual(['save']);
  });

  it('rebases camera-only work across JSONB key ordering without creating a content conflict copy', async () => {
    const base = record();
    await cache.cacheRemote(base, '1');
    const doc = Object.fromEntries(Object.entries(migrateBoard(base).doc).reverse());
    await cache.save({ ...base, doc, camera: { x: 200, y: 100, zoom: 2 } }, 1);
    const changed = await cache.reconcileRemote({ record: record(base.id, 'Other content'), revision: '2' }, 2, true, (name) => name + ' copy');
    expect(changed.notice).toBeUndefined();
    expect(await cache.list()).toHaveLength(1);
    const current = await cache.load(base.id);
    expect(current?.name).toBe('Other content');
    expect(current?.camera).toEqual({ x: 200, y: 100, zoom: 2 });
    const pending = (await cache.pending())[0]!;
    expect((await cache.beginMutation(pending.id)).expectedRevision).toBe('2');
  });

  it('rebases independent edits on existing nodes without losing either device or creating a copy', async () => {
    const base = record();
    const doc = migrateBoard(base).doc;
    doc.nodes['node'] = createNode({ id: 'node' });
    doc.children[ROOT_KEY] = ['node'];
    const original = { ...base, doc };
    await cache.cacheRemote(original, '1');
    const local = structuredClone(doc);
    local.nodes['node']!.color = 'violet';
    await cache.save({ ...original, doc: local }, 1);
    const remote = structuredClone(doc);
    remote.nodes['node']!.emoji = 'A';
    const changed = await cache.reconcileRemote(
      { record: { ...original, doc: remote }, revision: '2' }, 2, true, (name) => name + ' copy',
    );
    expect(changed.notice).toBeUndefined();
    expect(await cache.list()).toHaveLength(1);
    const merged = migrateBoard(await cache.load(base.id)).doc;
    expect(merged.nodes['node']).toMatchObject({ color: 'violet', emoji: 'A' });
    const pending = (await cache.pending())[0]!;
    expect((await cache.beginMutation(pending.id)).expectedRevision).toBe('2');
  });

  it('retains a recovery copy for competing edits to the same node field', async () => {
    const base = record();
    const doc = migrateBoard(base).doc;
    doc.nodes['node'] = createNode({ id: 'node' });
    doc.children[ROOT_KEY] = ['node'];
    const original = { ...base, doc };
    await cache.cacheRemote(original, '1');
    const local = structuredClone(doc);
    local.nodes['node']!.color = 'violet';
    await cache.save({ ...original, doc: local }, 1);
    const remote = structuredClone(doc);
    remote.nodes['node']!.color = 'rose';
    const result = await cache.reconcileRemote(
      { record: { ...original, doc: remote }, revision: '2' }, 2, true, (name) => name + ' copy',
    );
    expect(result.notice?.name).toBe('Base copy');
    expect(migrateBoard(await cache.load(base.id)).doc.nodes['node']!.color).toBe('violet');
    const copy = (await cache.list()).find((board) => board.id !== base.id)!;
    expect(migrateBoard(await cache.load(copy.id)).doc.nodes['node']!.color).toBe('violet');
  });

  it.each([
    ['newer client timestamp', { timestamp: 300, writerId: 'local' }, { timestamp: 200, writerId: 'remote' }, 'Local edit'],
    ['writer ID tie-break', { timestamp: 200, writerId: 'z-client' }, { timestamp: 200, writerId: 'a-client' }, 'Local edit'],
    ['missing timestamp tie-break', undefined, undefined, 'Remote edit'],
  ] as const)('chooses a deterministic rich-text conflict winner by %s and preserves recovery', async (_label, localStamp, remoteStamp, expected) => {
    const base = record();
    const doc = migrateBoard(base).doc;
    doc.nodes['node'] = createNode({ id: 'node' });
    doc.nodes['node']!.text = textDoc('Base');
    doc.children[ROOT_KEY] = ['node'];
    const original = { ...base, doc };
    await cache.cacheRemote(original, '1');
    const local = structuredClone(doc);
    local.nodes['node']!.text = textDoc('Local edit');
    local.editStamps = localStamp ? { 'node/node/text': localStamp } : {};
    await cache.save({ ...original, doc: local }, 1);
    const remote = structuredClone(doc);
    remote.nodes['node']!.text = textDoc('Remote edit');
    remote.editStamps = remoteStamp ? { 'node/node/text': remoteStamp } : {};
    const result = await cache.reconcileRemote(
      { record: { ...original, doc: remote }, revision: '2' }, 2, true, (name) => name + ' recovered',
    );
    expect(result.notice?.name).toBe('Base recovered');
    expect(migrateBoard(await cache.load(base.id)).doc.nodes['node']!.text).toEqual(textDoc(expected));
    const copy = (await cache.list()).find((board) => board.id !== base.id)!;
    expect(migrateBoard(await cache.load(copy.id)).doc.nodes['node']!.text).toEqual(textDoc('Local edit'));
  });

  it('keeps an edited node and its parent context when a concurrent device deletes it', async () => {
    const base = record();
    const doc = migrateBoard(base).doc;
    doc.nodes['parent'] = createNode({ id: 'parent' });
    doc.nodes['child'] = createNode({ id: 'child', parentId: 'parent' });
    doc.children[ROOT_KEY] = ['parent'];
    doc.children['parent'] = ['child'];
    const original = { ...base, doc };
    await cache.cacheRemote(original, '1');
    const local = structuredClone(doc);
    local.nodes['child']!.text = textDoc('Offline edit');
    local.editStamps = { 'node/child/text': { timestamp: 500, writerId: 'offline' } };
    await cache.save({ ...original, doc: local }, 1);
    const remote = structuredClone(doc);
    delete remote.nodes['child'];
    delete remote.children['parent'];
    remote.children[ROOT_KEY] = ['parent'];
    remote.editStamps = { 'node/child/$deleted': { timestamp: 600, writerId: 'remote' } };
    const result = await cache.reconcileRemote(
      { record: { ...original, doc: remote }, revision: '2' }, 2, true, (name) => name + ' recovered',
    );
    expect(result.notice?.name).toBe('Base recovered');
    expect(migrateBoard(await cache.load(base.id)).doc.nodes['child']).toBeUndefined();
    const copy = (await cache.list()).find((board) => board.id !== base.id)!;
    expect(migrateBoard(await cache.load(copy.id)).doc.nodes['child']!.text).toEqual(textDoc('Offline edit'));
    expect(migrateBoard(await cache.load(copy.id)).doc.nodes['child']!.parentId).toBe('parent');
  });

  it('keeps a later node edit on the board when it beats a concurrent deletion timestamp', async () => {
    const base = record();
    const doc = migrateBoard(base).doc;
    doc.nodes['parent'] = createNode({ id: 'parent' });
    doc.nodes['child'] = createNode({ id: 'child', parentId: 'parent' });
    doc.children[ROOT_KEY] = ['parent'];
    doc.children['parent'] = ['child'];
    const original = { ...base, doc };
    await cache.cacheRemote(original, '1');
    const local = structuredClone(doc);
    local.nodes['child']!.text = textDoc('Later edit');
    local.editStamps = { 'node/child/text': { timestamp: 700, writerId: 'local' } };
    await cache.save({ ...original, doc: local }, 1);
    const remote = structuredClone(doc);
    delete remote.nodes['child'];
    delete remote.children['parent'];
    remote.children[ROOT_KEY] = ['parent'];
    remote.editStamps = { 'node/child/$deleted': { timestamp: 600, writerId: 'remote' } };
    await cache.reconcileRemote(
      { record: { ...original, doc: remote }, revision: '2' }, 2, true, (name) => name + ' recovered',
    );
    const merged = migrateBoard(await cache.load(base.id)).doc;
    expect(merged.nodes['child']!.text).toEqual(textDoc('Later edit'));
    expect(merged.children['parent']).toEqual(['child']);
    expect((await cache.list()).some((board) => board.id !== base.id)).toBe(true);
  });

  it('preserves independent field removal when rebasing another field edit', async () => {
    const base = record();
    const doc = migrateBoard(base).doc;
    doc.nodes['node'] = createNode({ id: 'node', color: 'violet' });
    doc.children[ROOT_KEY] = ['node'];
    const original = { ...base, doc };
    await cache.cacheRemote(original, '1');
    const local = structuredClone(doc);
    delete local.nodes['node']!.color;
    await cache.save({ ...original, doc: local }, 1);
    const remote = structuredClone(doc);
    remote.nodes['node']!.emoji = 'A';
    await cache.reconcileRemote(
      { record: { ...original, doc: remote }, revision: '2' }, 2, true, (name) => name + ' copy',
    );
    const node = migrateBoard(await cache.load(base.id)).doc.nodes['node']!;
    expect(node.color).toBeUndefined();
    expect(node.emoji).toBe('A');
  });

  it('merges independent checklist item edits while preserving order', async () => {
    const base = record();
    const doc = migrateBoard(base).doc;
    doc.nodes['node'] = createNode({ id: 'node', kind: 'checklist', items: [
      { id: 'a', text: 'First', checked: false },
      { id: 'b', text: 'Second', checked: false },
    ] });
    doc.children[ROOT_KEY] = ['node'];
    const original = { ...base, doc };
    await cache.cacheRemote(original, '1');
    const local = structuredClone(doc);
    local.nodes['node']!.items![0]!.checked = true;
    await cache.save({ ...original, doc: local }, 1);
    const remote = structuredClone(doc);
    remote.nodes['node']!.items![1]!.text = 'Changed';
    const result = await cache.reconcileRemote(
      { record: { ...original, doc: remote }, revision: '2' }, 2, true, (name) => name + ' copy',
    );
    expect(result.notice).toBeUndefined();
    expect(migrateBoard(await cache.load(base.id)).doc.nodes['node']!.items).toEqual([
      { id: 'a', text: 'First', checked: true },
      { id: 'b', text: 'Changed', checked: false },
    ]);
  });

  it('resolves a same-checklist-item text conflict by its per-item client stamp', async () => {
    const base = record();
    const doc = migrateBoard(base).doc;
    doc.nodes['node'] = createNode({ id: 'node', kind: 'checklist', items: [
      { id: 'item', text: 'Original', checked: false },
    ] });
    doc.children[ROOT_KEY] = ['node'];
    const original = { ...base, doc };
    await cache.cacheRemote(original, '1');
    const local = structuredClone(doc);
    local.nodes['node']!.items![0]!.text = 'Local';
    local.editStamps = { 'checklist/node/item/text': { timestamp: 300, writerId: 'local' } };
    await cache.save({ ...original, doc: local }, 1);
    const remote = structuredClone(doc);
    remote.nodes['node']!.items![0]!.text = 'Remote';
    remote.editStamps = { 'checklist/node/item/text': { timestamp: 200, writerId: 'remote' } };
    await cache.reconcileRemote(
      { record: { ...original, doc: remote }, revision: '2' }, 2, true, (name) => name + ' recovered',
    );
    expect(migrateBoard(await cache.load(base.id)).doc.nodes['node']!.items![0]!.text).toBe('Local');
    const copy = (await cache.list()).find((board) => board.id !== base.id)!;
    expect(migrateBoard(await cache.load(copy.id)).doc.nodes['node']!.items![0]!.text).toBe('Local');
  });

  it('merges a checklist insertion with an independent item edit', async () => {
    const base = record();
    const doc = migrateBoard(base).doc;
    doc.nodes['node'] = createNode({ id: 'node', kind: 'checklist', items: [
      { id: 'a', text: 'First', checked: false },
    ] });
    doc.children[ROOT_KEY] = ['node'];
    const original = { ...base, doc };
    await cache.cacheRemote(original, '1');
    const local = structuredClone(doc);
    local.nodes['node']!.items![0]!.checked = true;
    await cache.save({ ...original, doc: local }, 1);
    const remote = structuredClone(doc);
    remote.nodes['node']!.items!.push({ id: 'b', text: 'Second', checked: false });
    const result = await cache.reconcileRemote(
      { record: { ...original, doc: remote }, revision: '2' }, 2, true, (name) => name + ' copy',
    );
    expect(result.notice).toBeUndefined();
    expect(migrateBoard(await cache.load(base.id)).doc.nodes['node']!.items).toEqual([
      { id: 'a', text: 'First', checked: true },
      { id: 'b', text: 'Second', checked: false },
    ]);
  });

  it('merges independently added attachments without losing local bytes', async () => {
    const base = record();
    const doc = migrateBoard(base).doc;
    doc.nodes['node'] = createNode({ id: 'node' });
    doc.children[ROOT_KEY] = ['node'];
    const original = { ...base, doc };
    await cache.cacheRemote(original, '1');
    const mine = { id: randomUUID(), name: 'mine.txt', mime: 'text/plain', size: 3 };
    const theirs = { id: randomUUID(), name: 'theirs.txt', mime: 'text/plain', size: 4 };
    await cache.putAttachment(base.id, mine, new Blob(['abc']), { nodeId: 'node', attachments: [] });
    const local = structuredClone(doc);
    local.nodes['node']!.attachments = [mine];
    await cache.save({ ...original, doc: local }, 1);
    const remote = structuredClone(doc);
    remote.nodes['node']!.attachments = [theirs];
    const result = await cache.reconcileRemote(
      { record: { ...original, doc: remote }, revision: '2' }, 2, true, (name) => name + ' copy',
    );
    expect(result.notice).toBeUndefined();
    const merged = migrateBoard(await cache.load(base.id)).doc.nodes['node']!.attachments!;
    expect(merged.map((attachment) => attachment.id).sort()).toEqual([mine.id, theirs.id].sort());
    expect(await (await cache.getAttachment(base.id, mine.id))?.text()).toBe('abc');
  });

  it('merges an added child with an independent edit elsewhere', async () => {
    const base = record();
    const doc = migrateBoard(base).doc;
    doc.nodes['parent'] = createNode({ id: 'parent' });
    doc.nodes['other'] = createNode({ id: 'other' });
    doc.children[ROOT_KEY] = ['parent', 'other'];
    const original = { ...base, doc };
    await cache.cacheRemote(original, '1');
    const local = structuredClone(doc);
    local.nodes['child'] = createNode({ id: 'child', parentId: 'parent' });
    local.children['parent'] = ['child'];
    await cache.save({ ...original, doc: local }, 1);
    const remote = structuredClone(doc);
    remote.nodes['other']!.color = 'violet';
    const result = await cache.reconcileRemote(
      { record: { ...original, doc: remote }, revision: '2' }, 2, true, (name) => name + ' copy',
    );
    expect(result.notice).toBeUndefined();
    const merged = migrateBoard(await cache.load(base.id)).doc;
    expect(merged.children['parent']).toEqual(['child']);
    expect(merged.nodes['child']!.parentId).toBe('parent');
    expect(merged.nodes['other']!.color).toBe('violet');
  });

  it('merges an independent board setting and node edit', async () => {
    const base = record();
    const doc = migrateBoard(base).doc;
    doc.nodes['node'] = createNode({ id: 'node' });
    doc.children[ROOT_KEY] = ['node'];
    const original = { ...base, doc };
    await cache.cacheRemote(original, '1');
    const local = structuredClone(doc);
    local.nodes['node']!.color = 'violet';
    await cache.save({ ...original, doc: local }, 1);
    const remote = structuredClone(doc);
    remote.settings.minimap = !doc.settings.minimap;
    const result = await cache.reconcileRemote(
      { record: { ...original, doc: remote }, revision: '2' }, 2, true, (name) => name + ' copy',
    );
    expect(result.notice).toBeUndefined();
    const merged = migrateBoard(await cache.load(base.id)).doc;
    expect(merged.nodes['node']!.color).toBe('violet');
    expect(merged.settings.minimap).toBe(remote.settings.minimap);
  });

  it('merges independent tag definitions and node edits', async () => {
    const base = record();
    const doc = migrateBoard(base).doc;
    doc.nodes['node'] = createNode({ id: 'node' });
    doc.children[ROOT_KEY] = ['node'];
    const original = { ...base, doc };
    await cache.cacheRemote(original, '1');
    const local = structuredClone(doc);
    local.nodes['node']!.color = 'violet';
    await cache.save({ ...original, doc: local }, 1);
    const remote = structuredClone(doc);
    remote.tags['tag'] = { id: 'tag', name: 'Work', color: 'rose' };
    const result = await cache.reconcileRemote(
      { record: { ...original, doc: remote }, revision: '2' }, 2, true, (name) => name + ' copy',
    );
    expect(result.notice).toBeUndefined();
    const merged = migrateBoard(await cache.load(base.id)).doc;
    expect(merged.nodes['node']!.color).toBe('violet');
    expect(merged.tags['tag']?.name).toBe('Work');
  });

  it('keeps recovery if a remotely deleted tag is newly used by a local edit', async () => {
    const base = record();
    const doc = migrateBoard(base).doc;
    doc.tags['tag'] = { id: 'tag', name: 'Work', color: 'rose' };
    doc.nodes['node'] = createNode({ id: 'node' });
    doc.children[ROOT_KEY] = ['node'];
    const original = { ...base, doc };
    await cache.cacheRemote(original, '1');
    const local = structuredClone(doc);
    local.nodes['node']!.tags = ['tag'];
    await cache.save({ ...original, doc: local }, 1);
    const remote = structuredClone(doc);
    delete remote.tags['tag'];
    const result = await cache.reconcileRemote(
      { record: { ...original, doc: remote }, revision: '2' }, 2, true, (name) => name + ' copy',
    );
    expect(result.notice?.name).toBe('Base copy');
    const copy = (await cache.list()).find((board) => board.id !== base.id)!;
    const recovered = migrateBoard(await cache.load(copy.id)).doc;
    expect(recovered.nodes['node']!.tags).toEqual(['tag']);
    expect(recovered.tags['tag']?.name).toBe('Work');
  });

  it('merges a board reference with an independent node edit', async () => {
    const base = record();
    const doc = migrateBoard(base).doc;
    doc.nodes['node'] = createNode({ id: 'node' });
    doc.children[ROOT_KEY] = ['node'];
    const original = { ...base, doc };
    await cache.cacheRemote(original, '1');
    const local = structuredClone(doc);
    local.nodes['node']!.color = 'violet';
    await cache.save({ ...original, doc: local }, 1);
    const remote = structuredClone(doc);
    remote.references = { ref: { id: 'ref', from: 'node', boardId: randomUUID(), nodeId: 'target' } };
    const result = await cache.reconcileRemote(
      { record: { ...original, doc: remote }, revision: '2' }, 2, true, (name) => name + ' copy',
    );
    expect(result.notice).toBeUndefined();
    const merged = migrateBoard(await cache.load(base.id)).doc;
    expect(merged.nodes['node']!.color).toBe('violet');
    expect(merged.references?.['ref']).toEqual(remote.references.ref);
  });

  it('merges a board rename with an independent node edit', async () => {
    const base = record();
    const doc = migrateBoard(base).doc;
    doc.nodes['node'] = createNode({ id: 'node' });
    doc.children[ROOT_KEY] = ['node'];
    const original = { ...base, doc };
    await cache.cacheRemote(original, '1');
    const local = structuredClone(doc);
    local.nodes['node']!.color = 'violet';
    await cache.save({ ...original, doc: local }, 1);
    const remote = structuredClone(doc);
    remote.name = 'Renamed';
    const result = await cache.reconcileRemote(
      { record: { ...original, name: remote.name, doc: remote }, revision: '2' }, 2, true, (name) => name + ' copy',
    );
    expect(result.notice).toBeUndefined();
    const merged = migrateBoard(await cache.load(base.id)).doc;
    expect(merged.name).toBe('Renamed');
    expect(merged.nodes['node']!.color).toBe('violet');
  });

  it('resolves competing board names using the board-name client stamp', async () => {
    const base = record();
    const doc = migrateBoard(base).doc;
    const original = { ...base, doc };
    await cache.cacheRemote(original, '1');
    const local = structuredClone(doc);
    local.name = 'Local name';
    local.editStamps = { 'board/name': { timestamp: 300, writerId: 'local' } };
    await cache.save({ ...original, name: local.name, doc: local }, 1);
    const remote = structuredClone(doc);
    remote.name = 'Remote name';
    remote.editStamps = { 'board/name': { timestamp: 200, writerId: 'remote' } };
    await cache.reconcileRemote(
      { record: { ...original, name: remote.name, doc: remote }, revision: '2' }, 2, true, (name) => name + ' recovered',
    );
    expect(migrateBoard(await cache.load(base.id)).doc.name).toBe('Local name');
  });

  it('merges independently added siblings without dropping their order or hierarchy', async () => {
    const base = record();
    const doc = migrateBoard(base).doc;
    doc.nodes['parent'] = createNode({ id: 'parent' });
    doc.children[ROOT_KEY] = ['parent'];
    const original = { ...base, doc };
    await cache.cacheRemote(original, '1');
    const local = structuredClone(doc);
    local.nodes['local'] = createNode({ id: 'local', parentId: 'parent' });
    local.children['parent'] = ['local'];
    await cache.save({ ...original, doc: local }, 1);
    const remote = structuredClone(doc);
    remote.nodes['remote'] = createNode({ id: 'remote', parentId: 'parent' });
    remote.children['parent'] = ['remote'];
    const result = await cache.reconcileRemote(
      { record: { ...original, doc: remote }, revision: '2' }, 2, true, (name) => name + ' copy',
    );
    expect(result.notice).toBeUndefined();
    const merged = migrateBoard(await cache.load(base.id)).doc;
    expect(merged.children['parent']).toEqual(['local', 'remote']);
    expect(merged.nodes['local']!.parentId).toBe('parent');
    expect(merged.nodes['remote']!.parentId).toBe('parent');
  });

  it('keeps recovery when independently valid reparenting would create a cycle together', async () => {
    const base = record();
    const doc = migrateBoard(base).doc;
    doc.nodes['root-a'] = createNode({ id: 'root-a' });
    doc.nodes['root-b'] = createNode({ id: 'root-b' });
    doc.nodes['a'] = createNode({ id: 'a', parentId: 'root-a' });
    doc.nodes['b'] = createNode({ id: 'b', parentId: 'root-b' });
    doc.children[ROOT_KEY] = ['root-a', 'root-b'];
    doc.children['root-a'] = ['a'];
    doc.children['root-b'] = ['b'];
    const original = { ...base, doc };
    await cache.cacheRemote(original, '1');
    const local = structuredClone(doc);
    local.nodes['a']!.parentId = 'b';
    delete local.children['root-a'];
    local.children['b'] = ['a'];
    await cache.save({ ...original, doc: local }, 1);
    const remote = structuredClone(doc);
    remote.nodes['b']!.parentId = 'a';
    delete remote.children['root-b'];
    remote.children['a'] = ['b'];
    const result = await cache.reconcileRemote(
      { record: { ...original, doc: remote }, revision: '2' }, 2, true, (name) => name + ' copy',
    );
    expect(result.notice?.name).toBe('Base copy');
    const copy = (await cache.list()).find((board) => board.id !== base.id)!;
    expect(migrateBoard(await cache.load(copy.id)).doc.nodes['a']!.parentId).toBe('b');
    expect(migrateBoard(await cache.load(base.id)).doc.nodes['b']!.parentId).toBe('a');
  });

  it('keeps a recovery copy if independently added attachments share an identity', async () => {
    const base = record();
    const doc = migrateBoard(base).doc;
    doc.nodes['node'] = createNode({ id: 'node' });
    doc.children[ROOT_KEY] = ['node'];
    const original = { ...base, doc };
    await cache.cacheRemote(original, '1');
    const file = { id: randomUUID(), name: 'file.txt', mime: 'text/plain', size: 3 };
    await cache.putAttachment(base.id, file, new Blob(['abc']), { nodeId: 'node', attachments: [] });
    const local = structuredClone(doc);
    local.nodes['node']!.attachments = [file];
    await cache.save({ ...original, doc: local }, 1);
    const result = await cache.reconcileRemote(
      { record: { ...original, doc: structuredClone(local) }, revision: '2' }, 2, true, (name) => name + ' copy',
    );
    expect(result.notice?.name).toBe('Base copy');
    const copy = (await cache.list()).find((board) => board.id !== base.id)!;
    const copied = migrateBoard(await cache.load(copy.id)).doc.nodes['node']!.attachments![0]!;
    expect(await (await cache.getAttachment(copy.id, copied.id))?.text()).toBe('abc');
  });

  it('uses recovery rather than merging concurrent files beyond the basic account limit', async () => {
    await cache.close();
    cache = new AccountBoardCache(cache.accountId, 'basic');
    const base = record();
    const doc = migrateBoard(base).doc;
    doc.nodes['node'] = createNode({ id: 'node' });
    doc.children[ROOT_KEY] = ['node'];
    const original = { ...base, doc };
    await cache.cacheRemote(original, '1');
    const mine = { id: randomUUID(), name: 'mine.txt', mime: 'text/plain', size: 3 };
    const theirs = { id: randomUUID(), name: 'theirs.txt', mime: 'text/plain', size: 4 };
    await cache.putAttachment(base.id, mine, new Blob(['abc']), { nodeId: 'node', attachments: [] });
    const local = structuredClone(doc);
    local.nodes['node']!.attachments = [mine];
    await cache.save({ ...original, doc: local }, 1);
    const remote = structuredClone(doc);
    remote.nodes['node']!.attachments = [theirs];
    const result = await cache.reconcileRemote(
      { record: { ...original, doc: remote }, revision: '2' }, 2, true, (name) => name + ' copy',
    );
    expect(result.notice?.name).toBe('Base copy');
    const copy = (await cache.list()).find((board) => board.id !== base.id)!;
    const copied = migrateBoard(await cache.load(copy.id)).doc.nodes['node']!.attachments![0]!;
    expect(await (await cache.getAttachment(copy.id, copied.id))?.text()).toBe('abc');
  });

  it('rolls back recovery entirely on quota failure and never overwrites a concurrent local revision', async () => {
    const base = record();
    await cache.cacheRemote(base, '1');
    await cache.save(record(base.id, 'Pending'), 1);
    const before = await cache.pending();
    const original = IDBObjectStore.prototype.add;
    const quota = jest.spyOn(IDBObjectStore.prototype, 'add').mockImplementation(function (this: IDBObjectStore, ...args) {
      if (this.name === 'boards') throw new DOMException('Full', 'QuotaExceededError');
      return original.apply(this, args);
    });
    try {
      await expect(cache.reconcileRemote({ record: record(base.id, 'Remote'), revision: '2' }, 2, true, (name) => name + ' copy')).rejects.toMatchObject({ name: 'QuotaExceededError' });
      expect(await cache.pending()).toEqual(before);
      expect((await cache.load(base.id))?.name).toBe('Pending');
      expect(await cache.list()).toHaveLength(1);
    } finally { quota.mockRestore(); }
    await cache.save(record(base.id, 'Newer pending'), 2);
    await expect(cache.reconcileRemote({ record: record(base.id, 'Remote'), revision: '2' }, 2, true, (name) => name + ' copy')).rejects.toBeInstanceOf(PendingChangesError);
    expect((await cache.load(base.id))?.name).toBe('Newer pending');
  });

  it('preserves now-over-limit bytes after a role downgrade without granting upload privileges', async () => {
    const base = record();
    const doc = createBoard('Admin work', base.id);
    const meta = { id: randomUUID(), name: 'large', mime: 'application/octet-stream', size: 5_242_881 };
    doc.nodes['node'] = createNode({ id: 'node', attachments: [meta] });
    doc.children[ROOT_KEY] = ['node'];
    await cache.cacheRemote(base, '1');
    await cache.putAttachment(base.id, meta, new Blob([new Uint8Array(meta.size)]), { nodeId: 'node', attachments: [] });
    await cache.save({ ...base, doc, name: doc.name }, 1);
    await cache.close();
    cache = new AccountBoardCache(cache.accountId, 'basic');
    await cache.reconcileRemote({ record: record(base.id, 'Remote'), revision: '2' }, 2, true, (name) => name + ' recovered');
    const copy = (await cache.list()).find((board) => board.id !== base.id)!;
    const copyDoc = migrateBoard(await cache.load(copy.id)).doc;
    const copied = copyDoc.nodes['node']!.attachments![0]!;
    expect((await cache.getAttachment(copy.id, copied.id))?.size).toBe(meta.size);
    expect((await cache.pending())[0]?.boardId).toBe(copy.id);
    expect(cache.attachmentRole).toBe('basic');
  });

  it('never exposes incomplete or oversized downloaded recovery bytes as available', async () => {
    const id = randomUUID();
    const meta = { id: randomUUID(), name: 'file', mime: 'text/plain', size: 3 };
    const stream = (text: string) => new ReadableStream<Uint8Array<ArrayBuffer>>({
      start(controller) { controller.enqueue(new TextEncoder().encode(text)); controller.close(); },
    });
    await expect(cache.receiveAttachment(id, meta, 'node', stream('ab'), new AbortController().signal)).rejects.toThrow('incomplete');
    expect(await cache.listAttachmentIds(id)).toEqual([]);
    await expect(cache.getAttachment(id, meta.id)).rejects.toThrow('not available');
    await expect(cache.receiveAttachment(id, meta, 'node', stream('abcd'), new AbortController().signal)).rejects.toThrow('exceeds');
    expect(await cache.listAttachmentIds(id)).toEqual([]);
    await cache.receiveAttachment(id, meta, 'node', stream('abc'), new AbortController().signal);
    expect(await (await cache.getAttachment(id, meta.id))?.text()).toBe('abc');
  });

  it('retains uncached references and receives recovery downloads in bounded chunks without publishing incomplete bytes', async () => {
    const base = record();
    const doc = createBoard('Remote file', base.id);
    const meta = { id: randomUUID(), name: 'file.bin', mime: 'application/octet-stream', size: ACCOUNT_CHUNK_BYTES + 3 };
    doc.nodes['node'] = createNode({ id: 'node', attachments: [meta] });
    doc.children[ROOT_KEY] = ['node'];
    await cache.cacheRemote({ ...base, doc, name: doc.name }, '1');
    await cache.save({ ...base, doc: { ...doc, name: 'Local' }, name: 'Local' }, 1);
    await cache.reconcileRemote({ record: record(base.id, 'Remote'), revision: '2' }, 2, true, (name) => name + ' copy');
    const copy = (await cache.list()).find((board) => board.id !== base.id)!;
    const copyDoc = migrateBoard(await cache.load(copy.id)).doc;
    const attachment = copyDoc.nodes['node']!.attachments![0]!;
    expect(await cache.attachmentSource(copy.id, attachment.id)).toEqual({ boardId: base.id, id: meta.id });
    const stream = new ReadableStream<Uint8Array<ArrayBuffer>>({
      start(controller) {
        controller.enqueue(new Uint8Array(31).fill(37));
        controller.enqueue(new Uint8Array(meta.size - 31).fill(37));
        controller.close();
      },
    });
    await cache.receiveAttachment(copy.id, attachment, 'node', stream, new AbortController().signal);
    expect(await cache.attachmentSource(copy.id, attachment.id)).toBeNull();
    expect((await cache.getAttachment(copy.id, attachment.id))?.size).toBe(meta.size);
    const db = await openDB(`better-mindmap-account-${cache.accountId}`, 1);
    const chunks: { data: ArrayBuffer }[] = await db.getAll('chunks');
    expect(chunks.map((chunk) => chunk.data.byteLength)).toEqual([ACCOUNT_CHUNK_BYTES, 3]);
    db.close();
  });
});
