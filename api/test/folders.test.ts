import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { SCHEMA_VERSION, createBoard } from '../../shared/model';
import { buildApp } from '../src/app';
import { hashPassword } from '../src/credentials';
import { migrate, readMigrations } from '../src/migrations';
import { isolatedPostgres } from './postgres';

test('workspace folder API enforces ownership, revisions, idempotency, placement and cycle safety', { timeout: 240_000 }, async () => {
  const database = await isolatedPostgres();
  const migrations = await readMigrations();
  const origin = 'http://127.0.0.1:6610';
  const app = buildApp(database.pool, migrations, { logger: false }, { origin, secure: false });
  try {
    await migrate(database.pool, migrations);
    const password = randomBytes(16).toString('hex');
    const encoded = await hashPassword(password);
    const owner = randomUUID();
    const stranger = randomUUID();
    await database.pool.query('INSERT INTO users(id,username,display_name,password_hash) VALUES ($1,$2,$2,$3),($4,$5,$5,$3)',
      [owner, 'folder-owner', encoded, stranger, 'folder-stranger']);
    const login = async (username: string) => {
      const response = await app.inject({
        method: 'POST', url: '/api/auth/login', headers: { origin }, payload: { username, password },
      });
      assert.equal(response.statusCode, 200);
      const cookie = response.cookies[0];
      assert(cookie);
      return { origin, cookie: `${cookie.name}=${cookie.value}`, 'x-csrf-token': response.json().csrfToken as string };
    };
    const headers = await login('folder-owner');
    const other = await login('folder-stranger');
    const rootId = randomUUID();
    const rootMutation = randomUUID();
    const createRoot = {
      mutationId: rootMutation, id: rootId, name: 'Philips', parentId: null,
    };
    const created = await app.inject({ method: 'POST', url: '/api/folders', headers, payload: createRoot });
    assert.equal(created.statusCode, 200, created.body);
    assert.equal(created.json().revision, '1');
    assert.deepEqual((await app.inject({ method: 'POST', url: '/api/folders', headers, payload: createRoot })).json(), created.json());

    const childId = randomUUID();
    const child = await app.inject({
      method: 'POST', url: '/api/folders', headers,
      payload: { mutationId: randomUUID(), id: childId, name: 'Projects', parentId: rootId },
    });
    assert.equal(child.statusCode, 200, child.body);
    const cycle = await app.inject({
      method: 'PATCH', url: `/api/folders/${rootId}`, headers,
      payload: { mutationId: randomUUID(), expectedRevision: '1', parentId: childId },
    });
    assert.equal(cycle.statusCode, 409);
    assert.equal(cycle.json().error.code, 'FOLDER_CYCLE');
    const siblingId = randomUUID();
    const sibling = await app.inject({
      method: 'POST', url: '/api/folders', headers,
      payload: { mutationId: randomUUID(), id: siblingId, name: 'Research', parentId: null },
    });
    assert.equal(sibling.statusCode, 200);
    const concurrentMoves = await Promise.all([
      app.inject({
        method: 'PATCH', url: `/api/folders/${rootId}`, headers,
        payload: { mutationId: randomUUID(), expectedRevision: '1', parentId: siblingId },
      }),
      app.inject({
        method: 'PATCH', url: `/api/folders/${siblingId}`, headers,
        payload: { mutationId: randomUUID(), expectedRevision: '1', parentId: rootId },
      }),
    ]);
    assert.deepEqual(concurrentMoves.map((response) => response.statusCode).sort(), [200, 409]);
    assert(concurrentMoves.some((response) => response.json().error?.code === 'FOLDER_CYCLE'));
    assert.deepEqual((await app.inject({ url: '/api/folders', headers: other })).json(), []);
    assert.equal((await app.inject({
      method: 'PATCH', url: `/api/folders/${rootId}`, headers: other,
      payload: { mutationId: randomUUID(), expectedRevision: '1', name: 'Forbidden' },
    })).statusCode, 404);

    const boardId = randomUUID();
    const board = createBoard('Appendix', boardId);
    const saved = await app.inject({
      method: 'PUT', url: `/api/boards/${boardId}`, headers,
      payload: { mutationId: randomUUID(), expectedRevision: null, schemaVersion: SCHEMA_VERSION, doc: board,
        camera: { x: 0, y: 0, zoom: 1 } },
    });
    assert.equal(saved.statusCode, 200, saved.body);
    const placementMutation = randomUUID();
    const placement = await app.inject({
      method: 'PUT', url: `/api/boards/${boardId}/folder`, headers,
      payload: { mutationId: placementMutation, expectedRevision: '0', folderId: childId },
    });
    assert.equal(placement.statusCode, 200, placement.body);
    assert.deepEqual((await app.inject({
      method: 'PUT', url: `/api/boards/${boardId}/folder`, headers,
      payload: { mutationId: placementMutation, expectedRevision: '0', folderId: childId },
    })).json(), placement.json());
    const listing = await app.inject({ url: '/api/boards', headers });
    assert.equal(listing.json().find((item: { id: string }) => item.id === boardId).folderId, childId);
    assert.equal(listing.json().find((item: { id: string }) => item.id === boardId).folderRevision, '1');
    const staleMove = await app.inject({
      method: 'PUT', url: `/api/boards/${boardId}/folder`, headers,
      payload: { mutationId: randomUUID(), expectedRevision: '0', folderId: rootId },
    });
    assert.equal(staleMove.statusCode, 409);

    const deleteRootId = randomUUID();
    const deleteChildId = randomUUID();
    assert.equal((await app.inject({
      method: 'POST', url: '/api/folders', headers,
      payload: { mutationId: randomUUID(), id: deleteRootId, name: 'To remove', parentId: null },
    })).statusCode, 200);
    assert.equal((await app.inject({
      method: 'POST', url: '/api/folders', headers,
      payload: { mutationId: randomUUID(), id: deleteChildId, name: 'Nested', parentId: deleteRootId },
    })).statusCode, 200);
    const doomedBoardId = randomUUID();
    assert.equal((await app.inject({
      method: 'PUT', url: `/api/boards/${doomedBoardId}`, headers,
      payload: { mutationId: randomUUID(), expectedRevision: null, schemaVersion: SCHEMA_VERSION,
        doc: createBoard('Doomed', doomedBoardId), camera: { x: 0, y: 0, zoom: 1 } },
    })).statusCode, 200);
    assert.equal((await app.inject({
      method: 'PUT', url: `/api/boards/${doomedBoardId}/folder`, headers,
      payload: { mutationId: randomUUID(), expectedRevision: '0', folderId: deleteChildId },
    })).statusCode, 200);
    const premature = await app.inject({
      method: 'DELETE', url: `/api/folders/${deleteRootId}`, headers,
      payload: { mutationId: randomUUID(), expectedRevision: '1' },
    });
    assert.equal(premature.statusCode, 409);
    assert.equal(premature.json().error.code, 'FOLDER_NOT_EMPTY');
    assert.equal((await app.inject({
      method: 'DELETE', url: `/api/boards/${doomedBoardId}`, headers,
      payload: { mutationId: randomUUID(), expectedRevision: '1' },
    })).statusCode, 200);
    const folderDelete = {
      mutationId: randomUUID(), expectedRevision: '1',
    };
    const deletedFolders = await app.inject({
      method: 'DELETE', url: `/api/folders/${deleteRootId}`, headers, payload: folderDelete,
    });
    assert.equal(deletedFolders.statusCode, 200, deletedFolders.body);
    assert.deepEqual((await app.inject({
      method: 'DELETE', url: `/api/folders/${deleteRootId}`, headers, payload: folderDelete,
    })).json(), deletedFolders.json());
    const deletedIds = new Set<string>([deleteRootId, deleteChildId]);
    assert.deepEqual((await app.inject({ url: '/api/folders', headers })).json().filter(
      (folder: { id: string }) => deletedIds.has(folder.id),
    ), []);
  } finally {
    await app.close();
    await database.close();
  }
});
