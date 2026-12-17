/**
 * @jest-environment node
 */
import 'fake-indexeddb/auto';
import { randomUUID } from 'node:crypto';
import { WorkspaceFolderStore } from './workspace-folders';

describe('workspace-scoped folder storage', () => {
  const stores: WorkspaceFolderStore[] = [];
  const store = (accountId = randomUUID()) => {
    const folders = new WorkspaceFolderStore(accountId === 'guest' ? { kind: 'guest' } : { kind: 'account', accountId });
    stores.push(folders);
    return folders;
  };

  afterEach(async () => {
    await Promise.all(stores.splice(0).map((folders) => folders.close()));
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.deleteDatabase('better-mindmap-workspace-guest');
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
    });
  });

  it('persists nested folders and board placement across reload without changing existing root placement', async () => {
    const guest = store('guest');
    const philips = await guest.create('Philips');
    const projects = await guest.create('Projects', philips.id);
    await guest.placeBoard('appendix-board', projects.id);
    expect(await guest.boardFolder('legacy-board')).toBeNull();
    await guest.close();

    const reopened = store('guest');
    expect(await reopened.list()).toEqual([philips, projects]);
    expect(await reopened.boardFolder('appendix-board')).toBe(projects.id);
  });

  it('isolates guest and account hierarchies and rejects moves that create cycles', async () => {
    const guest = store('guest');
    const accountId = randomUUID();
    const account = store(accountId);
    const root = await guest.create('Root');
    const child = await guest.create('Child', root.id);

    await expect(guest.move(root.id, child.id)).rejects.toMatchObject({ reason: 'cycle' });
    const folders = await guest.list();
    expect(folders.find((folder) => folder.id === root.id)?.parentId).toBeNull();
    expect(folders.find((folder) => folder.id === child.id)?.parentId).toBe(root.id);
    expect(await account.list()).toEqual([]);
  });

  it('rejects unknown parent folders and placements', async () => {
    const guest = store('guest');
    await expect(guest.create('Orphan', randomUUID())).rejects.toMatchObject({ reason: 'missing' });
    await expect(guest.placeBoard('board', randomUUID())).rejects.toMatchObject({ reason: 'missing' });
    expect(await guest.list()).toEqual([]);
  });

  it('rejects malformed account identities before selecting a workspace database', () => {
    expect(() => new WorkspaceFolderStore({ kind: 'account', accountId: 'other-account' }))
      .toThrow(expect.objectContaining({ reason: 'invalid' }));
  });

  it('keeps stable create identity and acknowledges without overwriting newer local edits', async () => {
    const accountId = randomUUID();
    const account = store(accountId);
    const created = await account.create('Original');
    const queuedCreate = (await account.pending())[0];
    expect(queuedCreate).toMatchObject({ kind: 'create', folderId: created.id, state: 'queued', expectedRevision: null });

    const sending = await account.begin(queuedCreate.id);
    expect(await account.begin(queuedCreate.id)).toEqual(sending);
    await account.rename(created.id, 'Renamed while syncing');
    await account.acknowledge(sending.id, '1');

    expect((await account.list())[0]).toMatchObject({ id: created.id, name: 'Renamed while syncing', serverRevision: '1' });
    const queuedUpdate = (await account.pending())[0];
    expect(queuedUpdate).toMatchObject({ kind: 'update', name: 'Renamed while syncing', state: 'queued' });
    expect(await account.begin(queuedUpdate.id)).toMatchObject({ expectedRevision: '1', state: 'sending' });
  });

  it('rebases a conflicted folder update without replacing the local intent', async () => {
    const account = store(randomUUID());
    const folder = await account.create('Projects');
    const create = (await account.pending())[0]!;
    await account.begin(create.id);
    await account.acknowledge(create.id, '1');
    await account.rename(folder.id, 'Local name');
    const update = (await account.pending())[0]!;
    await account.begin(update.id);

    expect(await account.rebaseConflict(update.id, [{
      ...folder, name: 'Remote name', serverRevision: '2',
    }], [])).toBe(true);
    const rebased = (await account.pending())[0]!;
    expect(rebased).toMatchObject({ kind: 'update', name: 'Local name', state: 'queued' });
    expect(rebased.mutationId).not.toBe(update.mutationId);
    expect(await account.begin(rebased.id)).toMatchObject({ expectedRevision: '2', name: 'Local name' });
  });

  it('queues board placements with a fresh server revision after each acknowledgement', async () => {
    const account = store(randomUUID());
    const folder = await account.create('Projects');
    await account.placeBoard('board', folder.id);
    const [create, firstPlacement] = await account.pending();

    await account.begin(create.id);
    await account.acknowledge(create.id, '1');
    expect(await account.begin(firstPlacement.id)).toMatchObject({ kind: 'place', expectedRevision: '0' });
    await account.acknowledge(firstPlacement.id, '1');

    await account.placeBoard('board', null);
    expect(await account.begin((await account.pending())[0].id)).toMatchObject({
      kind: 'place', destinationFolderId: null, expectedRevision: '1',
    });
  });

  it('rebases a conflicted board placement only when its destination still exists', async () => {
    const account = store(randomUUID());
    const folder = await account.create('Projects');
    const create = (await account.pending())[0]!;
    await account.begin(create.id);
    await account.acknowledge(create.id, '1');
    await account.placeBoard('board', folder.id);
    const placement = (await account.pending())[0]!;
    await account.begin(placement.id);

    expect(await account.rebaseConflict(placement.id, [folder], [{
      boardId: 'board', folderId: null, serverRevision: '2',
    }])).toBe(true);
    expect(await account.begin(placement.id)).toMatchObject({
      kind: 'place', destinationFolderId: folder.id, expectedRevision: '2',
    });
    await account.requeue(placement.id);
    await account.begin(placement.id);
    expect(await account.rebaseConflict(placement.id, [], [])).toBe(false);
    expect((await account.pending())[0]).toMatchObject({ kind: 'place', state: 'sending' });
  });

  it('hydrates remote folders and placements without replacing pending local changes', async () => {
    const account = store(randomUUID());
    const local = await account.create('Local');
    const remote = { id: randomUUID(), name: 'Remote', parentId: null, updatedAt: Date.now(), serverRevision: '4' };
    await account.cacheRemote([remote], [{ boardId: 'remote-board', folderId: remote.id, serverRevision: '3' }]);
    expect(await account.list()).toEqual([local, remote]);
    expect(await account.boardFolder('remote-board')).toBe(remote.id);

    const guest = store('guest');
    await guest.cacheRemote([remote], []);
    expect(await guest.list()).toEqual([remote]);
  });

  it('deletes guest folder trees locally and account folder trees only after durable acknowledgement', async () => {
    const guest = store('guest');
    const guestRoot = await guest.create('Root');
    const guestChild = await guest.create('Child', guestRoot.id);
    await guest.placeBoard('guest-board', guestChild.id);
    await guest.delete(guestRoot.id);
    expect(await guest.list()).toEqual([]);
    expect(await guest.placements()).toEqual([]);

    const accountId = randomUUID();
    const account = store(accountId);
    const root = await account.create('Root');
    const rootCreate = (await account.pending())[0]!;
    await account.begin(rootCreate.id);
    await account.acknowledge(rootCreate.id, '1');
    const child = await account.create('Child', root.id);
    const childCreate = (await account.pending())[0]!;
    await account.begin(childCreate.id);
    await account.acknowledge(childCreate.id, '1');
    await account.placeBoard('account-board', child.id);
    const placement = (await account.pending())[0]!;
    await account.begin(placement.id);
    await account.acknowledge(placement.id, '1');

    await account.delete(root.id);
    const deletion = (await account.pending())[0]!;
    expect(deletion).toMatchObject({ kind: 'delete', folderId: root.id, state: 'queued' });
    expect((await account.list()).map((folder) => folder.id)).toEqual([child.id, root.id]);
    await account.close();

    const reopened = store(accountId);
    const recovered = (await reopened.pending())[0]!;
    expect(recovered.mutationId).toBe(deletion.mutationId);
    expect(await reopened.begin(recovered.id)).toMatchObject({ expectedRevision: '1', state: 'sending' });
    await reopened.acknowledge(recovered.id, '2');
    expect(await reopened.list()).toEqual([]);
    expect(await reopened.placements()).toEqual([]);
  });
});
