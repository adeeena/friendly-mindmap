import { SCHEMA_VERSION, StoredBoard, createNode } from './model';
import { richToPlain } from './rich-text';
import { BoardValidationError, validateBoardDoc, validateCamera } from './validate';

type RawBoard = Record<string, unknown>;

/** Ordered upgrades: MIGRATIONS[n] converts schema n to n + 1. */
export const MIGRATIONS: Record<number, (raw: RawBoard) => RawBoard> = {
  // v2 only adds optional layoutOffset/edgeStyle fields, so v1 data is already valid.
  1: (raw) => raw,
  // v3 metadata is optional; legacy edit times are unknown.
  2: (raw) => raw,
  3: (raw) => {
    const doc = validateBoardDoc(raw['doc'], 3);
    const copies = new Map<string, string>();
    const todoNodes = Object.values(doc.nodes).filter((node) => node.todo).sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    for (const node of todoNodes) {
      const base = `legacy-todo:${node.id.slice(0, 70)}`;
      let id = base;
      let suffix = 1;
      while (Object.prototype.hasOwnProperty.call(doc.nodes, id)) id = `${base}:${suffix++}`;
      const items = (doc.children[node.id] ?? []).map((childId, index) => ({
        id: String(index),
        text: richToPlain(doc.nodes[childId]!.text),
        checked: doc.nodes[childId]!.checked === true,
      }));
      doc.nodes[id] = createNode({
        id, parentId: node.parentId, kind: 'checklist', x: node.x + 360, y: node.y, items,
      });
      copies.set(node.id, id);
    }
    for (const key of Object.keys(doc.children)) {
      doc.children[key] = doc.children[key]!.flatMap((id) => {
        const copy = copies.get(id);
        return copy ? [id, copy] : [id];
      });
    }
    return { ...raw, doc };
  },
};

export class NewerSchemaError extends Error {
  constructor(readonly version: number, supported = SCHEMA_VERSION) {
    super(`Board uses schema version ${version}, newer than supported ${supported}`);
  }
}

/**
 * Upgrades stored/imported data to the current schema and validates it.
 * Throws NewerSchemaError for unknown future versions.
 */
export function migrateBoard(input: unknown, migrations = MIGRATIONS, current = SCHEMA_VERSION): StoredBoard {
  if (!input || typeof input !== 'object') throw new BoardValidationError('Invalid board record');
  let raw = { ...(input as RawBoard) };
  let version = typeof raw['schemaVersion'] === 'number' ? (raw['schemaVersion'] as number) : 1;
  if (version > current) throw new NewerSchemaError(version);
  while (version < current) {
    const step = migrations[version];
    if (!step) throw new BoardValidationError(`No migration from schema ${version}`);
    raw = step(raw);
    version++;
  }
  return {
    schemaVersion: current,
    revision: typeof raw['revision'] === 'number' ? (raw['revision'] as number) : 0,
    updatedAt: typeof raw['updatedAt'] === 'number' ? (raw['updatedAt'] as number) : Date.now(),
    doc: validateBoardDoc(raw['doc'], current),
    camera: validateCamera(raw['camera']),
  };
}
