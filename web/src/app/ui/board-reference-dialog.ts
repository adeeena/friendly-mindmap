import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { BoardDoc, BoardReference, createId } from '../core/model';
import { richToPlain } from '../core/rich-text';
import { EditorStore } from '../editor/editor-store';
import { MessageKey, t } from '../i18n';
import { BoardRepository } from '../persistence/board-repository';
import { BoardSession } from '../persistence/board-session';
import { migrateBoard } from '../persistence/migrations';

interface ReferenceDialogData {
  boardId: string;
  nodeId: string;
  repository: BoardRepository;
}

@Component({
  selector: 'bm-board-reference-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'bm-dialog bm-panel bm-references' },
  template: `
    <h2 id="bm-references-title">{{ t('references.title') }}</h2>
    <h3>{{ t('references.existing') }}</h3>
    <ul class="bm-reference-list">
      @for (reference of references(); track reference.id) {
        <li>
          <button type="button" class="bm-button bm-reference-target" (click)="follow(reference)">
            {{ targetLabel(reference) }}
          </button>
          <button type="button" class="bm-button" [disabled]="store.readOnly()"
            [attr.aria-label]="t('references.remove', { target: targetLabel(reference) })"
            (click)="remove(reference.id)">{{ t('common.delete') }}</button>
        </li>
      } @empty {
        <li>{{ t('references.none') }}</li>
      }
    </ul>
    <label for="bm-reference-board">{{ t('references.board') }}</label>
    <select id="bm-reference-board" cdkFocusInitial [value]="boardId()" [disabled]="loading()" (change)="chooseBoard($event)">
      <option value="">{{ t('references.chooseBoard') }}</option>
      @for (board of boards(); track board.id) {
        <option [value]="board.id">{{ board.name }}</option>
      }
    </select>
    <label for="bm-reference-node">{{ t('references.node') }}</label>
    <select id="bm-reference-node" [value]="nodeId()" [disabled]="!boardId() || loading()" (change)="chooseNode($event)">
      <option value="">{{ t('references.chooseNode') }}</option>
      @for (node of nodes(); track node.id) {
        <option [value]="node.id">{{ node.label }}</option>
      }
    </select>
    @if (error()) {
      <p class="bm-error" role="alert">{{ t(error()!) }}</p>
    }
    <div class="bm-dialog-actions">
      <button type="button" class="bm-button" (click)="ref.close()">{{ t('common.close') }}</button>
      <button type="button" class="bm-button bm-primary" [disabled]="!nodeId() || loading() || store.readOnly()" (click)="add()">
        {{ t('references.add') }}
      </button>
    </div>
  `,
})
export class BoardReferenceDialog {
  protected readonly t = t;
  protected readonly store = inject(EditorStore);
  protected readonly ref = inject(DialogRef);
  private readonly data = inject<ReferenceDialogData>(DIALOG_DATA);
  private readonly session = inject(BoardSession);
  protected readonly boardId = signal('');
  protected readonly nodeId = signal('');
  protected readonly nodes = signal<{ id: string; label: string }[]>([]);
  protected readonly loading = signal(false);
  protected readonly error = signal<MessageKey | null>(null);
  protected readonly boards = computed(() => this.active()
    ? this.session.boards().filter((board) => board.id !== this.data.boardId) : []);
  protected readonly references = computed(() =>
    this.active() ? Object.values(this.store.doc().references ?? {}).filter((reference) => reference.from === this.data.nodeId) : []);
  private readonly labels = signal<Record<string, string>>({});
  private request = 0;
  private labelRequest = 0;

  constructor() {
    void this.loadLabels();
  }

  private active(): boolean {
    return this.session.repository === this.data.repository && this.store.doc().id === this.data.boardId &&
      !!this.store.doc().nodes[this.data.nodeId];
  }

  private async loadBoard(id: string): Promise<BoardDoc | null> {
    const record = await this.data.repository.load(id);
    return record ? migrateBoard(record).doc : null;
  }

  private nodeLabel(doc: BoardDoc, id: string): string {
    const node = doc.nodes[id];
    return node ? richToPlain(node.text).trim() || t(node.kind === 'checklist' ? 'node.checklist' : 'node.untitled') : id;
  }

  private async loadLabels(): Promise<void> {
    const request = ++this.labelRequest;
    const labels: Record<string, string> = {};
    const boards = new Map<string, Promise<BoardDoc | null>>();
    for (const reference of this.references()) {
      if (!this.active()) return;
      try {
        let board = boards.get(reference.boardId);
        if (!board) { board = this.loadBoard(reference.boardId); boards.set(reference.boardId, board); }
        const doc = await board;
        labels[reference.id] = doc?.nodes[reference.nodeId]
          ? `${doc.name} / ${this.nodeLabel(doc, reference.nodeId)}`
          : `${reference.boardId} / ${reference.nodeId} — ${t('references.unavailable')}`;
      } catch {
        labels[reference.id] = `${reference.boardId} / ${reference.nodeId} — ${t('references.failed')}`;
      }
    }
    if (request === this.labelRequest && this.active()) this.labels.set(labels);
  }

  protected targetLabel(reference: BoardReference): string {
    return this.labels()[reference.id] ?? `${reference.boardId} / ${reference.nodeId}`;
  }

  protected async chooseBoard(event: Event): Promise<void> {
    const id = (event.target as HTMLSelectElement).value;
    const request = ++this.request;
    this.boardId.set(id);
    this.nodeId.set('');
    this.nodes.set([]);
    this.error.set(null);
    if (!this.active()) { this.error.set('references.unavailable'); return; }
    if (!id) { this.loading.set(false); return; }
    this.loading.set(true);
    try {
      const doc = await this.loadBoard(id);
      if (request !== this.request || !this.active()) return;
      if (!doc) { this.error.set('references.unavailable'); return; }
      this.nodes.set(Object.values(doc.nodes).map((node) => ({ id: node.id, label: this.nodeLabel(doc, node.id) })));
    } catch {
      if (request === this.request && this.active()) this.error.set('references.failed');
    } finally {
      if (request === this.request) this.loading.set(false);
    }
  }

  protected chooseNode(event: Event): void {
    this.nodeId.set((event.target as HTMLSelectElement).value);
    this.error.set(null);
  }

  protected async add(): Promise<void> {
    const boardId = this.boardId();
    const nodeId = this.nodeId();
    if (!this.active()) { this.error.set('references.unavailable'); return; }
    this.loading.set(true);
    try {
      const doc = await this.loadBoard(boardId);
      if (!this.active() || this.store.readOnly() || boardId !== this.boardId() || nodeId !== this.nodeId() ||
          boardId === this.data.boardId || !doc?.nodes[nodeId]) {
        this.error.set('references.unavailable');
        return;
      }
      const existing = this.references().some((reference) => reference.boardId === boardId && reference.nodeId === nodeId);
      if (existing) { this.error.set('references.exists'); return; }
      let id = createId();
      while (this.store.doc().references?.[id]) id = createId();
      this.store.mutate((draft) => {
        draft.references ??= {};
        draft.references[id] = { id, from: this.data.nodeId, boardId, nodeId };
      });
      this.nodeId.set('');
      this.error.set(null);
      await this.loadLabels();
    } catch {
      this.error.set('references.failed');
    } finally {
      this.loading.set(false);
    }
  }

  protected remove(id: string): void {
    if (!this.active() || this.store.readOnly()) { this.error.set('references.unavailable'); return; }
    this.store.mutate((draft) => { if (draft.references?.[id]?.from === this.data.nodeId) delete draft.references[id]; });
  }

  protected async follow(reference: BoardReference): Promise<void> {
    this.error.set(null);
    if (!this.active()) { this.error.set('references.unavailable'); return; }
    try {
      const doc = await this.loadBoard(reference.boardId);
      if (!this.active() || this.store.doc().references?.[reference.id]?.from !== this.data.nodeId ||
          !doc?.nodes[reference.nodeId]) { this.error.set('references.unavailable'); return; }
      const saved = await this.session.saveNow();
      if (!saved.ok) { this.error.set('references.saveFailed'); return; }
      if (!this.active()) { this.error.set('references.unavailable'); return; }
      if (!await this.session.open(reference.boardId) || this.session.repository !== this.data.repository ||
          !this.store.navigateToNode(reference.nodeId)) {
        this.error.set('references.unavailable');
        return;
      }
      this.ref.close();
    } catch {
      this.error.set('references.failed');
    }
  }
}
