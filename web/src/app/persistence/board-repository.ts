import { InjectionToken } from '@angular/core';
import { AttachmentMeta, BoardSummary, SCHEMA_VERSION } from '../core/model';
import { AttachmentRole, attachmentPolicyViolation } from '../../../../shared/attachment-policy';
import { NewerSchemaError } from './migrations';

export type WorkspaceIdentity = { kind: 'guest' } | { kind: 'account'; accountId: string };

export interface BoardSaveResult {
  revision: number;
  localDurability: 'persistent' | 'memory';
  cloud: { status: 'not-applicable' | 'pending' } | { status: 'acknowledged'; revision: string };
}

export interface BoardBatchWrite {
  record: Omit<BoardRecord, 'revision'>;
  expectedRevision: number | null;
}

export interface BoardAttachmentCopy {
  sourceBoardId: string;
  sourceId: string;
  boardId: string;
  meta: AttachmentMeta;
  context: AttachmentWriteContext;
}

export interface AttachmentWriteContext {
  nodeId: string;
  attachments: readonly AttachmentMeta[];
}

export class AttachmentPolicyError extends Error {
  constructor(readonly violation: 'size' | 'count' | 'metadata') {
    super(`Attachment rejected: ${violation}`);
  }
}

export function assertAttachmentWrite(
  role: AttachmentRole, meta: AttachmentMeta, blob: Pick<Blob, 'size'>, context: AttachmentWriteContext,
): void {
  if (!context.nodeId || !Number.isSafeInteger(meta.size) || meta.size < 0 || blob.size !== meta.size) {
    throw new AttachmentPolicyError('metadata');
  }
  const violation = attachmentPolicyViolation(role, [...context.attachments.filter((a) => a.id !== meta.id).map((a) => a.size), blob.size]);
  if (violation) throw new AttachmentPolicyError(violation);
}

/** Raw persisted record; validated and migrated by the caller. */
export interface BoardRecord {
  id: string;
  name: string;
  schemaVersion: number;
  revision: number;
  updatedAt: number;
  doc: unknown;
  camera: unknown;
}

export function boardSummary(board: BoardRecord): BoardSummary {
  const doc = board.doc;
  const time = board.schemaVersion >= 3 && board.schemaVersion <= SCHEMA_VERSION && doc &&
    typeof doc === 'object' && 'contentEditedAt' in doc
    ? doc.contentEditedAt : undefined;
  return {
    id: board.id, name: board.name, updatedAt: board.updatedAt,
    ...(typeof time === 'number' && Number.isSafeInteger(time) && time >= 0 && time <= 8_640_000_000_000_000
      ? { contentEditedAt: time } : {}),
  };
}

export function schemaWriteError(record: Pick<BoardRecord, 'schemaVersion'>, current?: Pick<BoardRecord, 'schemaVersion'>): NewerSchemaError | null {
  if (record.schemaVersion > SCHEMA_VERSION) return new NewerSchemaError(record.schemaVersion);
  if (current && current.schemaVersion > SCHEMA_VERSION) return new NewerSchemaError(current.schemaVersion);
  if (current && current.schemaVersion > record.schemaVersion) return new NewerSchemaError(current.schemaVersion, record.schemaVersion);
  return null;
}

export class RevisionConflictError extends Error {
  constructor(readonly storedRevision: number) {
    super(`Board was changed elsewhere (revision ${storedRevision})`);
  }
}

/**
 * Storage contract shared by guest storage and account-scoped offline caches.
 */
export interface BoardRepository {
  readonly localDurability: BoardSaveResult['localDurability'];
  readonly workspace: WorkspaceIdentity;
  readonly attachmentRole: AttachmentRole;
  list(): Promise<BoardSummary[]>;
  load(id: string): Promise<BoardRecord | null>;
  /** Local durability and cloud acknowledgement are independent. */
  save(record: Omit<BoardRecord, 'revision'>, expectedRevision: number | null): Promise<BoardSaveResult>;
  /** Saves all board changes and their copied files as one local transaction. */
  saveBatch(writes: readonly BoardBatchWrite[], copies: readonly BoardAttachmentCopy[]): Promise<BoardSaveResult[]>;
  delete(id: string): Promise<void>;
  putAttachment(boardId: string, meta: AttachmentMeta, blob: Blob, context: AttachmentWriteContext): Promise<void>;
  copyAttachment?(
    sourceBoardId: string, sourceId: string, boardId: string, meta: AttachmentMeta, context: AttachmentWriteContext,
  ): Promise<void>;
  getAttachment(boardId: string, attachmentId: string): Promise<Blob | null>;
  deleteAttachment(boardId: string, attachmentId: string): Promise<void>;
  listAttachmentIds(boardId: string): Promise<string[]>;
  /** Optional account-cache cleanup that also respects queued snapshots. */
  collectUnreferencedAttachments?(boardId: string): Promise<void>;
  getMeta<T>(key: string): Promise<T | undefined>;
  setMeta(key: string, value: unknown): Promise<void>;
}

export const BOARD_REPOSITORY = new InjectionToken<BoardRepository>('BOARD_REPOSITORY');

export class MemoryBoardRepository implements BoardRepository {
  readonly localDurability: BoardSaveResult['localDurability'] = 'memory';
  readonly workspace: WorkspaceIdentity = { kind: 'guest' };
  readonly attachmentRole: AttachmentRole = 'guest';
  private boards = new Map<string, BoardRecord>();
  private attachments = new Map<string, Blob>();
  private meta = new Map<string, unknown>();

  async list(): Promise<BoardSummary[]> {
    return [...this.boards.values()]
      .map(boardSummary)
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }

  async load(id: string): Promise<BoardRecord | null> {
    const b = this.boards.get(id);
    return b ? JSON.parse(JSON.stringify(b)) : null;
  }

  async save(record: Omit<BoardRecord, 'revision'>, expectedRevision: number | null): Promise<BoardSaveResult> {
    const current = this.boards.get(record.id);
    const schemaError = schemaWriteError(record, current);
    if (schemaError) throw schemaError;
    if (current ? expectedRevision !== current.revision : expectedRevision !== null) {
      throw new RevisionConflictError(current?.revision ?? 0);
    }
    const revision = (current?.revision ?? 0) + 1;
    this.boards.set(record.id, JSON.parse(JSON.stringify({ ...record, revision })));
    return { revision, localDurability: 'memory', cloud: { status: 'not-applicable' } };
  }

  async saveBatch(
    writes: readonly BoardBatchWrite[],
    copies: readonly BoardAttachmentCopy[],
  ): Promise<BoardSaveResult[]> {
    const ids = new Set<string>();
    const prepared = writes.map(({ record, expectedRevision }) => {
      if (ids.has(record.id)) throw new Error('A board may only be saved once in a batch');
      ids.add(record.id);
      const current = this.boards.get(record.id);
      const schemaError = schemaWriteError(record, current);
      if (schemaError) throw schemaError;
      if (current ? expectedRevision !== current.revision : expectedRevision !== null) {
        throw new RevisionConflictError(current?.revision ?? 0);
      }
      const revision = (current?.revision ?? 0) + 1;
      if (!Number.isSafeInteger(revision)) throw new Error('Local revision capacity exceeded');
      return { record, revision };
    });
    const attachments: { key: string; blob: Blob }[] = [];
    for (const copy of copies) {
      const source = this.attachments.get(`${copy.sourceBoardId}/${copy.sourceId}`);
      if (!source) throw new Error('An attachment is unavailable; the transfer was not saved');
      assertAttachmentWrite(this.attachmentRole, copy.meta, source, copy.context);
      attachments.push({ key: `${copy.boardId}/${copy.meta.id}`, blob: source });
    }
    for (const { record, revision } of prepared) {
      this.boards.set(record.id, JSON.parse(JSON.stringify({ ...record, revision })));
    }
    for (const attachment of attachments) this.attachments.set(attachment.key, attachment.blob);
    return prepared.map(({ revision }) => ({
      revision, localDurability: 'memory', cloud: { status: 'not-applicable' },
    }));
  }

  async delete(id: string): Promise<void> {
    this.boards.delete(id);
    for (const key of [...this.attachments.keys()]) if (key.startsWith(id + '/')) this.attachments.delete(key);
  }

  async putAttachment(boardId: string, meta: AttachmentMeta, blob: Blob, context: AttachmentWriteContext): Promise<void> {
    assertAttachmentWrite(this.attachmentRole, meta, blob, context);
    this.attachments.set(`${boardId}/${meta.id}`, blob);
  }

  async getAttachment(boardId: string, attachmentId: string): Promise<Blob | null> {
    return this.attachments.get(`${boardId}/${attachmentId}`) ?? null;
  }

  async deleteAttachment(boardId: string, attachmentId: string): Promise<void> {
    this.attachments.delete(`${boardId}/${attachmentId}`);
  }

  async listAttachmentIds(boardId: string): Promise<string[]> {
    return [...this.attachments.keys()].filter((k) => k.startsWith(boardId + '/')).map((k) => k.slice(boardId.length + 1));
  }

  async getMeta<T>(key: string): Promise<T | undefined> {
    return this.meta.get(key) as T | undefined;
  }

  async setMeta(key: string, value: unknown): Promise<void> {
    this.meta.set(key, value);
  }
}
