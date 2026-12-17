import { AuthSession, CloudRequestError } from './auth-client';
import { FolderMutation, WorkspaceFolder } from './workspace-folders';

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function revision(value: unknown): value is string {
  return typeof value === 'string' && /^(0|[1-9]\d{0,18})$/.test(value) && BigInt(value) <= 9223372036854775807n;
}

export class CloudFolderClient {
  private async request(path: string, method: string, session: AuthSession, signal: AbortSignal, body?: unknown): Promise<unknown> {
    const response = await fetch('/api' + path, {
      method, credentials: 'same-origin', cache: 'no-store',
      signal: AbortSignal.any([signal, AbortSignal.timeout(60_000)]),
      headers: {
        'X-CSRF-Token': session.csrfToken, 'X-Session-Id': session.sessionId,
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    if (!response.ok) {
      let code: string | undefined;
      if (response.headers.get('content-type')?.includes('application/json')) {
        const result: unknown = await response.json();
        if (object(result) && object(result['error']) && typeof result['error']['code'] === 'string') {
          code = result['error']['code'];
        }
      }
      throw new CloudRequestError(response.status, code);
    }
    return response.json();
  }

  async list(session: AuthSession, signal: AbortSignal): Promise<WorkspaceFolder[]> {
    const value = await this.request('/folders', 'GET', session, signal);
    if (!Array.isArray(value)) throw new Error('Invalid folder listing');
    const ids = new Set<string>();
    const folders = value.map((item: unknown) => {
      if (!object(item) || typeof item['id'] !== 'string' ||
          !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(item['id']) ||
          ids.has(item['id']) ||
          typeof item['name'] !== 'string' || !item['name'].trim() ||
          (item['parentId'] !== null && typeof item['parentId'] !== 'string') ||
          !revision(item['revision']) || typeof item['updatedAt'] !== 'string' ||
          !Number.isFinite(Date.parse(item['updatedAt']))) throw new Error('Invalid remote folder');
      ids.add(item['id']);
      return {
        id: item['id'], name: item['name'], parentId: item['parentId'],
        serverRevision: item['revision'], updatedAt: Date.parse(item['updatedAt']),
      };
    });
    const byId = new Map(folders.map((folder) => [folder.id, folder]));
    for (const folder of folders) {
      const seen = new Set<string>([folder.id]);
      let parentId = folder.parentId;
      while (parentId !== null) {
        if (seen.has(parentId) || !byId.has(parentId)) throw new Error('Invalid remote folder hierarchy');
        seen.add(parentId);
        parentId = byId.get(parentId)?.parentId ?? null;
      }
    }
    return folders;
  }

  async mutate(operation: FolderMutation, session: AuthSession, signal: AbortSignal): Promise<string> {
    if (operation.state !== 'sending' || operation.expectedRevision === undefined) {
      throw new Error('Folder mutation is not frozen');
    }
    let path: string;
    let method: string;
    let body: Record<string, unknown>;
    if (operation.kind === 'create' && operation.folderId) {
      path = '/folders';
      method = 'POST';
      body = {
        mutationId: operation.mutationId, id: operation.folderId, name: operation.name, parentId: operation.parentId,
      };
    } else if (operation.kind === 'update' && operation.folderId) {
      path = `/folders/${operation.folderId}`;
      method = 'PATCH';
      body = {
        mutationId: operation.mutationId, expectedRevision: operation.expectedRevision,
        name: operation.name, parentId: operation.parentId,
      };
    } else if (operation.kind === 'place' && operation.boardId) {
      path = `/boards/${operation.boardId}/folder`;
      method = 'PUT';
      body = {
        mutationId: operation.mutationId, expectedRevision: operation.expectedRevision,
        folderId: operation.destinationFolderId,
      };
    } else if (operation.kind === 'delete' && operation.folderId) {
      path = `/folders/${operation.folderId}`;
      method = 'DELETE';
      body = { mutationId: operation.mutationId, expectedRevision: operation.expectedRevision };
    } else throw new Error('Invalid folder mutation');
    const result = await this.request(path, method, session, signal, body);
    if (!object(result) || !revision(result['revision'])) throw new Error('Invalid folder mutation acknowledgement');
    if (operation.folderId && result['id'] !== operation.folderId) throw new Error('Folder acknowledgement identity mismatch');
    if (operation.boardId && result['id'] !== operation.boardId) throw new Error('Placement acknowledgement identity mismatch');
    return result['revision'];
  }
}
