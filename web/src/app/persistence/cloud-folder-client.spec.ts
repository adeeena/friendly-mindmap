/**
 * @jest-environment node
 */
import { randomUUID } from 'node:crypto';
import { AuthSession, CloudRequestError } from './auth-client';
import { CloudFolderClient } from './cloud-folder-client';
import { FolderMutation } from './workspace-folders';

const authenticated: AuthSession = {
  account: { id: randomUUID(), role: 'admin', username: 'test', display_name: 'Test' },
  sessionId: randomUUID(), csrfToken: 'c'.repeat(64), expiresAt: '2099-01-01T00:00:00Z',
};
const signal = new AbortController().signal;
function response(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

describe('account folder cloud transport', () => {
  const original = globalThis.fetch;
  const request = jest.fn<Promise<Response>, [string, RequestInit]>();
  const client = new CloudFolderClient();
  beforeEach(() => { request.mockReset(); globalThis.fetch = request; });
  afterAll(() => { globalThis.fetch = original; });

  it('validates remote folder identity and acyclic parent relationships', async () => {
    const root = randomUUID();
    const child = randomUUID();
    request.mockResolvedValueOnce(response([
      { id: root, name: 'Projects', parentId: null, revision: '2', updatedAt: '2026-01-01T00:00:00Z' },
      { id: child, name: 'Appendix', parentId: root, revision: '1', updatedAt: '2026-01-02T00:00:00Z' },
    ]));
    expect(await client.list(authenticated, signal)).toEqual([
      { id: root, name: 'Projects', parentId: null, serverRevision: '2', updatedAt: Date.parse('2026-01-01T00:00:00Z') },
      { id: child, name: 'Appendix', parentId: root, serverRevision: '1', updatedAt: Date.parse('2026-01-02T00:00:00Z') },
    ]);
    expect(request.mock.calls[0]![0]).toBe('/api/folders');
    expect(request.mock.calls[0]![1].headers).toMatchObject({ 'X-Session-Id': authenticated.sessionId });

    request.mockResolvedValueOnce(response([
      { id: root, name: 'Projects', parentId: child, revision: '2', updatedAt: '2026-01-01T00:00:00Z' },
      { id: child, name: 'Appendix', parentId: root, revision: '1', updatedAt: '2026-01-02T00:00:00Z' },
    ]));
    await expect(client.list(authenticated, signal)).rejects.toThrow('Invalid remote folder hierarchy');
  });

  it('sends frozen, idempotent folder mutations and surfaces revision conflicts', async () => {
    const folderId = randomUUID();
    const operation: FolderMutation = {
      id: 8, mutationId: randomUUID(), state: 'sending', kind: 'update',
      folderId, name: 'Appendix', parentId: null, expectedRevision: '4',
    };
    request.mockResolvedValueOnce(response({ id: folderId, revision: '5' }));
    await expect(client.mutate(operation, authenticated, signal)).resolves.toBe('5');
    expect(request.mock.calls[0]![0]).toBe(`/api/folders/${folderId}`);
    expect(request.mock.calls[0]![1]).toMatchObject({
      method: 'PATCH',
      headers: { 'X-Session-Id': authenticated.sessionId, 'X-CSRF-Token': authenticated.csrfToken },
      body: JSON.stringify({
        mutationId: operation.mutationId, expectedRevision: '4', name: 'Appendix', parentId: null,
      }),
    });

    request.mockResolvedValueOnce(response({ error: { code: 'REVISION_CONFLICT' } }, 409));
    await expect(client.mutate(operation, authenticated, signal)).rejects.toMatchObject({
      status: 409, code: 'REVISION_CONFLICT',
    } satisfies Partial<CloudRequestError>);

    const deletion: FolderMutation = {
      id: 9, mutationId: randomUUID(), state: 'sending', kind: 'delete',
      folderId, expectedRevision: '5',
    };
    request.mockResolvedValueOnce(response({ id: folderId, revision: '6' }));
    await expect(client.mutate(deletion, authenticated, signal)).resolves.toBe('6');
    expect(request.mock.calls[2]![0]).toBe(`/api/folders/${folderId}`);
    expect(request.mock.calls[2]![1]).toMatchObject({
      method: 'DELETE',
      body: JSON.stringify({ mutationId: deletion.mutationId, expectedRevision: '5' }),
    });
  });
});
