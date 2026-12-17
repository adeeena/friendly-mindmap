import { FastifyInstance } from 'fastify';
import { Pool, PoolClient } from 'pg';
import { Authentication } from './auth';
import { transaction } from './database';
import { ApiError } from './errors';
import { activeAccount, objectBody, revision, uuid } from './guards';
import { mutation } from './mutations';

interface FolderRow {
  id: string;
  name: string;
  parent_id: string | null;
  revision: string;
  updated_at: Date;
}

function folderResult(folder: FolderRow): Record<string, unknown> {
  return {
    id: folder.id, name: folder.name, parentId: folder.parent_id,
    revision: folder.revision, updatedAt: folder.updated_at.toISOString(),
  };
}

function name(value: unknown): string {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > 200) {
    throw new ApiError(400, 'INVALID_FOLDER', 'Folder name must contain 1 to 200 characters.');
  }
  return value.trim();
}

function fields(body: Record<string, unknown>, allowed: readonly string[]): void {
  if (Object.keys(body).some((key) => !allowed.includes(key))) {
    throw new ApiError(400, 'INVALID_FOLDER', 'Unsupported folder fields.');
  }
}

async function assertParent(client: PoolClient, ownerId: string, folderId: string, parentId: string | null): Promise<void> {
  if (parentId === null) return;
  const { rows } = await client.query<{ id: string; parent_id: string | null }>(
    'SELECT id,parent_id FROM workspace_folders WHERE owner_id=$1 AND deleted_at IS NULL', [ownerId],
  );
  const parents = new Map(rows.map((row) => [row.id, row.parent_id]));
  if (!parents.has(parentId)) throw new ApiError(404, 'FOLDER_NOT_FOUND', 'The parent folder is unavailable.');
  const seen = new Set<string>();
  let current: string | null = parentId;
  while (current !== null) {
    if (current === folderId || seen.has(current)) {
      throw new ApiError(409, 'FOLDER_CYCLE', 'A folder cannot be moved into itself or one of its descendants.');
    }
    seen.add(current);
    current = parents.get(current) ?? null;
  }
}

async function lockFolderTree(client: PoolClient, ownerId: string): Promise<void> {
  await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [ownerId]);
}

export function registerFolders(app: FastifyInstance, pool: Pool, auth: Authentication): void {
  app.get('/api/folders', async (request) => {
    const { account } = await auth.requireSession(request);
    const { rows } = await pool.query<FolderRow>(`SELECT id,name,parent_id,revision,updated_at
      FROM workspace_folders WHERE owner_id=$1 AND deleted_at IS NULL ORDER BY name,id`, [account.id]);
    return rows.map(folderResult);
  });

  app.post('/api/folders', async (request) => {
    const { account } = await auth.requireSession(request, true);
    const body = objectBody(request.body);
    fields(body, ['mutationId', 'id', 'name', 'parentId']);
    const mutationId = uuid(body['mutationId']);
    const id = uuid(body['id']);
    const folderName = name(body['name']);
    const parentId = body['parentId'] === null ? null : uuid(body['parentId']);
    return mutation(pool, account.id, mutationId, { action: 'create-folder', id, name: folderName, parentId },
      async (client) => {
        await lockFolderTree(client, account.id);
        await assertParent(client, account.id, id, parentId);
        const { rows } = await client.query<FolderRow>(`INSERT INTO workspace_folders(id,owner_id,name,parent_id)
          VALUES ($1,$2,$3,$4) RETURNING id,name,parent_id,revision,updated_at`, [id, account.id, folderName, parentId]);
        const folder = rows[0];
        if (!folder) throw new Error('Folder insertion returned no record');
        return folderResult(folder);
      });
  });

  app.patch<{ Params: { id: string } }>('/api/folders/:id', async (request) => {
    const { account } = await auth.requireSession(request, true);
    const id = uuid(request.params.id);
    const body = objectBody(request.body);
    fields(body, ['mutationId', 'expectedRevision', 'name', 'parentId']);
    const mutationId = uuid(body['mutationId']);
    const expectedRevision = revision(body['expectedRevision']);
    if (!('name' in body) && !('parentId' in body)) {
      throw new ApiError(400, 'INVALID_FOLDER', 'A folder name or parent change is required.');
    }
    const nextName = 'name' in body ? name(body['name']) : undefined;
    const nextParentId = 'parentId' in body ? body['parentId'] === null ? null : uuid(body['parentId']) : undefined;
    return mutation(pool, account.id, mutationId, {
      action: 'update-folder', id, expectedRevision, ...(nextName !== undefined ? { name: nextName } : {}),
      ...(nextParentId !== undefined ? { parentId: nextParentId } : {}),
    }, async (client) => {
      await lockFolderTree(client, account.id);
      const current = await client.query<FolderRow>(`SELECT id,name,parent_id,revision,updated_at FROM workspace_folders
        WHERE id=$1 AND owner_id=$2 AND deleted_at IS NULL FOR UPDATE`, [id, account.id]);
      const folder = current.rows[0];
      if (!folder) throw new ApiError(404, 'FOLDER_NOT_FOUND', 'The folder is unavailable.');
      if (folder.revision !== expectedRevision) throw new ApiError(409, 'REVISION_CONFLICT', 'The folder changed elsewhere.');
      const parentId = nextParentId !== undefined ? nextParentId : folder.parent_id;
      await assertParent(client, account.id, id, parentId);
      const updated = await client.query<FolderRow>(`UPDATE workspace_folders SET name=$3,parent_id=$4,
        revision=revision+1,updated_at=now() WHERE id=$1 AND owner_id=$2
        RETURNING id,name,parent_id,revision,updated_at`,
      [id, account.id, nextName ?? folder.name, parentId]);
      if (!updated.rows[0]) throw new Error('Folder update returned no record');
      return folderResult(updated.rows[0]);
    });
  });

  app.delete<{ Params: { id: string } }>('/api/folders/:id', async (request) => {
    const { account } = await auth.requireSession(request, true);
    const id = uuid(request.params.id);
    const body = objectBody(request.body);
    fields(body, ['mutationId', 'expectedRevision']);
    const mutationId = uuid(body['mutationId']);
    const expectedRevision = revision(body['expectedRevision']);
    return mutation(pool, account.id, mutationId, { action: 'delete-folder-tree', id, expectedRevision },
      async (client) => {
        await lockFolderTree(client, account.id);
        const { rows } = await client.query<FolderRow>(`SELECT id,name,parent_id,revision,updated_at
          FROM workspace_folders WHERE owner_id=$1 AND deleted_at IS NULL ORDER BY id FOR UPDATE`, [account.id]);
        const root = rows.find((folder) => folder.id === id);
        if (!root) throw new ApiError(404, 'FOLDER_NOT_FOUND', 'The folder is unavailable.');
        if (root.revision !== expectedRevision) {
          throw new ApiError(409, 'REVISION_CONFLICT', 'The folder changed before deletion; reload and confirm again.');
        }
        const descendants = new Set([id]);
        let changed = true;
        while (changed) {
          changed = false;
          for (const folder of rows) {
            if (folder.parent_id !== null && descendants.has(folder.parent_id) && !descendants.has(folder.id)) {
              descendants.add(folder.id);
              changed = true;
            }
          }
        }
        const activeBoards = await client.query(`SELECT id FROM boards WHERE owner_id=$1 AND deleted_at IS NULL
          AND NOT is_staged AND folder_id=ANY($2::uuid[]) LIMIT 1`, [account.id, [...descendants]]);
        if (activeBoards.rowCount) {
          throw new ApiError(409, 'FOLDER_NOT_EMPTY', 'Delete the boards in this folder before deleting its hierarchy.');
        }
        const deleted = await client.query<{ id: string; revision: string }>(`UPDATE workspace_folders
          SET deleted_at=now(),revision=revision+1,updated_at=now()
          WHERE owner_id=$1 AND id=ANY($2::uuid[]) AND deleted_at IS NULL RETURNING id,revision`, [account.id, [...descendants]]);
        const result = deleted.rows.find((folder) => folder.id === id);
        if (!result) throw new Error('Folder deletion returned no root record');
        return { id, revision: result.revision };
      });
  });

  app.put<{ Params: { id: string } }>('/api/boards/:id/folder', async (request) => {
    const { account } = await auth.requireSession(request, true);
    const id = uuid(request.params.id);
    const body = objectBody(request.body);
    fields(body, ['mutationId', 'expectedRevision', 'folderId']);
    const mutationId = uuid(body['mutationId']);
    const expectedRevision = revision(body['expectedRevision']);
    const folderId = body['folderId'] === null ? null : uuid(body['folderId']);
    return mutation(pool, account.id, mutationId, {
      action: 'place-board', id, expectedRevision, folderId,
    }, async (client) => {
      await lockFolderTree(client, account.id);
      await activeAccount(client, account.id);
      const boardResult = await client.query<{ folder_id: string | null; folder_revision: string }>(
        'SELECT folder_id,folder_revision FROM boards WHERE id=$1 AND owner_id=$2 AND deleted_at IS NULL FOR UPDATE',
        [id, account.id],
      );
      const board = boardResult.rows[0];
      if (!board) throw new ApiError(404, 'BOARD_NOT_FOUND', 'The board is unavailable.');
      if (board.folder_revision !== expectedRevision) {
        throw new ApiError(409, 'REVISION_CONFLICT', 'The board placement changed elsewhere.');
      }
      if (folderId !== null) {
        const folder = await client.query('SELECT 1 FROM workspace_folders WHERE id=$1 AND owner_id=$2 AND deleted_at IS NULL',
          [folderId, account.id]);
        if (!folder.rowCount) throw new ApiError(404, 'FOLDER_NOT_FOUND', 'The destination folder is unavailable.');
      }
      if (board.folder_id === folderId) return { id, folderId, revision: board.folder_revision };
      const updated = await client.query<{ folder_revision: string }>(
        'UPDATE boards SET folder_id=$3,folder_revision=folder_revision+1 WHERE id=$1 AND owner_id=$2 RETURNING folder_revision',
        [id, account.id, folderId],
      );
      return { id, folderId, revision: updated.rows[0]?.folder_revision };
    });
  });
}
