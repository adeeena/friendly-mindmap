import { DBSchema, IDBPDatabase, IDBPTransaction, openDB } from 'idb';
import { WorkspaceIdentity } from './board-repository';

export interface WorkspaceFolder {
  id: string;
  name: string;
  parentId: string | null;
  updatedAt: number;
  serverRevision: string | null;
}

interface BoardPlacement {
  boardId: string;
  folderId: string | null;
  serverRevision: string;
}

export interface FolderMutation {
  id: number;
  mutationId: string;
  state: 'queued' | 'sending';
  kind: 'create' | 'update' | 'place' | 'delete';
  folderId?: string;
  name?: string;
  parentId?: string | null;
  boardId?: string;
  destinationFolderId?: string | null;
  expectedRevision?: string | null;
}

interface WorkspaceDb extends DBSchema {
  folders: { key: string; value: WorkspaceFolder };
  placements: { key: string; value: BoardPlacement };
  outbox: { key: number; value: FolderMutation };
  meta: { key: string; value: unknown };
}

export class WorkspaceFolderError extends Error {
  constructor(readonly reason: 'invalid' | 'missing' | 'cycle') {
    super(`Workspace folder operation rejected: ${reason}`);
  }
}

function validName(name: string): string {
  const value = name.trim();
  if (!value || value.length > 200) throw new WorkspaceFolderError('invalid');
  return value;
}

function validId(id: string): void {
  if (!id || id.length > 200 || id.trim() !== id) throw new WorkspaceFolderError('invalid');
}

function nextOutboxId(value: unknown): number {
  if (value !== undefined && (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0)) {
    throw new Error('Invalid folder outbox sequence');
  }
  const next = (typeof value === 'number' ? value : 0) + 1;
  if (!Number.isSafeInteger(next)) throw new Error('Folder outbox sequence capacity exceeded');
  return next;
}

export class WorkspaceFolderStore {
  private dbPromise: Promise<IDBPDatabase<WorkspaceDb>> | undefined;
  private readonly pendingListeners = new Set<() => void>();
  private readonly changeListeners = new Set<() => void>();

  constructor(readonly workspace: WorkspaceIdentity) {
    if (workspace.kind === 'account' && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(workspace.accountId)) {
      throw new WorkspaceFolderError('invalid');
    }
  }

  private db(): Promise<IDBPDatabase<WorkspaceDb>> {
    this.dbPromise ??= openDB<WorkspaceDb>(this.databaseName(), 2, {
      upgrade(db, oldVersion) {
        if (oldVersion < 1) {
          db.createObjectStore('folders', { keyPath: 'id' });
          db.createObjectStore('placements', { keyPath: 'boardId' });
        }
        if (oldVersion < 2) {
          db.createObjectStore('outbox', { keyPath: 'id' });
          db.createObjectStore('meta');
        }
      },
    });
    return this.dbPromise;
  }

  private databaseName(): string {
    return this.workspace.kind === 'guest'
      ? 'better-mindmap-workspace-guest'
      : `better-mindmap-workspace-account-${this.workspace.accountId.toLowerCase()}`;
  }

  async close(): Promise<void> {
    (await this.dbPromise)?.close();
    this.dbPromise = undefined;
  }

  onPendingChange(listener: () => void): () => void {
    this.pendingListeners.add(listener);
    return () => this.pendingListeners.delete(listener);
  }

  onChange(listener: () => void): () => void {
    this.changeListeners.add(listener);
    return () => this.changeListeners.delete(listener);
  }

  private changed(): void {
    for (const listener of this.pendingListeners) listener();
  }

  private notifyChange(): void {
    for (const listener of this.changeListeners) listener();
  }

  static async discard(workspace: WorkspaceIdentity): Promise<void> {
    if (workspace.kind === 'account' &&
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(workspace.accountId)) {
      throw new WorkspaceFolderError('invalid');
    }
    const name = workspace.kind === 'guest'
      ? 'better-mindmap-workspace-guest'
      : `better-mindmap-workspace-account-${workspace.accountId.toLowerCase()}`;
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.deleteDatabase(name);
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error ?? new Error('Workspace folders could not be deleted'));
      request.onblocked = () => reject(new Error('Workspace folders are still open in another tab'));
    });
  }

  async list(): Promise<WorkspaceFolder[]> {
    return (await (await this.db()).getAll('folders'))
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) || a.id.localeCompare(b.id, 'en'));
  }

  private async enqueue(
    tx: IDBPTransaction<WorkspaceDb, ('folders' | 'placements' | 'outbox' | 'meta')[], 'readwrite'>,
    operation: Omit<FolderMutation, 'id' | 'mutationId' | 'state'>,
  ): Promise<void> {
    const meta = tx.objectStore('meta');
    const id = nextOutboxId(await meta.get('outboxSequence'));
    await tx.objectStore('outbox').add({ ...operation, id, mutationId: crypto.randomUUID(), state: 'queued' });
    await meta.put(id, 'outboxSequence');
  }

  async create(name: string, parentId: string | null = null): Promise<WorkspaceFolder> {
    const folder: WorkspaceFolder = { id: crypto.randomUUID(), name: validName(name), parentId, updatedAt: Date.now(), serverRevision: null };
    const db = await this.db();
    const tx = db.transaction(['folders', 'outbox', 'meta'], 'readwrite');
    if (parentId !== null && !await tx.objectStore('folders').get(parentId)) {
      tx.abort();
      await tx.done.catch(() => undefined);
      throw new WorkspaceFolderError('missing');
    }
    await tx.objectStore('folders').add(folder);
    if (this.workspace.kind === 'account') {
      await this.enqueue(tx, { kind: 'create', folderId: folder.id, name: folder.name, parentId: folder.parentId, expectedRevision: null });
    }
    await tx.done;
    if (this.workspace.kind === 'account') this.changed();
    this.notifyChange();
    return folder;
  }

  async rename(id: string, name: string): Promise<WorkspaceFolder> {
    validId(id);
    const db = await this.db();
    const tx = db.transaction(['folders', 'outbox', 'meta'], 'readwrite');
    const folder = await tx.objectStore('folders').get(id);
    if (!folder) {
      tx.abort();
      await tx.done.catch(() => undefined);
      throw new WorkspaceFolderError('missing');
    }
    const updated = { ...folder, name: validName(name), updatedAt: Date.now() };
    await tx.objectStore('folders').put(updated);
    if (this.workspace.kind === 'account') {
      await this.enqueue(tx, { kind: 'update', folderId: id, name: updated.name, parentId: updated.parentId });
    }
    await tx.done;
    if (this.workspace.kind === 'account') this.changed();
    this.notifyChange();
    return updated;
  }

  async move(id: string, parentId: string | null): Promise<WorkspaceFolder> {
    validId(id);
    if (parentId !== null) validId(parentId);
    const db = await this.db();
    const tx = db.transaction(['folders', 'outbox', 'meta'], 'readwrite');
    const [folder, folders] = await Promise.all([tx.objectStore('folders').get(id), tx.objectStore('folders').getAll()]);
    if (!folder || (parentId !== null && !folders.some((entry) => entry.id === parentId))) {
      tx.abort();
      await tx.done.catch(() => undefined);
      throw new WorkspaceFolderError('missing');
    }
    const byId = new Map(folders.map((entry) => [entry.id, entry]));
    let ancestor = parentId;
    const seen = new Set<string>();
    while (ancestor !== null) {
      if (ancestor === id || seen.has(ancestor)) {
        tx.abort();
        await tx.done.catch(() => undefined);
        throw new WorkspaceFolderError('cycle');
      }
      seen.add(ancestor);
      ancestor = byId.get(ancestor)?.parentId ?? null;
    }
    if (folder.parentId === parentId) {
      await tx.done;
      return folder;
    }
    const updated = { ...folder, parentId, updatedAt: Date.now() };
    await tx.objectStore('folders').put(updated);
    if (this.workspace.kind === 'account') {
      await this.enqueue(tx, { kind: 'update', folderId: id, name: updated.name, parentId });
    }
    await tx.done;
    if (this.workspace.kind === 'account') this.changed();
    this.notifyChange();
    return updated;
  }

  async delete(id: string): Promise<void> {
    validId(id);
    const db = await this.db();
    const tx = db.transaction(['folders', 'placements', 'outbox', 'meta'], 'readwrite');
    const folders = await tx.objectStore('folders').getAll();
    if (!folders.some((folder) => folder.id === id)) {
      tx.abort();
      await tx.done.catch(() => undefined);
      throw new WorkspaceFolderError('missing');
    }
    const subtree = new Set([id]);
    let changed = true;
    while (changed) {
      changed = false;
      for (const folder of folders) {
        if (folder.parentId !== null && subtree.has(folder.parentId) && !subtree.has(folder.id)) {
          subtree.add(folder.id);
          changed = true;
        }
      }
    }
    if (this.workspace.kind === 'account') {
      await this.enqueue(tx, { kind: 'delete', folderId: id });
    } else {
      for (const folderId of subtree) await tx.objectStore('folders').delete(folderId);
      for (const placement of await tx.objectStore('placements').getAll()) {
        if (placement.folderId !== null && subtree.has(placement.folderId)) {
          await tx.objectStore('placements').delete(placement.boardId);
        }
      }
    }
    await tx.done;
    if (this.workspace.kind === 'account') this.changed();
    this.notifyChange();
  }

  async placeBoard(boardId: string, folderId: string | null): Promise<void> {
    validId(boardId);
    const db = await this.db();
    const tx = db.transaction(['folders', 'placements', 'outbox', 'meta'], 'readwrite');
    if (folderId !== null && !await tx.objectStore('folders').get(folderId)) {
      tx.abort();
      await tx.done.catch(() => undefined);
      throw new WorkspaceFolderError('missing');
    }
    const placement = await tx.objectStore('placements').get(boardId);
    await tx.objectStore('placements').put({ boardId, folderId, serverRevision: placement?.serverRevision ?? '0' });
    if (this.workspace.kind === 'account') {
      await this.enqueue(tx, { kind: 'place', boardId, destinationFolderId: folderId });
    }
    await tx.done;
    if (this.workspace.kind === 'account') this.changed();
    this.notifyChange();
  }

  async boardFolder(boardId: string): Promise<string | null> {
    validId(boardId);
    return (await (await this.db()).get('placements', boardId))?.folderId ?? null;
  }

  async placements(): Promise<BoardPlacement[]> {
    return (await (await this.db()).getAll('placements')).sort((a, b) => a.boardId.localeCompare(b.boardId, 'en'));
  }

  async pending(): Promise<FolderMutation[]> {
    return (await (await this.db()).getAll('outbox')).sort((a, b) => a.id - b.id);
  }

  async begin(id: number): Promise<FolderMutation> {
    const db = await this.db();
    const tx = db.transaction(['folders', 'placements', 'outbox'], 'readwrite');
    const outbox = tx.objectStore('outbox');
    const operation = await outbox.get(id);
    if (!operation) {
      tx.abort();
      await tx.done.catch(() => undefined);
      throw new WorkspaceFolderError('missing');
    }
    if (operation.state === 'sending' && operation.expectedRevision !== undefined) {
      await tx.done;
      return operation;
    }
    let expectedRevision = operation.expectedRevision;
    if (operation.kind === 'update' || operation.kind === 'delete') {
      const folder = operation.folderId ? await tx.objectStore('folders').get(operation.folderId) : undefined;
      if (!folder) {
        tx.abort();
        await tx.done.catch(() => undefined);
        throw new WorkspaceFolderError('missing');
      }
      expectedRevision = folder.serverRevision;
      if (expectedRevision === null) {
        tx.abort();
        await tx.done.catch(() => undefined);
        throw new PendingFolderCreateError();
      }
    } else if (operation.kind === 'place') {
      const placement = operation.boardId ? await tx.objectStore('placements').get(operation.boardId) : undefined;
      expectedRevision = placement?.serverRevision ?? '0';
    }
    const sending = { ...operation, expectedRevision, state: 'sending' as const };
    await outbox.put(sending);
    await tx.done;
    return sending;
  }

  async acknowledge(id: number, revision: string): Promise<void> {
    if (!/^[0-9]+$/.test(revision)) throw new Error('Invalid folder revision');
    const db = await this.db();
    const tx = db.transaction(['folders', 'placements', 'outbox'], 'readwrite');
    const operation = await tx.objectStore('outbox').get(id);
    if (!operation) {
      tx.abort();
      await tx.done.catch(() => undefined);
      throw new WorkspaceFolderError('missing');
    }
    if (operation.kind === 'place' && operation.boardId) {
      const placement = await tx.objectStore('placements').get(operation.boardId);
      if (placement) await tx.objectStore('placements').put({ ...placement, serverRevision: revision });
    } else if (operation.kind === 'delete' && operation.folderId) {
      const folders = await tx.objectStore('folders').getAll();
      const subtree = new Set([operation.folderId]);
      let changed = true;
      while (changed) {
        changed = false;
        for (const folder of folders) {
          if (folder.parentId !== null && subtree.has(folder.parentId) && !subtree.has(folder.id)) {
            subtree.add(folder.id);
            changed = true;
          }
        }
      }
      for (const folderId of subtree) await tx.objectStore('folders').delete(folderId);
      for (const placement of await tx.objectStore('placements').getAll()) {
        if (placement.folderId !== null && subtree.has(placement.folderId)) {
          await tx.objectStore('placements').delete(placement.boardId);
        }
      }
    } else if (operation.folderId) {
      const folder = await tx.objectStore('folders').get(operation.folderId);
      if (folder) await tx.objectStore('folders').put({ ...folder, serverRevision: revision });
    }
    await tx.objectStore('outbox').delete(id);
    await tx.done;
    this.notifyChange();
  }

  async requeue(id: number): Promise<void> {
    const db = await this.db();
    const tx = db.transaction('outbox', 'readwrite');
    const operation = await tx.store.get(id);
    if (operation) await tx.store.put({ ...operation, state: 'queued' });
    await tx.done;
    this.changed();
    this.notifyChange();
  }

  async rebaseConflict(
    id: number,
    folders: readonly WorkspaceFolder[],
    placements: readonly { boardId: string; folderId: string | null; serverRevision: string }[],
  ): Promise<boolean> {
    const db = await this.db();
    const tx = db.transaction(['folders', 'placements', 'outbox'], 'readwrite');
    const outbox = tx.objectStore('outbox');
    const operation = await outbox.get(id);
    if (!operation || operation.state !== 'sending') {
      await tx.done;
      return false;
    }

    let remoteRevision: string | undefined;
    if (operation.kind === 'update' || operation.kind === 'delete') {
      const remote = folders.find((folder) => folder.id === operation.folderId);
      const local = operation.folderId ? await tx.objectStore('folders').get(operation.folderId) : undefined;
      if (remote && local) {
        remoteRevision = remote.serverRevision ?? undefined;
        await tx.objectStore('folders').put({ ...local, serverRevision: remote.serverRevision });
      }
    } else if (operation.kind === 'place') {
      const remote = placements.find((placement) => placement.boardId === operation.boardId);
      const destinationExists = operation.destinationFolderId === null ||
        folders.some((folder) => folder.id === operation.destinationFolderId);
      const local = operation.boardId ? await tx.objectStore('placements').get(operation.boardId) : undefined;
      if (remote && destinationExists && local) {
        remoteRevision = remote.serverRevision;
        await tx.objectStore('placements').put({ ...local, serverRevision: remote.serverRevision });
      }
    }

    if (!remoteRevision) {
      await tx.done;
      return false;
    }
    const { expectedRevision: _expectedRevision, ...queued } = operation;
    await outbox.put({ ...queued, mutationId: crypto.randomUUID(), state: 'queued' });
    await tx.done;
    this.changed();
    this.notifyChange();
    return true;
  }

  async cancelBlockedDelete(id: number): Promise<boolean> {
    const db = await this.db();
    const tx = db.transaction('outbox', 'readwrite');
    const outbox = tx.objectStore('outbox');
    const operation = await outbox.get(id);
    if (!operation || operation.kind !== 'delete' || operation.state !== 'sending') {
      await tx.done;
      return false;
    }
    await outbox.delete(id);
    await tx.done;
    this.changed();
    this.notifyChange();
    return true;
  }

  async cacheRemote(
    folders: readonly WorkspaceFolder[],
    placements: readonly { boardId: string; folderId: string | null; serverRevision: string }[],
  ): Promise<void> {
    const db = await this.db();
    const tx = db.transaction(['folders', 'placements', 'outbox'], 'readwrite');
    const [pending, currentFolders, currentPlacements] = await Promise.all([
      tx.objectStore('outbox').getAll(), tx.objectStore('folders').getAll(), tx.objectStore('placements').getAll(),
    ]);
    const pendingFolders = new Set(pending.flatMap((operation) => operation.folderId ? [operation.folderId] : []));
    const pendingBoards = new Set(pending.flatMap((operation) => operation.boardId ? [operation.boardId] : []));
    const localFolders = new Map(currentFolders.map((folder) => [folder.id, folder]));
    const localPlacements = new Map(currentPlacements.map((placement) => [placement.boardId, placement]));
    if (!pending.length) {
      await tx.objectStore('folders').clear();
      await tx.objectStore('placements').clear();
    }
    for (const folder of folders) {
      if (pendingFolders.has(folder.id) && localFolders.has(folder.id)) continue;
      await tx.objectStore('folders').put(folder);
    }
    for (const placement of placements) {
      if (pendingBoards.has(placement.boardId) && localPlacements.has(placement.boardId)) continue;
      await tx.objectStore('placements').put(placement);
    }
    await tx.done;
    this.notifyChange();
  }
}

export class PendingFolderCreateError extends Error {
  constructor() { super('The folder create must synchronize before its edits.'); }
}
