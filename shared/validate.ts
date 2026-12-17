import {
  AttachmentMeta,
  BoardDoc,
  BoardReference,
  BoardSettings,
  COLOR_KEYS,
  Camera,
  ChecklistItem,
  ColorKey,
  CrossLink,
  DEFAULT_SETTINGS,
  EDGE_PATTERNS,
  EdgePattern,
  EdgeStyle,
  EditStamp,
  LayoutDirection,
  MindNode,
  ROOT_KEY,
  SCHEMA_VERSION,
  SHAPES,
  Shape,
  TagDef,
} from './model';
import { sanitizeRichDoc } from './rich-text';

export const MAX_NODES = 40_000;

export class BoardValidationError extends Error {
  /** i18n message key for user-facing errors; absent for technical validation failures. */
  constructor(
    message: string,
    readonly key?: string,
  ) {
    super(message);
  }
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown, max = 10_000): string | undefined =>
  typeof v === 'string' ? v.slice(0, max) : undefined;
const num = (v: unknown, fallback = 0): number => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
const color = (v: unknown): ColorKey | undefined =>
  COLOR_KEYS.includes(v as ColorKey) ? (v as ColorKey) : undefined;
const shape = (v: unknown): Shape | undefined => (SHAPES.includes(v as Shape) ? (v as Shape) : undefined);

function edgeStyle(v: unknown): EdgeStyle | undefined {
  if (!isObj(v)) return undefined;
  const out: EdgeStyle = {};
  if (EDGE_PATTERNS.includes(v['pattern'] as EdgePattern)) out.pattern = v['pattern'] as EdgePattern;
  const c = color(v['color']);
  if (c) out.color = c;
  if (typeof v['width'] === 'number' && Number.isFinite(v['width'])) out.width = Math.min(12, Math.max(1, v['width']));
  return Object.keys(out).length ? out : undefined;
}

/**
 * Validates untrusted board data (files, storage) and returns a clean,
 * structurally consistent document. Throws BoardValidationError when unusable.
 */
export function validateBoardDoc(input: unknown, schemaVersion = SCHEMA_VERSION): BoardDoc {
  if (!isObj(input)) throw new BoardValidationError('Board is not an object');
  const rawNodes = input['nodes'];
  if (!isObj(rawNodes)) throw new BoardValidationError('Board has no nodes');
  const entries = Object.entries(rawNodes);
  const maxNodes = schemaVersion < 4 ? 20_000 : MAX_NODES;
  if (entries.length > maxNodes) throw new BoardValidationError(`Board exceeds ${maxNodes} nodes`);

  const tags: Record<string, TagDef> = {};
  if (isObj(input['tags'])) {
    for (const [id, t] of Object.entries(input['tags'])) {
      if (!isObj(t)) continue;
      const name = str(t['name'], 100);
      if (!name) continue;
      tags[id] = { id, name, color: color(t['color']) ?? 'slate' };
    }
  }

  const nodes: Record<string, MindNode> = {};
  for (const [id, raw] of entries) {
    if (!isObj(raw)) continue;
    const node: MindNode = {
      id,
      parentId: typeof raw['parentId'] === 'string' ? raw['parentId'] : null,
      kind: raw['kind'] === 'checklist' ? 'checklist' : 'topic',
      x: num(raw['x']),
      y: num(raw['y']),
      text: sanitizeRichDoc(raw['text']),
    };
    if (isObj(raw['layoutOffset'])) {
      const ox = num(raw['layoutOffset']['x']);
      const oy = num(raw['layoutOffset']['y']);
      if (ox || oy) node.layoutOffset = { x: ox, y: oy };
    }
    const es = edgeStyle(raw['edgeStyle']);
    if (es) node.edgeStyle = es;
    const s = shape(raw['shape']);
    if (s) node.shape = s;
    const c = color(raw['color']);
    if (c) node.color = c;
    const emoji = str(raw['emoji'], 16);
    if (emoji) node.emoji = emoji;
    if (Array.isArray(raw['tags'])) {
      const t = raw['tags'].filter((x): x is string => typeof x === 'string' && !!tags[x]);
      if (t.length) node.tags = t;
    }
    if (raw['tagsMode'] === 'override') node.tagsMode = 'override';
    if (raw['note'] !== undefined) node.note = sanitizeRichDoc(raw['note']);
    if (Array.isArray(raw['attachments'])) {
      const atts: AttachmentMeta[] = raw['attachments'].filter(isObj).map((a) => ({
        id: str(a['id'], 100) ?? '',
        name: str(a['name'], 255) ?? 'file',
        mime: str(a['mime'], 255) ?? 'application/octet-stream',
        size: num(a['size']),
      }));
      const valid = atts.filter((a) => a.id);
      if (valid.length) node.attachments = valid;
    }
    if (raw['todo'] === true) node.todo = true;
    if (typeof raw['checked'] === 'boolean') node.checked = raw['checked'];
    if (raw['collapsed'] === true) node.collapsed = true;
    if (node.kind === 'checklist') {
      const items: ChecklistItem[] = (Array.isArray(raw['items']) ? raw['items'] : [])
        .filter(isObj)
        .map((i) => ({
          id: str(i['id'], 100) ?? '',
          text: schemaVersion < 4 ? str(i['text'], 2000) ?? '' : (typeof i['text'] === 'string' ? i['text'] : ''),
          checked: i['checked'] === true,
        }))
        .filter((i) => i.id);
      node.items = items;
    }
    nodes[id] = node;
  }

  // Rebuild children from parentId + stored order, dropping cycles and dangling refs.
  for (const n of Object.values(nodes)) if (n.parentId && !nodes[n.parentId]) n.parentId = null;
  const resolved = new Set<string>();
  for (const n of Object.values(nodes)) {
    const path = new Set<string>();
    let cur: string | null = n.id;
    while (cur && !resolved.has(cur)) {
      const current: MindNode | undefined = nodes[cur];
      if (!current) break;
      if (path.has(cur)) {
        current.parentId = null;
        break;
      }
      path.add(cur);
      cur = current.parentId;
    }
    for (const id of path) resolved.add(id);
  }
  const storedChildren = isObj(input['children']) ? input['children'] : {};
  const children: Record<string, string[]> = { [ROOT_KEY]: [] };
  const byParent = new Map<string, string[]>();
  for (const n of Object.values(nodes)) {
    const key = n.parentId ?? ROOT_KEY;
    const siblings = byParent.get(key);
    if (siblings) siblings.push(n.id);
    else byParent.set(key, [n.id]);
  }
  for (const [key, ids] of byParent) {
    const order = Array.isArray(storedChildren[key]) ? (storedChildren[key] as unknown[]) : [];
    const idSet = new Set(ids);
    const ranked = order.filter((x): x is string => typeof x === 'string' && idSet.has(x));
    const rankedSet = new Set(ranked);
    const rest = ids.filter((id) => !rankedSet.has(id));
    children[key] = [...new Set([...ranked, ...rest])];
  }

  const links: Record<string, CrossLink> = {};
  if (isObj(input['links'])) {
    for (const [id, l] of Object.entries(input['links'])) {
      if (!isObj(l)) continue;
      const from = str(l['from'], 100);
      const to = str(l['to'], 100);
      if (from && to && from !== to && nodes[from] && nodes[to]) {
        links[id] = { id, from, to };
        const es = edgeStyle(l['edgeStyle']);
        if (es) links[id].edgeStyle = es;
      }
    }
  }

  const rs = isObj(input['settings']) ? input['settings'] : {};
  const direction: LayoutDirection = ['horizontal', 'vertical', 'balanced'].includes(rs['direction'] as string)
    ? (rs['direction'] as LayoutDirection)
    : DEFAULT_SETTINGS.direction;
  const settings: BoardSettings = {
    snap: typeof rs['snap'] === 'boolean' ? rs['snap'] : DEFAULT_SETTINGS.snap,
    autoAlign: typeof rs['autoAlign'] === 'boolean' ? rs['autoAlign'] : DEFAULT_SETTINGS.autoAlign,
    direction,
    minimap: typeof rs['minimap'] === 'boolean' ? rs['minimap'] : DEFAULT_SETTINGS.minimap,
  };

  const result: BoardDoc = {
    id: str(input['id'], 100) || 'board',
    name: str(input['name'], 200) || 'Untitled board',
    nodes,
    children,
    links,
    tags,
    settings,
  };
  if (schemaVersion >= 3 && input['contentEditedAt'] !== undefined) {
    if (!Number.isSafeInteger(input['contentEditedAt']) || (input['contentEditedAt'] as number) < 0) {
      throw new BoardValidationError('Invalid content edit time');
    }
    result.contentEditedAt = input['contentEditedAt'] as number;
  }
  if (schemaVersion >= 3 && input['references'] !== undefined) {
    if (!isObj(input['references'])) throw new BoardValidationError('Invalid board references');
    const references: Record<string, BoardReference> = Object.create(null);
    for (const [id, value] of Object.entries(input['references'])) {
      if (!id || id.length > 100 || !isObj(value) || value['id'] !== id ||
          typeof value['from'] !== 'string' || !Object.prototype.hasOwnProperty.call(nodes, value['from']) ||
          typeof value['boardId'] !== 'string' || !value['boardId'] || value['boardId'].length > 100 ||
          typeof value['nodeId'] !== 'string' || !value['nodeId'] || value['nodeId'].length > 100) {
        throw new BoardValidationError('Invalid board reference');
      }
      references[id] = { id, from: value['from'], boardId: value['boardId'], nodeId: value['nodeId'] };
    }
    result.references = references;
  }
  if (schemaVersion >= 3 && input['editStamps'] !== undefined) {
    if (!isObj(input['editStamps'])) throw new BoardValidationError('Invalid edit stamps');
    const stamps: Record<string, EditStamp> = Object.create(null);
    for (const [key, value] of Object.entries(input['editStamps'])) {
      if (!key || key.length > 400 || !isObj(value) ||
          !Number.isSafeInteger(value['timestamp']) || (value['timestamp'] as number) < 0 ||
          typeof value['writerId'] !== 'string' || !value['writerId'] || value['writerId'].length > 100) {
        throw new BoardValidationError('Invalid edit stamp');
      }
      stamps[key] = { timestamp: value['timestamp'] as number, writerId: value['writerId'] };
    }
    result.editStamps = stamps;
  }
  return result;
}

export function validateCamera(input: unknown): Camera {
  if (!isObj(input)) return { x: 0, y: 0, zoom: 1 };
  const zoom = num(input['zoom'], 1);
  return { x: num(input['x']), y: num(input['y']), zoom: Math.min(4, Math.max(0.1, zoom)) };
}
