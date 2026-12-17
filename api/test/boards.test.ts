import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { createBoard, createNode, ROOT_KEY, SCHEMA_VERSION } from '../../shared/model';
import { migrateBoard } from '../../shared/migrations';
import { buildApp } from '../src/app';
import { digest, hashPassword } from '../src/credentials';
import { migrate, readMigrations } from '../src/migrations';
import { canonicalJson } from '../src/mutations';
import { isolatedPostgres } from './postgres';

test('board API enforces ownership/revisions, retry receipts, tombstones and content history', { timeout: 240_000 }, async () => {
  const database = await isolatedPostgres();
  const migrations = await readMigrations();
  const origin = 'http://127.0.0.1:6610';
  const app = buildApp(database.pool, migrations, { logger: false }, { origin, secure: false });
  try {
    await migrate(database.pool, migrations);
    const password = randomBytes(16).toString('hex');
    const encoded = await hashPassword(password);
    const user = randomUUID();
    for (const [id, name] of [[user, 'basic'], [randomUUID(), 'other']]) {
      await database.pool.query('INSERT INTO users(id,username,display_name,password_hash) VALUES ($1,$2,$2,$3)', [id, name, encoded]);
    }
    const login = async (username: string) => {
      const response = await app.inject({
        method: 'POST', url: '/api/auth/login', headers: { origin }, payload: { username, password },
      });
      assert.equal(response.statusCode, 200);
      const cookie = response.cookies[0];
      assert(cookie);
      return { origin, cookie: `${cookie.name}=${cookie.value}`, 'x-csrf-token': response.json().csrfToken as string };
    };
    const headers = await login('basic');
    const other = await login('other');
    const bodyLimit = 16 * 1024 * 1024;
    const prefix = '{"padding":"';
    const suffix = '"}';
    const body = prefix + 'x'.repeat(bodyLimit - prefix.length - suffix.length) + suffix;
    const atLimit = await app.inject({
      method: 'POST', url: '/api/auth/login', headers: { origin, 'content-type': 'application/json' }, payload: body,
    });
    assert.notEqual(atLimit.statusCode, 413);
    const aboveLimit = await app.inject({
      method: 'POST', url: '/api/auth/login', headers: { origin, 'content-type': 'application/json' }, payload: body + ' ',
    });
    assert.equal(aboveLimit.statusCode, 413);
    const id = randomUUID();
    const doc = createBoard('Cloud', id);
    const input = {
      mutationId: randomUUID(), expectedRevision: null as string | null,
      schemaVersion: SCHEMA_VERSION, doc, camera: { x: 0, y: 0, zoom: 1 },
    };
    const save = (payload: typeof input, who = headers) => app.inject({ method: 'PUT', url: `/api/boards/${id}`, headers: who, payload });
    const [created, repeated] = await Promise.all([save(input), save(input)]);
    assert.equal(created.statusCode, 200);
    assert.deepEqual(repeated.json(), created.json());
    assert.equal(created.json().revision, '1');
    assert.equal((await save({ ...input, mutationId: randomUUID() })).statusCode, 409);
    assert.equal((await save({ ...input, doc: { ...doc, name: 'Different' } })).statusCode, 409);
    assert.equal((await app.inject({ url: `/api/boards/${id}`, headers: other })).statusCode, 404);
    assert.deepEqual((await app.inject({ url: '/api/boards', headers: other })).json(), []);
    assert.equal((await save({ ...input, mutationId: randomUUID(), expectedRevision: '1' }, other)).statusCode, 404);
    const noOp = await save({ ...input, mutationId: randomUUID(), expectedRevision: '1' });
    assert.equal(noOp.json().revision, '1');
    const moved = await save({ ...input, mutationId: randomUUID(), expectedRevision: '1', camera: { x: 20, y: 0, zoom: 1 } });
    assert.equal(moved.json().revision, '2');
    assert.equal(moved.json().contentRevision, '1');
    const renameInput = { ...input, mutationId: randomUUID(), expectedRevision: '2', doc: { ...doc, name: 'Renamed' } };
    const renamed = await save(renameInput);
    assert.equal(renamed.json().revision, '3');
    assert.equal(renamed.json().contentRevision, '2');
    assert.deepEqual((await save(renameInput)).json(), renamed.json());
    assert.equal((await save({ ...input, mutationId: randomUUID(), expectedRevision: '1' })).statusCode, 409);
    assert.equal((await save({ ...input, mutationId: randomUUID(), expectedRevision: '3', schemaVersion: SCHEMA_VERSION + 1 })).statusCode, 422);
    assert.equal((await save({ ...input, mutationId: randomUUID(), expectedRevision: '3', doc: { ...doc, id: randomUUID() } })).statusCode, 400);
    const missing = await app.inject({
      method: 'PUT', url: `/api/boards/${randomUUID()}`, headers,
      payload: { ...input, mutationId: randomUUID(), expectedRevision: '1' },
    });
    assert.equal(missing.statusCode, 400, 'path/document identity mismatch is rejected');
    const absentId = randomUUID();
    assert.equal((await app.inject({
      method: 'PUT', url: `/api/boards/${absentId}`, headers,
      payload: { ...input, mutationId: randomUUID(), expectedRevision: '1', doc: { ...doc, id: absentId } },
    })).statusCode, 404);
    await database.pool.query('UPDATE boards SET schema_version=$2 WHERE id=$1', [id, SCHEMA_VERSION + 1]);
    assert.equal((await save({ ...input, mutationId: randomUUID(), expectedRevision: '3' })).statusCode, 422);
    await database.pool.query('UPDATE boards SET schema_version=$2 WHERE id=$1', [id, SCHEMA_VERSION]);
    const oldWriter = await save({ ...input, mutationId: randomUUID(), expectedRevision: '3', schemaVersion: SCHEMA_VERSION - 1 });
    assert.equal(oldWriter.statusCode, 422, 'an older client cannot overwrite an upgraded board');
    assert.equal(oldWriter.json().error.code, 'NEWER_SCHEMA');
    const legacyId = randomUUID();
    const legacy = {
      ...input, mutationId: randomUUID(), schemaVersion: 2,
      doc: createBoard('Legacy', legacyId),
    };
    const saveLegacy = (payload: typeof legacy) =>
      app.inject({ method: 'PUT', url: `/api/boards/${legacyId}`, headers, payload });
    const legacyCreated = await saveLegacy(legacy);
    assert.equal(legacyCreated.statusCode, 200);
    assert.equal((await app.inject({ url: `/api/boards/${legacyId}`, headers })).json().schemaVersion, 2);
    const unsafeLegacy = await saveLegacy({
      ...legacy, mutationId: randomUUID(), expectedRevision: '1',
      doc: { ...legacy.doc, contentEditedAt: 123 },
    });
    assert.equal(unsafeLegacy.statusCode, 422, 'new metadata must not be stored under a legacy schema');
    const oldReceipt = { ...legacy, mutationId: randomUUID(), expectedRevision: '1' };
    const oldResult = { id: legacyId, revision: '2', contentRevision: '1', updatedAt: '2026-01-01T00:00:00.000Z' };
    await database.pool.query(
      'INSERT INTO mutation_receipts(owner_id,mutation_id,request_hash,result) VALUES ($1,$2,$3,$4::jsonb)',
      [user, oldReceipt.mutationId, digest(canonicalJson({ action: 'save-board', id: legacyId, ...oldReceipt })), JSON.stringify(oldResult)],
    );
    assert.deepEqual((await saveLegacy(oldReceipt)).json(), oldResult, 'retries recognize receipts from the older API');
    assert.equal((await saveLegacy({ ...oldReceipt, doc: { ...oldReceipt.doc, name: 'Tampered' } })).statusCode, 409);
    const todoId = randomUUID();
    const todo = createBoard('Legacy todo', todoId);
    todo.nodes['parent'] = createNode({ id: 'parent', todo: true });
    todo.nodes['child'] = createNode({ id: 'child', parentId: 'parent', checked: true });
    todo.children[ROOT_KEY] = ['parent'];
    todo.children['parent'] = ['child'];
    const todoRequest = { ...input, mutationId: randomUUID(), schemaVersion: 3, doc: todo };
    const saveTodo = (payload: typeof todoRequest) =>
      app.inject({ method: 'PUT', url: `/api/boards/${todoId}`, headers, payload });
    assert.equal((await saveTodo(todoRequest)).statusCode, 422, 'old writers cannot skip a content-changing migration');
    const todoResult = { id: todoId, revision: '1', contentRevision: '1', updatedAt: '2026-01-01T00:00:00.000Z' };
    await database.pool.query(
      'INSERT INTO mutation_receipts(owner_id,mutation_id,request_hash,result) VALUES ($1,$2,$3,$4::jsonb)',
      [user, todoRequest.mutationId, digest(canonicalJson({ action: 'save-board', id: todoId, ...todoRequest })), JSON.stringify(todoResult)],
    );
    assert.deepEqual((await saveTodo(todoRequest)).json(), todoResult, 'old receipts survive a content-changing migration');
    await database.pool.query(
      `INSERT INTO boards(id,owner_id,name,content,schema_version,camera,content_hash)
       VALUES ($1,$2,$3,$4::jsonb,3,$5::jsonb,$6)`,
      [todoId, user, todo.name, JSON.stringify(todo), JSON.stringify(input.camera), digest(canonicalJson(todo))],
    );
    const firstDevice = migrateBoard({ schemaVersion: 3, doc: todo, camera: input.camera });
    const secondDevice = migrateBoard({ schemaVersion: 3, doc: todo, camera: input.camera });
    assert.deepEqual(firstDevice.doc, secondDevice.doc);
    const firstSave = {
      ...todoRequest, mutationId: randomUUID(), schemaVersion: SCHEMA_VERSION,
      expectedRevision: '1', doc: firstDevice.doc,
    };
    const firstSaved = await saveTodo(firstSave);
    assert.equal(firstSaved.statusCode, 200);
    const secondSave = await saveTodo({ ...firstSave, mutationId: randomUUID(), doc: secondDevice.doc });
    assert.equal(secondSave.statusCode, 409);
    assert.deepEqual((await saveTodo(firstSave)).json(), firstSaved.json());
    const migratedRemote = (await app.inject({ url: `/api/boards/${todoId}`, headers })).json();
    assert.equal(migratedRemote.doc.children[ROOT_KEY].length, 2);
    assert.equal(Object.values(migratedRemote.doc.nodes).filter((node) =>
      (node as { kind: string }).kind === 'checklist').length, 1);
    const legacyEdit = {
      ...legacy, mutationId: randomUUID(), expectedRevision: '1', doc: { ...legacy.doc, name: 'Edited legacy' },
    };
    const legacySaved = await saveLegacy(legacyEdit);
    assert.equal(legacySaved.statusCode, 200);
    const upgraded = {
      ...legacyEdit, mutationId: randomUUID(), expectedRevision: '2', schemaVersion: SCHEMA_VERSION,
      doc: {
        ...legacy.doc, name: 'Upgraded', contentEditedAt: 123, editStamps: { name: { timestamp: 123, writerId: 'device' } },
        nodes: { source: createNode({ id: 'source' }) }, children: { [ROOT_KEY]: ['source'] },
        references: { ref: { id: 'ref', from: 'source', boardId: id, nodeId: 'target' } },
      },
    };
    assert.equal((await saveLegacy(upgraded)).statusCode, 200);
    const upgradedBoard = (await app.inject({ url: `/api/boards/${legacyId}`, headers })).json();
    assert.equal(upgradedBoard.doc.contentEditedAt, 123);
    assert.deepEqual(upgradedBoard.doc.editStamps.name, { timestamp: 123, writerId: 'device' });
    assert.deepEqual(upgradedBoard.doc.references.ref, upgraded.doc.references.ref);
    assert.deepEqual((await saveLegacy(legacyEdit)).json(), legacySaved.json(), 'a lost acknowledgement remains retryable after upgrade');
    const staleLegacy = await saveLegacy({ ...legacyEdit, mutationId: randomUUID(), expectedRevision: '3' });
    assert.equal(staleLegacy.statusCode, 422);
    assert.equal(staleLegacy.json().error.code, 'NEWER_SCHEMA');
    const stored = await app.inject({ url: `/api/boards/${id}`, headers });
    assert.equal(stored.json().name, 'Renamed');
    assert.equal(stored.json().schemaVersion, SCHEMA_VERSION);
    const histories = await database.pool.query('SELECT content_revision FROM board_history WHERE board_id=$1 ORDER BY content_revision', [id]);
    assert.deepEqual(histories.rows.map((row) => row['content_revision']), ['1', '2']);
    const remove = (payload: { mutationId: string; expectedRevision: string }) =>
      app.inject({ method: 'DELETE', url: `/api/boards/${id}`, headers, payload });
    assert.equal((await remove({ mutationId: randomUUID(), expectedRevision: '2' })).statusCode, 409);
    const deletion = { mutationId: randomUUID(), expectedRevision: '3' };
    const deleted = await remove(deletion);
    assert.equal(deleted.statusCode, 200);
    assert.deepEqual((await remove(deletion)).json(), deleted.json());
    assert.equal((await app.inject({ url: `/api/boards/${id}`, headers })).statusCode, 404);
    assert.equal((await save({ ...input, mutationId: randomUUID() })).statusCode, 409, 'tombstone prevents create-only resurrection');
    assert.equal((await save({ ...input, mutationId: randomUUID(), expectedRevision: '3' })).statusCode, 410);
    const tombstones = await app.inject({ url: '/api/boards?includeDeleted=true', headers });
    assert(tombstones.json().some((board: { id: string; deletedAt: string | null }) => board.id === id && board.deletedAt));
    assert.equal((await database.pool.query('SELECT content FROM boards WHERE id=$1', [id])).rows[0]?.['content'], null);
    assert.equal((await database.pool.query('SELECT * FROM board_history WHERE board_id=$1', [id])).rowCount, 0);
  } finally {
    await app.close();
    await database.close();
  }
});
