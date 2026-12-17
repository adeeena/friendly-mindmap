import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { DIALOG_DATA, Dialog, DialogRef } from '@angular/cdk/dialog';
import { BoardSummary, NodeId } from '../core/model';
import { EditorStore } from '../editor/editor-store';
import { CommandRegistry } from '../editor/commands';
import { descendantsOf } from '../core/commands';
import { language, t } from '../i18n';
import { AttachmentPolicyError } from '../persistence/board-repository';
import { BoardSession } from '../persistence/board-session';
import { WorkspaceSession } from '../persistence/workspace-session';
import { WorkspaceFolder } from '../persistence/workspace-folders';
import { Toaster } from './editor-actions';
import { Icon } from './icon';

type BoardTreeRow =
  | { kind: 'folder'; key: string; level: number; folder: WorkspaceFolder }
  | { kind: 'board'; key: string; level: number; board: BoardSummary; folderId: string | null };

export interface ConfirmData {
  title: string;
  message: string;
  confirm: string;
  danger?: boolean;
}

/** When set, picking a board sends the root subtree there instead of switching to it. */
export interface BoardSwitcherData {
  mode: 'send-subtree';
  rootId: NodeId;
}

@Component({
  selector: 'bm-confirm-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'bm-dialog bm-panel' },
  template: `
    <h2 id="bm-confirm-title">{{ data.title }}</h2>
    <p id="bm-confirm-msg">{{ data.message }}</p>
    <div class="bm-dialog-actions">
      <button type="button" class="bm-button" cdkFocusInitial (click)="ref.close(false)">{{ t('common.cancel') }}</button>
      <button type="button" class="bm-button bm-primary" [class.bm-danger]="data.danger" (click)="ref.close(true)">
        {{ data.confirm }}
      </button>
    </div>
  `,
})
export class ConfirmDialog {
  protected readonly t = t;
  protected readonly data = inject<ConfirmData>(DIALOG_DATA);
  protected readonly ref = inject<DialogRef<boolean>>(DialogRef);
}

export function confirmDialog(dialog: Dialog, data: ConfirmData): Promise<boolean> {
  const ref = dialog.open<boolean>(ConfirmDialog, {
    data,
    role: 'alertdialog',
    ariaLabelledBy: 'bm-confirm-title',
    ariaDescribedBy: 'bm-confirm-msg',
  });
  return new Promise((resolve) => ref.closed.subscribe((v) => resolve(!!v)));
}

@Component({
  selector: 'bm-board-switcher',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon],
  host: { class: 'bm-dialog bm-panel bm-boards' },
  template: `
    <div class="bm-bd-head">
      <div class="bm-bd-title">
        <bm-icon name="boards" [size]="18" />
        <h2 id="bm-boards-title">{{ t('boards.title') }}</h2>
      </div>
      <button type="button" class="bm-button" [attr.aria-label]="t('common.close')" (click)="ref.close()"><bm-icon name="close" /></button>
    </div>
    @if (duplicateFailed()) {
      <p class="bm-error" role="alert">{{ t('boards.duplicateFailed') }}</p>
    }
    @if (folderError()) {
      <p class="bm-error" role="alert">{{ folderError() }}</p>
    }
    <form class="bm-bd-new" (submit)="create($event)">
      <label class="visually-hidden" for="bm-new-board">{{ t('boards.newName') }}</label>
      <input id="bm-new-board" #newName type="text" [attr.placeholder]="t('boards.newName')" cdkFocusInitial maxlength="200" (input)="createError.set(null)" />
      <button type="submit" class="bm-button bm-primary"><bm-icon name="plus" /> {{ t('boards.create') }}</button>
      @if (createError(); as err) {
        <p class="bm-error" role="alert">{{ err }}</p>
      }
    </form>
    <form class="bm-bd-new bm-bd-folder-new" (submit)="createFolder($event, folderName.value, folderParent.value)">
      <label class="visually-hidden" for="bm-new-folder">{{ t('folders.name') }}</label>
      <input id="bm-new-folder" #folderName type="text" [attr.placeholder]="t('folders.name')" maxlength="200" />
      <label class="visually-hidden" for="bm-folder-parent">{{ t('folders.parent') }}</label>
      <select id="bm-folder-parent" #folderParent>
        <option value="">{{ t('folders.root') }}</option>
        @for (folder of folders(); track folder.id) {
          <option [value]="folder.id">{{ folderPath(folder) }}</option>
        }
      </select>
      <button type="submit" class="bm-button"><bm-icon name="plus" /> {{ t('folders.create') }}</button>
    </form>
    <label class="bm-bd-sort">
      {{ t('boards.sort') }}
      <select #sort (change)="setSort(sort.value)">
        <option value="name">{{ t('boards.sortName') }}</option>
        <option value="oldest">{{ t('boards.sortOldest') }}</option>
        <option value="newest">{{ t('boards.sortNewest') }}</option>
      </select>
    </label>
    <ul class="bm-bd-list" [attr.aria-label]="t('boards.all')">
      @for (row of visibleRows(); track row.key) {
        @if (row.kind === 'folder') {
          <li class="bm-bd-item bm-bd-folder-row" [style.padding-inline-start.rem]="row.level * 1.25">
            <button type="button" class="bm-folder-toggle" [attr.aria-expanded]="!isCollapsed(row.folder.id)"
              [attr.aria-label]="t('folders.toggle', { name: row.folder.name })" (click)="toggleFolder(row.folder.id)">
              <bm-icon name="chevron" [size]="14" />
            </button>
            @if (renamingFolder() === row.folder.id) {
              <form class="bm-bd-rename" (submit)="renameFolder($event, row.folder, folderRenameInput.value)">
                <label class="visually-hidden" [attr.for]="'bm-folder-rename-' + row.folder.id">{{ t('folders.name') }}</label>
                <input #folderRenameInput [id]="'bm-folder-rename-' + row.folder.id" type="text" [value]="row.folder.name"
                  maxlength="200" (keydown.escape)="cancelFolderRename($event)" />
                <button type="submit" class="bm-button bm-primary" [attr.aria-label]="t('common.save')"><bm-icon name="check" /></button>
                <button type="button" class="bm-button" [attr.aria-label]="t('common.cancel')" (click)="cancelFolderRename($event)"><bm-icon name="close" /></button>
              </form>
            } @else {
              <span class="bm-folder-name"><bm-icon name="folder" [size]="16" />{{ row.folder.name }}</span>
            }
            <div class="bm-bd-actions">
              <button type="button" class="bm-button" [attr.aria-label]="t('folders.rename', { name: row.folder.name })"
                (click)="startFolderRename(row.folder)"><bm-icon name="edit" /></button>
              <button type="button" class="bm-button" [attr.aria-label]="t('folders.delete', { name: row.folder.name })"
                (click)="removeFolder(row.folder)"><bm-icon name="trash" /></button>
              <label class="visually-hidden" [attr.for]="'bm-folder-move-' + row.folder.id">{{ t('folders.move', { name: row.folder.name }) }}</label>
              <select class="bm-bd-move" [id]="'bm-folder-move-' + row.folder.id" [value]="row.folder.parentId ?? ''"
                (change)="moveFolder(row.folder, moveFolderSelect.value, moveFolderSelect)" #moveFolderSelect>
                <option value="">{{ t('folders.root') }}</option>
                @for (folder of folders(); track folder.id) {
                  @if (folder.id !== row.folder.id) { <option [value]="folder.id">{{ folderPath(folder) }}</option> }
                }
              </select>
            </div>
          </li>
        } @else {
          <li class="bm-bd-item" [class.current]="row.board.id === store.doc().id"
            [style.padding-inline-start.rem]="row.level * 1.25">
            @if (renaming() === row.board.id) {
              <form class="bm-bd-rename" (submit)="rename($event, row.board, nameInput.value)">
                <label class="visually-hidden" [attr.for]="'bm-rename-' + row.board.id">{{ t('boards.name') }}</label>
                <input #nameInput [id]="'bm-rename-' + row.board.id" type="text" [value]="row.board.name" maxlength="200"
                  (keydown.escape)="cancelRename($event)" (input)="renameError.set(null)" />
                <button type="submit" class="bm-button bm-primary" [attr.aria-label]="t('common.save')" [attr.title]="t('common.save')"><bm-icon name="check" /></button>
                <button type="button" class="bm-button" [attr.aria-label]="t('common.cancel')" [attr.title]="t('common.cancel')" (click)="cancelRename($event)"><bm-icon name="close" /></button>
                @if (renameError(); as err) {
                  <p class="bm-error" role="alert">{{ err }}</p>
                }
              </form>
            } @else {
              <button type="button" class="bm-board-open" (click)="open(row.board)"
                [disabled]="sendMode && row.board.id === store.doc().id"
                [attr.aria-current]="row.board.id === store.doc().id ? 'true' : null">
                <span class="bm-bd-mark" aria-hidden="true">
                  @if (row.board.id === store.doc().id) { <bm-icon name="check" [size]="14" /> }
                </span>
                <span class="bm-bd-text">
                  <span class="bm-board-title">{{ row.board.name }}</span>
                  <span class="bm-muted">{{ editDate(row.board) }}</span>
                </span>
              </button>
              <div class="bm-bd-actions">
                <label class="visually-hidden" [attr.for]="'bm-board-folder-' + row.board.id">{{ t('folders.placeBoard', { name: row.board.name }) }}</label>
                <select class="bm-bd-move" [id]="'bm-board-folder-' + row.board.id" [value]="row.folderId ?? ''"
                  (change)="placeBoard(row.board.id, boardFolderSelect.value, row.folderId, boardFolderSelect)" #boardFolderSelect>
                  <option value="">{{ t('folders.root') }}</option>
                  @for (folder of folders(); track folder.id) { <option [value]="folder.id">{{ folderPath(folder) }}</option> }
                </select>
                <button type="button" class="bm-button" [attr.aria-label]="t('boards.rename', { name: row.board.name })" [attr.title]="t('toolbar.rename')" (click)="startRename(row.board)"><bm-icon name="edit" /></button>
                <button type="button" class="bm-button" [attr.aria-label]="t('boards.duplicate', { name: row.board.name })" [attr.title]="t('cmd.duplicate')" (click)="duplicate(row.board)"><bm-icon name="copy" /></button>
                <button type="button" class="bm-button" [attr.aria-label]="t('boards.delete', { name: row.board.name })" [attr.title]="t('common.delete')" (click)="remove(row.board)"><bm-icon name="trash" /></button>
              </div>
            }
          </li>
        }
      }
    </ul>
    @if (!workspace.account()) {
      <p class="bm-muted bm-cloud-notice">{{ t('auth.notice') }}</p>
    }
    <div class="bm-bd-foot">
      <button type="button" class="bm-button" (click)="saveWorkspace()"><bm-icon name="save" /> {{ t('boards.saveChanges') }}</button>
      <button type="button" class="bm-button" (click)="file('file.save')"><bm-icon name="save" /> {{ t('toolbar.save') }}</button>
      <button type="button" class="bm-button" (click)="file('file.load')"><bm-icon name="load" /> {{ t('toolbar.load') }}</button>
      @if (workspace.account()) {
        <button type="button" class="bm-button" (click)="history()"><bm-icon name="undo" /> {{ t('history.title') }}</button>
      }
  `,
})
export class BoardSwitcher {
  protected readonly t = t;
  protected readonly session = inject(BoardSession);
  protected readonly workspace = inject(WorkspaceSession);
  private readonly watchFolders = effect((onCleanup) => {
    const folders = this.workspace.folders();
    onCleanup(folders.onChange(() => { void this.refreshFolders(); }));
    void this.refreshFolders();
  });
  protected readonly store = inject(EditorStore);
  protected readonly ref = inject(DialogRef);
  private readonly registry = inject(CommandRegistry);
  private readonly dialog = inject(Dialog);
  private readonly toaster = inject(Toaster);
  private readonly data = inject<BoardSwitcherData>(DIALOG_DATA, { optional: true });
  protected readonly sendMode = this.data?.mode === 'send-subtree';
  protected readonly renaming = signal<string | null>(null);
  protected readonly duplicateFailed = signal(false);
  protected readonly createError = signal<string | null>(null);
  protected readonly renameError = signal<string | null>(null);
  protected readonly folderError = signal<string | null>(null);
  protected readonly folders = signal<WorkspaceFolder[]>([]);
  protected readonly renamingFolder = signal<string | null>(null);
  protected readonly collapsedFolders = signal(new Set<string>());
  private readonly placements = signal<Record<string, string | null>>({});
  protected readonly sortBy = signal<'name' | 'oldest' | 'newest'>('name');
  protected readonly visibleRows = computed<BoardTreeRow[]>(() => {
    const collator = new Intl.Collator(language(), { sensitivity: 'base' });
    const sort = this.sortBy();
    const collapsed = this.collapsedFolders();
    const folders = this.folders();
    const placements = this.placements();
    const sortBoards = (boards: BoardSummary[]) => [...boards].sort((a, b) => {
      if (sort !== 'name') {
        if (a.contentEditedAt === undefined && b.contentEditedAt !== undefined) return 1;
        if (a.contentEditedAt !== undefined && b.contentEditedAt === undefined) return -1;
        if (a.contentEditedAt !== undefined && b.contentEditedAt !== undefined) {
          const difference = a.contentEditedAt - b.contentEditedAt;
          if (difference) return sort === 'oldest' ? difference : -difference;
        }
      }
      return collator.compare(a.name, b.name) || a.id.localeCompare(b.id, 'en');
    });
    const byParent = new Map<string | null, WorkspaceFolder[]>();
    for (const folder of folders) byParent.set(folder.parentId, [...(byParent.get(folder.parentId) ?? []), folder]);
    for (const children of byParent.values()) children.sort((a, b) =>
      collator.compare(a.name, b.name) || a.id.localeCompare(b.id, 'en'));
    const boardsByFolder = new Map<string | null, BoardSummary[]>();
    for (const board of this.session.boards()) {
      const folderId = placements[board.id] ?? null;
      boardsByFolder.set(folderId, [...boardsByFolder.get(folderId) ?? [], board]);
    }
    const rows: BoardTreeRow[] = [];
    const appendFolder = (folder: WorkspaceFolder, level: number): void => {
      rows.push({ kind: 'folder', key: `folder:${folder.id}`, level, folder });
      if (collapsed.has(folder.id)) return;
      for (const board of sortBoards(boardsByFolder.get(folder.id) ?? [])) {
        rows.push({ kind: 'board', key: `board:${board.id}`, level: level + 1, board, folderId: folder.id });
      }
      for (const child of byParent.get(folder.id) ?? []) appendFolder(child, level + 1);
    };
    for (const folder of byParent.get(null) ?? []) appendFolder(folder, 0);
    for (const board of sortBoards(boardsByFolder.get(null) ?? [])) {
      rows.push({ kind: 'board', key: `board:${board.id}`, level: 0, board, folderId: null });
    }
    return rows;
  });

  private async refreshFolders(): Promise<void> {
    const store = this.workspace.folders();
    try {
      const [folders, placements] = await Promise.all([store.list(), store.placements()]);
      if (store !== this.workspace.folders()) return;
      this.folders.set(folders);
      this.placements.set(Object.fromEntries(placements.map((placement) => [placement.boardId, placement.folderId])));
      this.folderError.set(null);
    } catch {
      if (store === this.workspace.folders()) this.folderError.set(t('folders.loadFailed'));
    }
  }

  protected isCollapsed(id: string): boolean { return this.collapsedFolders().has(id); }

  protected folderPath(folder: WorkspaceFolder): string {
    const byId = new Map(this.folders().map((entry) => [entry.id, entry]));
    const parts = [folder.name];
    let parentId = folder.parentId;
    const seen = new Set([folder.id]);
    while (parentId !== null && !seen.has(parentId)) {
      seen.add(parentId);
      const parent = byId.get(parentId);
      if (!parent) break;
      parts.unshift(parent.name);
      parentId = parent.parentId;
    }
    return parts.join(' / ');
  }

  protected toggleFolder(id: string): void {
    const collapsed = new Set(this.collapsedFolders());
    if (collapsed.has(id)) collapsed.delete(id);
    else collapsed.add(id);
    this.collapsedFolders.set(collapsed);
  }

  protected setSort(value: string): void {
    if (value === 'name' || value === 'oldest' || value === 'newest') this.sortBy.set(value);
  }

  protected async createFolder(event: Event, name: string, parentId: string): Promise<void> {
    event.preventDefault();
    this.folderError.set(null);
    try {
      await this.workspace.folders().create(name, parentId || null);
      const input = (event.target as HTMLFormElement).querySelector('input');
      if (input) input.value = '';
      await this.refreshFolders();
    } catch { this.folderError.set(t('folders.operationFailed')); }
  }

  protected async renameFolder(event: Event, folder: WorkspaceFolder, name: string): Promise<void> {
    event.preventDefault();
    this.folderError.set(null);
    try {
      await this.workspace.folders().rename(folder.id, name);
      this.renamingFolder.set(null);
      await this.refreshFolders();
    } catch { this.folderError.set(t('folders.operationFailed')); }
  }

  protected startFolderRename(folder: WorkspaceFolder): void {
    this.renamingFolder.set(folder.id);
    setTimeout(() => document.getElementById('bm-folder-rename-' + folder.id)?.focus());
  }

  protected cancelFolderRename(event: Event): void {
    event.stopPropagation();
    this.renamingFolder.set(null);
  }

  protected async moveFolder(folder: WorkspaceFolder, parentId: string, select: HTMLSelectElement): Promise<void> {
    this.folderError.set(null);
    try {
      await this.workspace.folders().move(folder.id, parentId || null);
      await this.refreshFolders();
    } catch {
      select.value = folder.parentId ?? '';
      this.folderError.set(t('folders.operationFailed'));
    }
  }

  protected async placeBoard(boardId: string, folderId: string, previousFolderId: string | null, select: HTMLSelectElement): Promise<void> {
    this.folderError.set(null);
    try {
      await this.workspace.folders().placeBoard(boardId, folderId || null);
      await this.refreshFolders();
    } catch {
      select.value = previousFolderId ?? '';
      this.folderError.set(t('folders.operationFailed'));
    }
  }

  protected async removeFolder(folder: WorkspaceFolder): Promise<void> {
    const subtree = new Set([folder.id]);
    let changed = true;
    while (changed) {
      changed = false;
      for (const candidate of this.folders()) {
        if (candidate.parentId !== null && subtree.has(candidate.parentId) && !subtree.has(candidate.id)) {
          subtree.add(candidate.id);
          changed = true;
        }
      }
    }
    const placements = this.placements();
    const boards = this.session.boards().filter((board) => {
      const parent = placements[board.id];
      return parent !== undefined && parent !== null && subtree.has(parent);
    });
    const ok = await confirmDialog(this.dialog, {
      title: t('folders.deleteTitle'),
      message: t('folders.deleteMessage', {
        name: folder.name,
        folderCount: `${subtree.size} ${t(subtree.size === 1 ? 'folders.folderSingular' : 'folders.folderPlural')}`,
        boardCount: `${boards.length} ${t(boards.length === 1 ? 'folders.boardSingular' : 'folders.boardPlural')}`,
      }),
      confirm: t('folders.deleteConfirm'),
      danger: true,
    });
    if (!ok) return;
    this.folderError.set(null);
    try {
      for (const board of boards) await this.session.remove(board.id);
      await this.workspace.folders().delete(folder.id);
      await this.refreshFolders();
    } catch { this.folderError.set(t('folders.operationFailed')); }
  }

  protected editDate(board: BoardSummary): string {
    if (board.contentEditedAt === undefined) return t('boards.lastEditUnknown');
    const date = new Intl.DateTimeFormat(language(), { dateStyle: 'medium', timeStyle: 'short' }).format(board.contentEditedAt);
    return t('boards.lastEdit', { date });
  }

  protected history(): void {
    this.registry.run('history.open');
  }

  /** Runs a file command while the click still counts as a user gesture (the file picker needs it). */
  protected file(command: 'file.save' | 'file.load'): void {
    this.registry.run(command);
    this.ref.close();
  }

  protected saveWorkspace(): void {
    this.registry.run('workspace.save');
    this.ref.close();
  }

  protected async create(e: Event): Promise<void> {
    e.preventDefault();
    const input = (e.target as HTMLFormElement).querySelector('input')!;
    const r = await this.session.create(input.value);
    if (!r.ok) {
      this.createError.set(t('boards.nameTaken', { name: r.name }));
      return;
    }
    this.ref.close();
  }

  protected async open(b: BoardSummary): Promise<void> {
    if (this.sendMode && this.data) {
      await this.sendSubtree(b);
      return;
    }
    await this.session.open(b.id);
    this.ref.close();
  }

  /** Confirm, then move the root subtree (with attachments) to the picked board. */
  private async sendSubtree(b: BoardSummary): Promise<void> {
    const rootId = this.data!.rootId;
    const doc = this.store.doc();
    if (!doc.nodes[rootId] || doc.nodes[rootId].parentId) return;
    const count = 1 + descendantsOf(doc, rootId).length;
    const ok = await confirmDialog(this.dialog, {
      title: t('send.title'),
      message: t('send.message', { node: this.store.label(rootId), count, board: b.name }),
      confirm: t('send.confirm'),
      danger: true,
    });
    if (!ok) return;
    try {
      const r = await this.session.moveSubtreeToBoard(rootId, b.id);
      if (r) {
        this.toaster.show(t('toast.sentToBoard', { node: this.store.label(rootId), board: b.name, count: r.moved }), 'info');
        this.ref.close();
      }
    } catch (err) {
      if (err instanceof AttachmentPolicyError) {
        this.toaster.show(t('error.attachTooLarge', { name: b.name }), 'error');
      } else {
        this.toaster.show(t('send.failed'), 'error');
      }
    }
  }

  protected startRename(b: BoardSummary): void {
    this.renaming.set(b.id);
    setTimeout(() => document.getElementById('bm-rename-' + b.id)?.focus());
  }

  protected cancelRename(e: Event): void {
    e.stopPropagation();
    this.renaming.set(null);
  }

  protected async rename(e: Event, b: BoardSummary, name: string): Promise<void> {
    e.preventDefault();
    const r = await this.session.rename(b.id, name);
    if (!r.ok) {
      this.renameError.set(t('boards.nameTaken', { name: r.name }));
      return;
    }
    this.renameError.set(null);
    this.renaming.set(null);
  }

  protected async duplicate(b: BoardSummary): Promise<void> {
    this.duplicateFailed.set(false);
    try { await this.session.duplicate(b.id); }
    catch { this.duplicateFailed.set(true); }
  }

  protected async remove(b: BoardSummary): Promise<void> {
    const ok = await confirmDialog(this.dialog, {
      title: t('boards.deleteTitle'),
      message: t('boards.deleteMessage', { name: b.name }),
      confirm: t('common.delete'),
      danger: true,
    });
    if (ok) await this.session.remove(b.id);
  }
}
