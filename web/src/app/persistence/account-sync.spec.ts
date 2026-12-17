/**
 * @jest-environment node
 */
import 'fake-indexeddb/auto';
import { randomUUID } from 'node:crypto';
import { createBoard, createNode, ROOT_KEY, SCHEMA_VERSION } from '../core/model';
import { AccountBoardCache } from './account-cache';
import { AccountSync, SyncState } from './account-sync';
import { AuthSession, CloudRequestError } from './auth-client';
import { BoardRecord } from './board-repository';
import { CloudBoardClient, CloudProtocolError } from './cloud-board-client';
import { CloudFolderClient } from './cloud-folder-client';
import { WorkspaceFolderStore } from './workspace-folders';

function record(id = randomUUID(), name = 'Queued'): Omit<BoardRecord, 'revision'> {
  return { id, name, doc: createBoard(name, id), schemaVersion: SCHEMA_VERSION,
    updatedAt: Date.now(), camera: { x: 0, y: 0, zoom: 1 } };
}
function session(id: string): AuthSession {
  return { account: { id, role: 'admin', username: 'test', display_name: 'Test' },
    sessionId: randomUUID(), csrfToken: 'a'.repeat(64), expiresAt: '2099-01-01T00:00:00Z' };
}
function gate() {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => { release = resolve; });
  return { promise, release };
}

describe('durable account replay', () => {
  const caches: AccountBoardCache[] = [];
  const coordinators: AccountSync[] = [];
  const folderStores: WorkspaceFolderStore[] = [];
  function setup(account = randomUUID(), client = {
    stage: jest.fn().mockResolvedValue(undefined),
    upload: jest.fn().mockResolvedValue(undefined),
    commit: jest.fn().mockResolvedValue('1'),
    list: jest.fn().mockResolvedValue([]),
    load: jest.fn().mockResolvedValue(null),
    download: jest.fn(),
  }, locks: Pick<LockManager, 'request'> | null = null, folders?: WorkspaceFolderStore) {
    const cache = new AccountBoardCache(account, 'admin');
    const states: SyncState[] = [];
    const current = jest.fn().mockResolvedValue(session(account));
    const events = new EventTarget();
    const recovered = jest.fn();
    const folderDeleteBlocked = jest.fn();
    const changed = jest.fn().mockResolvedValue(undefined);
    const transfer = jest.fn();
    const folderClient = {
      list: jest.fn().mockResolvedValue([]),
      mutate: jest.fn().mockResolvedValue('1'),
    };
    const sync = new AccountSync(cache, {
      current, state: (state) => states.push(state), verified: jest.fn(), client, locks, events, channel: null,
      recovered, changed, transfer, folders, folderClient: folderClient as Pick<CloudFolderClient, 'list' | 'mutate'>,
      folderDeleteBlocked,
    });
    caches.push(cache);
    coordinators.push(sync);
    if (folders) folderStores.push(folders);
    return { cache, sync, states, current, client, events, recovered, changed, transfer, folderClient, folderDeleteBlocked };
  }
  afterEach(async () => {
    await Promise.all(coordinators.splice(0).map((sync) => sync.stop()));
    await Promise.all(folderStores.splice(0).map((folders) => folders.close()));
    await Promise.all(caches.splice(0).map((cache) => cache.close()));
    jest.useRealTimers();
  });

  it('replays the content-edit timestamp unchanged in the queued board', async () => {
    const fixture = setup();
    const board = record();
    board.doc = { ...createBoard(board.name, board.id), contentEditedAt: 1234 };
    await fixture.cache.save(board, null);
    await fixture.sync.synchronize();
    expect(fixture.client.commit.mock.calls[0]![0].record.doc.contentEditedAt).toBe(1234);
    expect((await fixture.cache.load(board.id))?.doc).toMatchObject({ contentEditedAt: 1234 });
    expect(await fixture.cache.pending()).toEqual([]);
  });

  it('resumes an interrupted offline subtree transfer at the destination before removing the source', async () => {
    const fixture = setup();
    const sourceId = randomUUID();
    const destinationId = randomUUID();
    const parentId = randomUUID();
    const movedId = randomUUID();
    const file = { id: randomUUID(), name: 'move.txt', mime: 'text/plain', size: 4 };
    const source = record(sourceId, 'Source');
    const sourceDoc = createBoard(source.name, sourceId);
    sourceDoc.nodes[parentId] = createNode({ id: parentId });
    sourceDoc.nodes[movedId] = createNode({ id: movedId, parentId, attachments: [file] });
    sourceDoc.children[ROOT_KEY] = [parentId];
    sourceDoc.children[parentId] = [movedId];
    sourceDoc.children[movedId] = [];
    await fixture.cache.cacheRemote({ ...source, doc: sourceDoc }, '1');
    await fixture.cache.putAttachment(sourceId, file, new Blob(['data']), {
      nodeId: movedId, attachments: [file],
    });

    const destination = record(destinationId, 'Extracted');
    const destinationDoc = createBoard(destination.name, destinationId);
    destinationDoc.nodes[movedId] = createNode({ ...sourceDoc.nodes[movedId]!, parentId: null });
    destinationDoc.children[ROOT_KEY] = [movedId];
    destinationDoc.children[movedId] = [];
    const remaining = createBoard(source.name, sourceId);
    await fixture.cache.saveBatch([
      { record: { ...destination, doc: destinationDoc }, expectedRevision: null },
      { record: { ...source, doc: remaining }, expectedRevision: 1 },
    ], [{
      sourceBoardId: sourceId, sourceId: file.id, boardId: destinationId, meta: file,
      context: { nodeId: movedId, attachments: [file] },
    }]);

    const order: string[] = [];
    fixture.client.stage.mockImplementation(async () => { order.push('stage'); });
    fixture.client.upload.mockImplementation(async () => { order.push('upload'); });
    fixture.client.commit.mockImplementationOnce(async (operation) => {
      order.push(`commit:${operation.boardId}`);
      throw new TypeError('connection lost after destination upload');
    }).mockImplementation(async (operation) => {
      order.push(`commit:${operation.boardId}`);
      return operation.boardId === destinationId ? '1' : '2';
    });

    await fixture.sync.synchronize();
    expect(order).toEqual(['stage', 'upload', `commit:${destinationId}`]);
    expect((await fixture.cache.pending(10)).map((operation) => operation.boardId)).toEqual([destinationId, sourceId]);
    expect((await fixture.cache.load(sourceId))?.doc).toMatchObject({ nodes: {} });
    expect((await fixture.cache.load(destinationId))?.doc).toMatchObject({ nodes: { [movedId]: { parentId: null } } });
    expect((await fixture.cache.getAttachment(destinationId, file.id))?.size).toBe(file.size);

    await fixture.sync.synchronize();
    expect(order).toEqual([
      'stage', 'upload', `commit:${destinationId}`, `commit:${destinationId}`, `commit:${sourceId}`,
    ]);
    expect(await fixture.cache.pending()).toEqual([]);
    expect(fixture.states.at(-1)).toBe('idle');
  });

  it('replays offline folder operations in order and reuses a mutation ID after a lost response', async () => {
    const accountId = randomUUID();
    const folders = new WorkspaceFolderStore({ kind: 'account', accountId });
    const fixture = setup(accountId, undefined, null, folders);
    const folder = await folders.create('Projects');
    await folders.placeBoard('board', folder.id);
    const queued = await folders.pending();
    fixture.folderClient.mutate.mockRejectedValueOnce(new TypeError('network unavailable'))
      .mockResolvedValueOnce('1').mockResolvedValueOnce('1');
    fixture.folderClient.list.mockImplementation(async () => folders.list());
    fixture.client.list.mockResolvedValue([{
      id: 'board', name: 'Board', revision: '1', updatedAt: 1, deletedAt: null,
      folderId: folder.id, folderRevision: '1',
    }]);

    await fixture.sync.synchronize();
    expect(fixture.states.at(-1)).toBe('retrying');
    expect((await folders.pending())[0]).toMatchObject({
      id: queued[0]!.id, state: 'sending', mutationId: queued[0]!.mutationId,
    });

    await fixture.sync.synchronize();
    expect(fixture.folderClient.mutate.mock.calls.map(([operation]) => [
      operation.kind, operation.mutationId, operation.expectedRevision,
    ])).toEqual([
      ['create', queued[0]!.mutationId, null],
      ['create', queued[0]!.mutationId, null],
      ['place', queued[1]!.mutationId, '0'],
    ]);
    expect(await folders.pending()).toEqual([]);
    expect(await folders.boardFolder('board')).toBe(folder.id);
    expect(fixture.states.at(-1)).toBe('idle');
  });

  it('synchronizes contained board deletions before the recursive folder delete', async () => {
    const accountId = randomUUID();
    const folders = new WorkspaceFolderStore({ kind: 'account', accountId });
    const fixture = setup(accountId, undefined, null, folders);
    const board = record();
    await fixture.cache.cacheRemote(board, '1');
    const folder = await folders.create('Projects');
    const create = (await folders.pending())[0]!;
    await folders.begin(create.id);
    await folders.acknowledge(create.id, '1');
    await folders.placeBoard(board.id, folder.id);
    const placement = (await folders.pending())[0]!;
    await folders.begin(placement.id);
    await folders.acknowledge(placement.id, '1');

    await fixture.cache.delete(board.id);
    await folders.delete(folder.id);
    fixture.client.commit.mockResolvedValue('2');
    fixture.folderClient.mutate.mockRejectedValueOnce(new TypeError('lost folder delete response'))
      .mockResolvedValueOnce('2');
    fixture.client.list.mockResolvedValue([]);
    fixture.folderClient.list.mockResolvedValue([]);
    await fixture.sync.synchronize();

    expect(fixture.client.commit).toHaveBeenCalledTimes(1);
    expect(fixture.folderClient.mutate).toHaveBeenCalledTimes(1);
    expect((await folders.pending())[0]).toMatchObject({ kind: 'delete', state: 'sending' });
    await fixture.sync.synchronize();
    expect(fixture.folderClient.mutate).toHaveBeenCalledTimes(2);
    expect(fixture.folderClient.mutate.mock.calls[0]![0]).toMatchObject({
      kind: 'delete', folderId: folder.id, expectedRevision: '1',
    });
    expect(fixture.folderClient.mutate.mock.calls[1]![0].mutationId)
      .toBe(fixture.folderClient.mutate.mock.calls[0]![0].mutationId);
    expect(fixture.client.commit.mock.invocationCallOrder[0])
      .toBeLessThan(fixture.folderClient.mutate.mock.invocationCallOrder[0]!);
    expect(await folders.pending()).toEqual([]);
    expect(await folders.list()).toEqual([]);
  });

  it('cancels a stale folder deletion when a remote board edit arrives and preserves its attachment', async () => {
    const accountId = randomUUID();
    const folders = new WorkspaceFolderStore({ kind: 'account', accountId });
    const fixture = setup(accountId, undefined, null, folders);
    const board = record();
    const doc = createBoard(board.name, board.id);
    const attachment = { id: randomUUID(), name: 'notes.txt', mime: 'text/plain', size: 4 };
    doc.nodes['node'] = createNode({ id: 'node', attachments: [attachment] });
    doc.children[ROOT_KEY] = ['node'];
    const original = { ...board, doc };
    await fixture.cache.cacheRemote(original, '1');
    await fixture.cache.putAttachment(board.id, attachment, new Blob(['keep']), {
      nodeId: 'node', attachments: [attachment],
    });

    const folder = await folders.create('Projects');
    const create = (await folders.pending())[0]!;
    await folders.begin(create.id);
    await folders.acknowledge(create.id, '1');
    await folders.placeBoard(board.id, folder.id);
    const placement = (await folders.pending())[0]!;
    await folders.begin(placement.id);
    await folders.acknowledge(placement.id, '1');

    await fixture.cache.delete(board.id);
    await folders.delete(folder.id);
    const remoteDoc = structuredClone(doc);
    remoteDoc.nodes['node']!.color = 'violet';
    fixture.client.commit.mockRejectedValueOnce(new CloudRequestError(409, 'REVISION_CONFLICT'))
      .mockResolvedValue('3');
    fixture.client.load.mockResolvedValue({ record: { ...original, doc: remoteDoc }, revision: '2' });
    fixture.client.list.mockResolvedValue([{
      id: board.id, name: board.name, revision: '2', updatedAt: 2, deletedAt: null,
      folderId: folder.id, folderRevision: '1',
    }]);
    fixture.folderClient.mutate.mockRejectedValueOnce(new CloudRequestError(409, 'FOLDER_NOT_EMPTY'));
    fixture.folderClient.list.mockResolvedValue([folder]);

    await fixture.sync.synchronize();
    expect(await folders.pending()).toEqual([]);
    expect(await folders.list()).toEqual([folder]);
    expect(fixture.folderClient.mutate).toHaveBeenCalledTimes(1);
    expect(fixture.folderDeleteBlocked).toHaveBeenCalledTimes(1);
    expect((await fixture.cache.load(board.id))?.doc).toMatchObject({
      nodes: { node: { color: 'violet', attachments: [attachment] } },
    });
    const conflictCopy = (await fixture.cache.list()).find((summary) => summary.id !== board.id);
    expect(conflictCopy).toBeDefined();
    const copy = await fixture.cache.load(conflictCopy!.id);
    const copiedAttachment = copy?.doc.nodes['node']?.attachments?.[0];
    expect(copiedAttachment).toBeDefined();
    expect(await (await fixture.cache.getAttachment(copy!.id, copiedAttachment!.id))?.text()).toBe('keep');
  });

  it('rebases concurrent board placement changes against the latest server revision', async () => {
    const accountId = randomUUID();
    const folders = new WorkspaceFolderStore({ kind: 'account', accountId });
    const fixture = setup(accountId, undefined, null, folders);
    const folder = await folders.create('Projects');
    const create = (await folders.pending())[0]!;
    await folders.begin(create.id);
    await folders.acknowledge(create.id, '1');
    await folders.placeBoard('board', folder.id);

    let remotePlacement = { folderId: null as string | null, revision: '2' };
    const remoteFolder = { ...folder, serverRevision: '1' };
    fixture.folderClient.list.mockResolvedValue([remoteFolder]);
    fixture.client.list.mockImplementation(async () => [{
      id: 'board', name: 'Board', revision: '1', updatedAt: 1, deletedAt: null,
      folderId: remotePlacement.folderId, folderRevision: remotePlacement.revision,
    }]);
    fixture.folderClient.mutate.mockRejectedValueOnce(new CloudRequestError(409, 'REVISION_CONFLICT'))
      .mockImplementationOnce(async (operation) => {
        remotePlacement = { folderId: operation.destinationFolderId ?? null, revision: '3' };
        return '3';
      });

    await fixture.sync.synchronize();
    const [original, retried] = fixture.folderClient.mutate.mock.calls.map(([operation]) => operation);
    expect(original).toMatchObject({ kind: 'place', expectedRevision: '0', destinationFolderId: folder.id });
    expect(retried).toMatchObject({ kind: 'place', expectedRevision: '2', destinationFolderId: folder.id });
    expect(retried?.mutationId).not.toBe(original?.mutationId);
    expect(await folders.pending()).toEqual([]);
    expect(await folders.boardFolder('board')).toBe(folder.id);
    expect(fixture.states.at(-1)).toBe('idle');
  });

  it('retries independent node edits against the newer revision after a conflict', async () => {
    const fixture = setup();
    const board = record();
    const doc = createBoard(board.name, board.id);
    doc.nodes['node'] = createNode({ id: 'node' });
    doc.children[ROOT_KEY] = ['node'];
    const original = { ...board, doc };
    await fixture.cache.cacheRemote(original, '1');
    const local = structuredClone(doc);
    local.nodes['node']!.color = 'violet';
    await fixture.cache.save({ ...original, doc: local }, 1);
    const remote = structuredClone(doc);
    remote.nodes['node']!.emoji = 'A';
    fixture.client.load.mockResolvedValue({ record: { ...original, doc: remote }, revision: '2' });
    fixture.client.commit.mockRejectedValueOnce(new CloudRequestError(409, 'REVISION_CONFLICT'))
      .mockResolvedValueOnce('3');
    await fixture.sync.synchronize();
    const retry = fixture.client.commit.mock.calls[1]![0];
    expect(retry.expectedRevision).toBe('2');
    expect(retry.record.doc.nodes['node']).toMatchObject({ color: 'violet', emoji: 'A' });
    expect(await fixture.cache.pending()).toEqual([]);
    expect(fixture.recovered).not.toHaveBeenCalled();
    expect(fixture.states.at(-1)).toBe('idle');
  });

  it('uploads the local file after merging a remote attachment addition', async () => {
    const fixture = setup();
    const board = record();
    const doc = createBoard(board.name, board.id);
    doc.nodes['node'] = createNode({ id: 'node' });
    doc.children[ROOT_KEY] = ['node'];
    const original = { ...board, doc };
    await fixture.cache.cacheRemote(original, '1');
    const mine = { id: randomUUID(), name: 'mine.txt', mime: 'text/plain', size: 3 };
    const theirs = { id: randomUUID(), name: 'theirs.txt', mime: 'text/plain', size: 4 };
    await fixture.cache.putAttachment(board.id, mine, new Blob(['abc']), { nodeId: 'node', attachments: [] });
    const local = structuredClone(doc);
    local.nodes['node']!.attachments = [mine];
    await fixture.cache.save({ ...original, doc: local }, 1);
    const remote = structuredClone(doc);
    remote.nodes['node']!.attachments = [theirs];
    fixture.client.load.mockResolvedValue({ record: { ...original, doc: remote }, revision: '2' });
    fixture.client.commit.mockRejectedValueOnce(new CloudRequestError(409, 'REVISION_CONFLICT'))
      .mockResolvedValueOnce('3');
    await fixture.sync.synchronize();
    const retry = fixture.client.commit.mock.calls[1]![0];
    expect(retry.expectedRevision).toBe('2');
    expect(retry.record.doc.nodes['node'].attachments.map((file: { id: string }) => file.id).sort())
      .toEqual([mine.id, theirs.id].sort());
    expect(fixture.client.upload).toHaveBeenCalledTimes(1);
    expect(fixture.client.upload.mock.calls[0]![2]).toEqual(mine);
    expect(await (await fixture.cache.getAttachment(board.id, mine.id))?.text()).toBe('abc');
    expect(await fixture.cache.pending()).toEqual([]);
  });

  it('upgrades a definitively rejected old todo mutation without losing the outbox or attachment', async () => {
    const fixture = setup();
    const board = record();
    const doc = createBoard(board.name, board.id);
    doc.nodes['parent'] = createNode({ id: 'parent', todo: true });
    const file = { id: randomUUID(), name: 'keep.txt', mime: 'text/plain', size: 3 };
    doc.nodes['child'] = createNode({ id: 'child', parentId: 'parent', checked: true, attachments: [file] });
    doc.children[ROOT_KEY] = ['parent'];
    doc.children['parent'] = ['child'];
    await fixture.cache.putAttachment(board.id, file, new Blob(['abc']), { nodeId: 'child', attachments: [] });
    await fixture.cache.save({ ...board, doc, schemaVersion: 3 }, null);
    const frozen = await fixture.cache.beginMutation((await fixture.cache.pending())[0]!.id);
    fixture.client.commit.mockRejectedValueOnce(new CloudRequestError(422, 'MIGRATION_REQUIRED'))
      .mockResolvedValueOnce('1');
    await fixture.sync.synchronize();
    const first = fixture.client.commit.mock.calls[0]![0];
    const retry = fixture.client.commit.mock.calls[1]![0];
    expect(first.mutationId).toBe(frozen.mutationId);
    expect(first.record.schemaVersion).toBe(3);
    expect(retry.mutationId).not.toBe(frozen.mutationId);
    expect(retry.record.schemaVersion).toBe(SCHEMA_VERSION);
    expect(retry.record.doc.children[ROOT_KEY]).toHaveLength(2);
    expect(retry.record.doc.nodes['child'].attachments).toEqual([file]);
    expect((await fixture.cache.getAttachment(board.id, file.id))?.size).toBe(3);
    expect((await fixture.cache.load(board.id))?.schemaVersion).toBe(SCHEMA_VERSION);
    expect(await fixture.cache.pending()).toEqual([]);
    expect(fixture.states.at(-1)).toBe('idle');
  });

  it('replays a lost create acknowledgement with identical identity/payload after reload, without clearing newer edits', async () => {
    const first = setup();
    const board = record();
    await first.cache.save(board, null);
    const entered = gate();
    const finish = gate();
    first.client.commit.mockImplementationOnce(async () => {
      entered.release();
      await finish.promise;
      throw new TypeError('Response lost after commit');
    });
    const replay = first.sync.synchronize();
    await entered.promise;
    await first.cache.save({ ...board, name: 'Newer', doc: createBoard('Newer', board.id) }, 1);
    finish.release();
    await replay;
    expect(first.states.at(-1)).toBe('retrying');
    const frozen = first.client.commit.mock.calls[0]![0];
    expect((await first.cache.pending())[0]).toEqual(frozen);
    await first.sync.stop();
    await first.cache.close();
    const reopened = setup(first.cache.accountId);
    reopened.client.commit.mockResolvedValueOnce('1').mockResolvedValueOnce('2');
    await reopened.sync.synchronize();
    expect(reopened.client.commit.mock.calls[0]![0]).toEqual(frozen);
    expect(reopened.client.commit.mock.calls[1]![0]).toMatchObject({ expectedRevision: '1', sequence: 2 });
    expect((await reopened.cache.load(board.id))?.name).toBe('Newer');
    expect((await reopened.cache.load(board.id))?.acknowledgedSequence).toBe(2);
    expect(await reopened.cache.pending()).toEqual([]);
    expect(reopened.states.at(-1)).toBe('idle');
  });

  it('serializes competing tabs with the durable lease even when Web Locks are unavailable', async () => {
    const first = setup();
    const board = record();
    await first.cache.save(board, null);
    const entered = gate();
    const finish = gate();
    first.client.commit.mockImplementationOnce(async () => { entered.release(); await finish.promise; return '1'; });
    const second = setup(first.cache.accountId);
    const replay = first.sync.synchronize();
    await entered.promise;
    await second.sync.synchronize();
    expect(second.client.commit).not.toHaveBeenCalled();
    expect(second.states.at(-1)).toBe('pending');
    finish.release();
    await replay;
    await second.sync.synchronize();
    expect(second.client.commit).not.toHaveBeenCalled();
    expect(second.states.at(-1)).toBe('idle');
    expect(await second.cache.pending()).toEqual([]);
  });

  it('rechecks a changed browser session and retries only for the same account', async () => {
    const fixture = setup();
    const original = session(fixture.cache.accountId);
    const renewed = session(fixture.cache.accountId);
    fixture.current.mockResolvedValueOnce(original).mockResolvedValue(renewed);
    fixture.client.commit.mockRejectedValueOnce(new CloudRequestError(401, 'SESSION_CHANGED'));
    await fixture.cache.save(record(), null);
    await fixture.sync.synchronize();
    expect(fixture.states.at(-1)).toBe('retrying');
    expect(await fixture.cache.pending()).toHaveLength(1);
    await fixture.sync.synchronize();
    expect(fixture.states.at(-1)).toBe('idle');
    expect(await fixture.cache.pending()).toEqual([]);
    expect(fixture.client.commit.mock.calls[1]![0]).toEqual(fixture.client.commit.mock.calls[0]![0]);
    expect(fixture.client.commit.mock.calls[1]![1]).toEqual(renewed);
  });

  it.each(['missing', 'different'] as const)('locks when a changed session is %s', async (kind) => {
    const fixture = setup();
    fixture.current.mockResolvedValueOnce(session(fixture.cache.accountId))
      .mockResolvedValueOnce(kind === 'missing' ? null : session(randomUUID()));
    fixture.client.commit.mockRejectedValueOnce(new CloudRequestError(401, 'SESSION_CHANGED'));
    await fixture.cache.save(record(), null);
    await fixture.sync.synchronize();
    expect(fixture.states.at(-1)).toBe('auth-required');
    expect(await fixture.cache.pending()).toHaveLength(1);
  });

  it('does not retry indefinitely when the reported session has not changed', async () => {
    const fixture = setup();
    fixture.current.mockResolvedValue(session(fixture.cache.accountId));
    fixture.client.commit.mockRejectedValueOnce(new CloudRequestError(401, 'SESSION_CHANGED'));
    await fixture.cache.save(record(), null);
    await fixture.sync.synchronize();
    expect(fixture.states.at(-1)).toBe('error');
    expect(await fixture.cache.pending()).toHaveLength(1);
  });

  it('retains pending work when session revalidation is temporarily offline', async () => {
    const fixture = setup();
    fixture.current.mockResolvedValueOnce(session(fixture.cache.accountId)).mockRejectedValueOnce(new TypeError('offline'));
    fixture.client.commit.mockRejectedValueOnce(new CloudRequestError(401, 'SESSION_CHANGED'));
    await fixture.cache.save(record(), null);
    await fixture.sync.synchronize();
    expect(fixture.states.at(-1)).toBe('retrying');
    expect(await fixture.cache.pending()).toHaveLength(1);
  });

  it('uses the account-specific Web Lock as well as a recoverable lease', async () => {
    const request = jest.fn(async (_name, _options, callback) => callback(null));
    const fixture = setup(randomUUID(), undefined, { request });
    await fixture.cache.save(record(), null);
    await fixture.sync.synchronize();
    expect(request.mock.calls[0]![0]).toBe(`better-mindmap-sync:${fixture.cache.accountId}`);
    expect(request.mock.calls[0]![1]).toMatchObject({ ifAvailable: true, mode: 'exclusive' });
    expect(fixture.client.commit).not.toHaveBeenCalled();
    expect(fixture.states.at(-1)).toBe('pending');
  });

  it('stages and finalizes files before publishing, then skips finalized files on a lost commit response', async () => {
    const fixture = setup();
    const doc = createBoard('With bytes');
    const meta = { id: randomUUID(), name: 'file.bin', mime: 'application/octet-stream', size: 9 * 1024 * 1024 + 3 };
    doc.nodes['node'] = createNode({ id: 'node', attachments: [meta] });
    doc.children[ROOT_KEY] = ['node'];
    await fixture.cache.putAttachment(doc.id, meta, new Blob([new Uint8Array(meta.size).fill(37)]), { nodeId: 'node', attachments: [] });
    await fixture.cache.save({ ...record(doc.id), doc, name: doc.name }, null);
    const order: string[] = [];
    fixture.client.stage.mockImplementation(async () => { order.push('stage'); });
    fixture.client.upload.mockImplementation(async (_board, _node, _meta, _session, _signal, readPart, check) => {
      order.push('upload');
      await check();
      const part: Blob = await readPart(1024 * 1024 - 1, 8 * 1024 * 1024);
      expect(part.size).toBe(8 * 1024 * 1024);
      expect(new Uint8Array(await part.arrayBuffer()).every((byte) => byte === 37)).toBe(true);
    });
    fixture.client.commit.mockImplementationOnce(async () => { order.push('commit'); throw new TypeError('Lost response'); });
    await fixture.sync.synchronize();
    expect(order).toEqual(['stage', 'upload', 'commit']);
    expect(await fixture.cache.attachmentReady(doc.id, meta.id)).toBe(true);
    await fixture.sync.synchronize();
    expect(fixture.client.upload).toHaveBeenCalledTimes(1);
    expect(fixture.client.stage).toHaveBeenCalledTimes(1);
    expect(await fixture.cache.pending()).toEqual([]);
  });

  it('never commits a board if its attachment upload was interrupted', async () => {
    const fixture = setup();
    const doc = createBoard('Pending');
    const meta = { id: randomUUID(), name: 'file', mime: 'text/plain', size: 1 };
    doc.nodes['node'] = createNode({ id: 'node', attachments: [meta] });
    doc.children[ROOT_KEY] = ['node'];
    await fixture.cache.putAttachment(doc.id, meta, new Blob(['x']), { nodeId: 'node', attachments: [] });
    await fixture.cache.save({ ...record(doc.id), doc, name: doc.name }, null);
    fixture.client.upload.mockRejectedValueOnce(new TypeError('Disconnected'));
    await fixture.sync.synchronize();
    expect(fixture.client.commit).not.toHaveBeenCalled();
    expect(await fixture.cache.attachmentReady(doc.id, meta.id)).toBe(false);
    expect(await fixture.cache.pending()).toHaveLength(1);
    await fixture.sync.synchronize();
    expect(await fixture.cache.pending()).toEqual([]);
  });

  it.each([401, 403, 409, 410, 413, 422, 400])('preserves pending work and pauses on HTTP %s', async (status) => {
    const fixture = setup();
    await fixture.cache.save(record(), null);
    fixture.client.commit.mockRejectedValue(new CloudRequestError(status));
    await fixture.sync.synchronize();
    expect(await fixture.cache.pending()).toHaveLength(1);
    expect(fixture.states.at(-1)).toBe([401, 403].includes(status) ? 'auth-required'
      : [409, 410].includes(status) ? 'conflict' : [413, 422].includes(status) ? 'policy-error' : 'error');
  });

  it('lets a corrected local snapshot replace a definitively policy-rejected mutation, without changing uncertain retries', async () => {
    const fixture = setup();
    const board = record();
    await fixture.cache.save(board, null);
    fixture.client.commit.mockRejectedValueOnce(new CloudRequestError(422, 'ATTACHMENT_SIZE'));
    await fixture.sync.synchronize();
    expect((await fixture.cache.pending())[0]?.state).toBe('queued');
    await fixture.cache.save(record(board.id, 'Corrected local work'), 1);
    await fixture.sync.synchronize();
    expect(fixture.client.commit.mock.calls[1]![0].record?.name).toBe('Corrected local work');
    expect(fixture.client.commit.mock.calls[1]![0].mutationId).not.toBe(fixture.client.commit.mock.calls[0]![0].mutationId);
    expect(await fixture.cache.pending()).toEqual([]);
  });

  it('cancels a newly deleted unpublished board when its uncertain creation is definitively rejected', async () => {
    const fixture = setup();
    const board = record();
    const meta = { id: randomUUID(), name: 'file', mime: 'text/plain', size: 3 };
    await fixture.cache.putAttachment(board.id, meta, new Blob(['abc']), { nodeId: 'node', attachments: [] });
    await fixture.cache.save(board, null);
    fixture.client.commit.mockImplementationOnce(async () => {
      await fixture.cache.delete(board.id);
      throw new CloudRequestError(422, 'ATTACHMENT_SIZE');
    });
    await fixture.sync.synchronize();
    expect(await fixture.cache.pending()).toEqual([]);
    expect(await fixture.cache.listAttachmentIds(board.id)).toEqual([]);
    expect(await fixture.cache.load(board.id)).toBeNull();
    expect(fixture.states.at(-1)).toBe('pending');
    await fixture.sync.synchronize();
    expect(fixture.states.at(-1)).toBe('idle');
  });

  it('reports upload progress and lets a user cancellation supersede the frozen snapshot without losing later work', async () => {
    const fixture = setup();
    const board = record();
    const meta = { id: randomUUID(), name: 'big.bin', mime: 'application/octet-stream', size: 2 };
    const doc = createBoard('With file', board.id);
    doc.nodes['node'] = createNode({ id: 'node', attachments: [meta] });
    doc.children[ROOT_KEY] = ['node'];
    await fixture.cache.putAttachment(board.id, meta, new Blob(['ab']), { nodeId: 'node', attachments: [] });
    await fixture.cache.save({ ...board, doc, name: doc.name }, null);
    const entered = gate();
    fixture.client.upload.mockImplementationOnce(async (_b, _n, _m, _s, signal: AbortSignal, _read, _check, progress: (loaded: number) => void) => {
      progress(1);
      entered.release();
      await new Promise<never>((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
      });
    });
    const replay = fixture.sync.synchronize();
    await entered.promise;
    await fixture.cache.save({ ...board, name: 'Cancelled', doc: createBoard('Cancelled', board.id) }, 1);
    fixture.sync.cancelTransfer(meta.id);
    await replay;
    expect(fixture.transfer).toHaveBeenCalledWith({ attachmentId: meta.id, kind: 'upload', loaded: 1, total: 2 });
    expect(fixture.transfer).toHaveBeenLastCalledWith(expect.objectContaining({ attachmentId: meta.id, done: true }));
    expect(fixture.states.at(-1)).toBe('pending');
    await fixture.sync.synchronize();
    expect(fixture.client.commit.mock.calls.at(-1)![0].record?.name).toBe('Cancelled');
    expect(await fixture.cache.pending()).toEqual([]);
  });

  it('downloads a cloud-only file into the private cache with progress and marks it already on the server', async () => {
    const fixture = setup();
    const board = record();
    const meta = { id: randomUUID(), name: 'remote.txt', mime: 'text/plain', size: 2 };
    const doc = createBoard('Remote', board.id);
    doc.nodes['node'] = createNode({ id: 'node', attachments: [meta] });
    doc.children[ROOT_KEY] = ['node'];
    await fixture.cache.cacheRemote({ ...board, doc, name: doc.name }, '1');
    fixture.client.download.mockResolvedValueOnce(new ReadableStream<Uint8Array<ArrayBuffer>>({
      start(controller) { controller.enqueue(new TextEncoder().encode('ab')); controller.close(); },
    }));
    await fixture.sync.fetchAttachment(board.id, meta, 'node');
    expect(fixture.client.download.mock.calls[0]![0]).toBe(board.id);
    expect(await (await fixture.cache.getAttachment(board.id, meta.id))?.text()).toBe('ab');
    expect(await fixture.cache.pendingAttachmentIds(board.id)).toEqual([]);
    expect(fixture.transfer).toHaveBeenCalledWith({ attachmentId: meta.id, kind: 'download', loaded: 2, total: 2 });
    fixture.client.download.mockRejectedValueOnce(new CloudRequestError(404));
    const missing = { ...meta, id: randomUUID() };
    await expect(fixture.sync.fetchAttachment(board.id, missing, 'node')).rejects.toBeInstanceOf(CloudRequestError);
    expect(await fixture.cache.listAttachmentIds(board.id)).toEqual([meta.id]);
  });

  it('reports cloud acknowledgement of a specific local revision only after it is committed, never while offline or signed out', async () => {
    const fixture = setup();
    const board = record();
    await fixture.cache.save(board, null);
    expect(await fixture.sync.flushBoard(board.id, 1)).toBe('acknowledged');
    expect(fixture.client.commit).toHaveBeenCalledTimes(1);
    await fixture.cache.save({ ...board, name: 'Second', doc: createBoard('Second', board.id) }, 1);
    fixture.client.commit.mockRejectedValueOnce(new TypeError('offline'));
    expect(await fixture.sync.flushBoard(board.id, 2)).toBe('retrying');
    fixture.current.mockResolvedValueOnce(null);
    expect(await fixture.sync.flushBoard(board.id, 2)).toBe('auth-required');
    expect(await fixture.cache.pending()).toHaveLength(1);
    fixture.client.commit.mockResolvedValue('2');
    expect(await fixture.sync.flushBoard(board.id, 2)).toBe('acknowledged');
    expect(await fixture.cache.pending()).toEqual([]);
  });

  it('requires a matching live session before replay, never submitting A work with B credentials', async () => {
    const fixture = setup();
    await fixture.cache.save(record(), null);
    fixture.current.mockResolvedValueOnce(session(randomUUID()));
    await fixture.sync.synchronize();
    expect(fixture.client.commit).not.toHaveBeenCalled();
    expect((await fixture.cache.pending())[0]?.state).toBe('queued');
    expect(fixture.states.at(-1)).toBe('auth-required');
    await fixture.sync.synchronize();
    expect(await fixture.cache.pending()).toEqual([]);
  });

  it('does not acknowledge delayed responses after the workspace stops', async () => {
    const fixture = setup();
    await fixture.cache.save(record(), null);
    const entered = gate();
    const finish = gate();
    fixture.client.commit.mockImplementationOnce(async () => { entered.release(); await finish.promise; return '1'; });
    const replay = fixture.sync.synchronize();
    await entered.promise;
    const stopping = fixture.sync.stop();
    finish.release();
    await Promise.all([replay, stopping]);
    expect(await fixture.cache.pending()).toHaveLength(1);
  });

  it('cancels wholly unsent creations and replays remote rename, duplicate and delete in order', async () => {
    const fixture = setup();
    const cancelled = record();
    await fixture.cache.save(cancelled, null);
    await fixture.cache.delete(cancelled.id);
    const remote = record();
    await fixture.cache.cacheRemote(remote, '9');
    await fixture.cache.save({ ...remote, name: 'Renamed', doc: createBoard('Renamed', remote.id) }, 1);
    const copy = record(randomUUID(), 'Copy');
    await fixture.cache.save(copy, null);
    await fixture.cache.delete(remote.id);
    fixture.client.commit.mockResolvedValueOnce('10').mockResolvedValueOnce('1').mockResolvedValueOnce('11');
    await fixture.sync.synchronize();
    expect(fixture.client.commit.mock.calls.map(([op]) => [op.boardId, op.kind, op.expectedRevision])).toEqual([
      [remote.id, 'save', '9'], [copy.id, 'save', null], [remote.id, 'delete', '10'],
    ]);
    expect((await fixture.cache.list()).map((board) => board.id)).toEqual([copy.id]);
    expect(await fixture.cache.pending()).toEqual([]);
  });

  it('keeps bounded exponential retries despite new local writes, and reconnect requests immediate replay', async () => {
    const fixture = setup();
    await fixture.cache.save(record(), null);
    const scheduled = jest.spyOn(globalThis, 'setTimeout');
    fixture.client.commit.mockRejectedValue(new CloudRequestError(503));
    fixture.sync.start();
    await fixture.sync.synchronize();
    expect(scheduled.mock.calls.at(-1)?.[1]).toBeGreaterThanOrEqual(1000);
    expect(scheduled.mock.calls.at(-1)?.[1]).toBeLessThan(1250);
    await fixture.cache.save(record(), null);
    expect(scheduled.mock.calls.at(-1)?.[1]).toBeGreaterThanOrEqual(1000);
    await fixture.sync.synchronize();
    expect(scheduled.mock.calls.at(-1)?.[1]).toBeGreaterThanOrEqual(2000);
    fixture.events.dispatchEvent(new Event('online'));
    expect(scheduled.mock.calls.at(-1)?.[1]).toBe(0);
    scheduled.mockRestore();
  });

  it('retries when a newly coalesced save replaces the selected queued operation before it is claimed', async () => {
    const fixture = setup();
    const board = record();
    await fixture.cache.save(board, null);
    const begin = fixture.cache.beginMutation.bind(fixture.cache);
    jest.spyOn(fixture.cache, 'beginMutation').mockImplementationOnce(async (id) => {
      await fixture.cache.save(record(board.id, 'Latest coalesced work'), 1);
      return begin(id);
    });
    await fixture.sync.synchronize();
    expect(fixture.states.at(-1)).toBe('pending');
    expect(fixture.client.commit).not.toHaveBeenCalled();
    await fixture.sync.synchronize();
    expect(fixture.client.commit.mock.calls[0]![0].record?.name).toBe('Latest coalesced work');
    expect(await fixture.cache.pending()).toEqual([]);
  });

  it('refreshes clean remote boards and broadcasts revisions without overwriting pending local work', async () => {
    const fixture = setup();
    const remote = record();
    fixture.client.list.mockResolvedValue([{ id: remote.id, name: remote.name, revision: '2', updatedAt: 1, deletedAt: null }]);
    fixture.client.load.mockResolvedValue({ record: remote, revision: '2' });
    await fixture.sync.synchronize();
    expect((await fixture.cache.load(remote.id))?.serverRevision).toBe('2');
    expect(fixture.changed).toHaveBeenCalledWith({ id: remote.id, revision: 1, deleted: false });
    expect(fixture.client.commit).not.toHaveBeenCalled();
  });

  it('recovers a rejected content commit, then uploads the recovery copy and timestamp-resolved board', async () => {
    const fixture = setup();
    const base = record();
    await fixture.cache.cacheRemote(base, '1');
    const local = record(base.id, 'Device A');
    await fixture.cache.save(local, 1);
    fixture.client.commit.mockRejectedValueOnce(new CloudRequestError(409, 'REVISION_CONFLICT'))
      .mockResolvedValueOnce('1').mockResolvedValueOnce('3');
    fixture.client.load.mockResolvedValue({ record: record(base.id, 'Device B'), revision: '2' });
    await fixture.sync.synchronize();
    expect(fixture.recovered).toHaveBeenCalledWith({ name: 'Device A conflict copy', deletion: false });
    expect((await fixture.cache.load(base.id))?.name).toBe('Device B');
    expect(fixture.client.commit.mock.calls).toHaveLength(3);
    expect(fixture.client.commit.mock.calls[1]![0]).toMatchObject({ expectedRevision: null });
    expect(fixture.client.commit.mock.calls[1]![0].boardId).not.toBe(base.id);
    expect(fixture.client.commit.mock.calls[2]![0]).toMatchObject({ boardId: base.id, expectedRevision: '2' });
    expect(await fixture.cache.pending()).toEqual([]);
  });

  it('respects remote deletion rather than recreating the old ID', async () => {
    const fixture = setup();
    const base = record();
    await fixture.cache.cacheRemote(base, '1');
    await fixture.cache.save(record(base.id, 'Offline work'), 1);
    fixture.client.commit.mockRejectedValueOnce(new CloudRequestError(410, 'BOARD_DELETED')).mockResolvedValueOnce('1');
    fixture.client.list.mockResolvedValue([{ id: base.id, name: 'Deleted', revision: '2', updatedAt: 1, deletedAt: 1 }]);
    await fixture.sync.synchronize();
    expect(await fixture.cache.load(base.id)).toBeNull();
    expect((await fixture.cache.list())[0]?.name).toBe('Offline work conflict copy');
    expect(fixture.changed).toHaveBeenCalledWith(expect.objectContaining({ id: base.id, deleted: true }));
    expect(await fixture.cache.pending()).toEqual([]);
  });

  it('preserves the original queue if a missing remote board has no authoritative tombstone', async () => {
    const fixture = setup();
    const base = record();
    await fixture.cache.cacheRemote(base, '1');
    await fixture.cache.save(record(base.id, 'Offline work'), 1);
    fixture.client.commit.mockRejectedValue(new CloudRequestError(404, 'NOT_FOUND'));
    await fixture.sync.synchronize();
    expect(fixture.states.at(-1)).toBe('error');
    expect(await fixture.cache.pending()).toHaveLength(1);
    expect((await fixture.cache.load(base.id))?.name).toBe('Offline work');
  });

  it('retains a recoverable copy when server policy rejects its files after a role change', async () => {
    const fixture = setup();
    const base = record();
    await fixture.cache.cacheRemote(base, '1');
    await fixture.cache.save(record(base.id, 'Local work'), 1);
    fixture.client.commit.mockRejectedValueOnce(new CloudRequestError(409, 'REVISION_CONFLICT'))
      .mockRejectedValueOnce(new CloudRequestError(422, 'ATTACHMENT_SIZE'));
    fixture.client.load.mockResolvedValue({ record: record(base.id, 'Remote work'), revision: '2' });
    await fixture.sync.synchronize();
    expect(fixture.states.at(-1)).toBe('policy-error');
    expect((await fixture.cache.list()).map((board) => board.name).sort()).toEqual(['Local work conflict copy', 'Remote work']);
    expect(await fixture.cache.pending()).toHaveLength(2);
  });

  it('does not label malformed acknowledgements successful', async () => {
    const fixture = setup();
    await fixture.cache.save(record(), null);
    fixture.client.commit.mockRejectedValue(new CloudProtocolError('Invalid acknowledgement'));
    await fixture.sync.synchronize();
    expect(fixture.states.at(-1)).toBe('error');
    expect(await fixture.cache.pending()).toHaveLength(1);
  });
});
