import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { DIALOG_DATA, Dialog, DialogRef } from '@angular/cdk/dialog';
import { CdkMenu, CdkMenuItem, CdkMenuItemCheckbox, CdkMenuItemRadio, CdkMenuTrigger } from '@angular/cdk/menu';
import { ColorKey, PALETTE_MORE, PALETTE_VIVID, Shape } from '../core/model';
import { CommandRegistry } from '../editor/commands';
import { EditorStore } from '../editor/editor-store';
import { MessageKey, colorName, t } from '../i18n';
import { BoardRepository } from '../persistence/board-repository';
import { BoardSession } from '../persistence/board-session';
import { BoardReferenceDialog } from './board-reference-dialog';
import { Icon } from './icon';

@Component({
  selector: 'bm-reparent-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'bm-dialog bm-panel' },
  template: `
    <h2 id="bm-reparent-title">{{ t('reparent.title') }}</h2>
    <label for="bm-reparent-target">{{ t('reparent.parent') }}</label>
    <select id="bm-reparent-target" cdkFocusInitial [value]="target()" (change)="choose($event)">
      <option value="">{{ t('reparent.choose') }}</option>
      @for (node of nodes(); track node.id) {
        <option [value]="node.id">{{ store.label(node.id) }}</option>
      }
    </select>
    @if (error()) {
      <p class="bm-error" role="alert">{{ t(error()!) }}</p>
    }
    <div class="bm-dialog-actions">
      <button type="button" class="bm-button" (click)="ref.close()">{{ t('common.cancel') }}</button>
      <button type="button" class="bm-button bm-primary" [disabled]="!target()" (click)="attach()">{{ t('reparent.attach') }}</button>
    </div>
  `,
})
export class ReparentDialog {
  protected readonly t = t;
  protected readonly store = inject(EditorStore);
  protected readonly ref = inject(DialogRef);
  private readonly data = inject<{ boardId: string; nodeId: string; repository: BoardRepository }>(DIALOG_DATA);
  private readonly session = inject(BoardSession);
  protected readonly nodes = computed(() => Object.values(this.store.doc().nodes));
  protected readonly target = signal('');
  protected readonly error = signal<MessageKey | null>(null);

  protected choose(event: Event): void {
    this.target.set((event.target as HTMLSelectElement).value);
    this.error.set(null);
  }

  protected attach(): void {
    if (this.session.repository !== this.data.repository || this.store.doc().id !== this.data.boardId || !this.store.doc().nodes[this.data.nodeId] ||
        !this.store.doc().nodes[this.target()] || this.store.readOnly()) {
      this.error.set('reparent.unavailable');
      return;
    }
    if (!this.store.reparent(this.data.nodeId, { parentId: this.target() })) {
      this.error.set('reparent.cycle');
      return;
    }
    this.ref.close();
  }
}

@Component({
  selector: 'bm-move-subtree-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'bm-dialog bm-panel' },
  template: `
    <h2 id="bm-move-subtree-title">{{ t('moveSubtree.title') }}</h2>
    <p>{{ t('moveSubtree.confirmation', { node: store.label(data.nodeId) }) }}</p>
    <label for="bm-move-subtree-name">{{ t('boards.newName') }}</label>
    <input id="bm-move-subtree-name" #nameInput type="text" cdkFocusInitial maxlength="200" [value]="store.label(data.nodeId)" />
    @if (error()) {
      <p class="bm-error" role="alert">{{ t(error()!) }}</p>
    }
    <div class="bm-dialog-actions">
      <button type="button" class="bm-button" [disabled]="moving()" (click)="ref.close()">{{ t('common.cancel') }}</button>
      <button type="button" class="bm-button bm-primary" [disabled]="moving() || !nameInput.value.trim()"
        (click)="move(nameInput.value)">{{ moving() ? t('status.saving') : t('moveSubtree.action') }}</button>
    </div>
  `,
})
export class MoveSubtreeDialog {
  protected readonly t = t;
  protected readonly store = inject(EditorStore);
  protected readonly ref = inject(DialogRef);
  protected readonly moving = signal(false);
  protected readonly error = signal<MessageKey | null>(null);
  protected readonly data = inject<{ boardId: string; nodeId: string; repository: BoardRepository }>(DIALOG_DATA);
  private readonly session = inject(BoardSession);

  protected async move(name: string): Promise<void> {
    if (this.moving()) return;
    if (this.session.repository !== this.data.repository || this.store.doc().id !== this.data.boardId ||
        !this.store.doc().nodes[this.data.nodeId]?.parentId || this.store.readOnly()) {
      this.error.set('moveSubtree.unavailable');
      return;
    }
    this.moving.set(true);
    this.error.set(null);
    try {
      await this.session.moveSubtreeToNewBoard(this.data.nodeId, name);
      this.ref.close(true);
    } catch {
      this.error.set('moveSubtree.failed');
    } finally {
      this.moving.set(false);
    }
  }
}

@Component({
  selector: 'bm-context-toolbar',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon, CdkMenu, CdkMenuItem, CdkMenuItemRadio, CdkMenuItemCheckbox, CdkMenuTrigger],
  host: {
    class: 'bm-context-toolbar bm-panel',
    role: 'toolbar',
    '[attr.aria-label]': 't("selection.label")',
    '[hidden]': '!pos()',
  },
  template: `
    @if (pos()) {
      <div class="bm-tb-group" role="group" [attr.aria-label]="t('selection.shape')">
        @for (s of shapes; track s.id) {
          <button
            type="button"
            class="bm-button"
            [attr.aria-label]="t(s.label)"
            [attr.title]="t(s.label)"
            [attr.aria-pressed]="shape() === s.id"
            (click)="store.setShape(s.id)"
          >
            <bm-icon [name]="'shape-' + s.id" />
          </button>
        }
        @if (shapeOwn()) {
          <button type="button" class="bm-button bm-mini" [attr.title]="t('selection.resetShape')" [attr.aria-label]="t('selection.resetShape')" (click)="store.setShape(undefined)">↺</button>
        }
      </div>
      <span class="bm-tb-sep" aria-hidden="true"></span>
      <button type="button" class="bm-button" [attr.aria-label]="t('selection.color')" [attr.title]="t('selection.color')" [cdkMenuTriggerFor]="colorMenu">
        <span class="bm-swatch" [style.--swatch]="color() ? 'var(--c-' + color() + ')' : 'transparent'"></span>
      </button>
      <button
        type="button"
        class="bm-button"
        [attr.aria-label]="t('selection.emoji')"
        [attr.title]="t('selection.emoji')"
        aria-haspopup="dialog"
        [attr.aria-expanded]="store.emojiPicker()"
        (click)="store.emojiPicker.set(!store.emojiPicker())"
      >
        @if (emoji()) {
          <span aria-hidden="true">{{ emoji() }}</span>
        } @else {
          <bm-icon name="emoji" />
        }
      </button>
      <button type="button" class="bm-button" [attr.aria-label]="t('selection.tags')" [attr.title]="t('selection.tags')" [cdkMenuTriggerFor]="tagMenu">
        <bm-icon name="tag" />
      </button>
      <span class="bm-tb-sep" aria-hidden="true"></span>
      @if (single() && canConvert()) {
        <button type="button" class="bm-button" [attr.aria-label]="t('selection.convert')" [attr.title]="t('selection.convert')" (click)="store.convertToChecklist()">
          <bm-icon name="checklist" />
        </button>
      }
      @if (single() && primaryNode()?.kind === 'checklist') {
        <button type="button" class="bm-button" [attr.aria-label]="t('selection.convertText')" [attr.title]="t('selection.convertText')" (click)="store.convertChecklistToText()">
          <bm-icon name="shape-none" />
        </button>
      }
      @if (single()) {
        <button type="button" class="bm-button" [attr.aria-label]="t('references.title')" [attr.title]="t('references.title')" (click)="openReferences()">
          <bm-icon name="link" />
        </button>
        <button type="button" class="bm-button" [attr.aria-label]="t('reparent.title')" [attr.title]="t('reparent.title')" (click)="openReparent()">
          <bm-icon name="connect" />
        </button>
        @if (primaryNode()?.parentId) {
          <button type="button" class="bm-button" [disabled]="store.readOnly()"
            [attr.aria-label]="t('moveSubtree.title')" [attr.title]="t('moveSubtree.title')" (click)="openMoveSubtree()">
            <bm-icon name="boards" />
          </button>
        }
        <button type="button" class="bm-button" [attr.aria-label]="t('selection.notes')" [attr.title]="t('selection.notes')" [attr.aria-pressed]="store.notesOpen()" (click)="store.notesOpen.set(!store.notesOpen())">
          <bm-icon name="notes" />
        </button>
      }
      <button type="button" class="bm-button" [attr.aria-label]="t('selection.delete')" [attr.title]="t('selection.delete')" (click)="store.deleteSelection()">
        <bm-icon name="trash" />
      </button>
    }

    <ng-template #colorMenu>
      <div class="bm-menu bm-panel bm-color-menu" cdkMenu [attr.aria-label]="t('selection.colors')">
        <div class="bm-swatch-grid" role="group" [attr.aria-label]="t('selection.color')">
          @for (c of vivid; track c) {
            <button type="button" class="bm-pal-swatch" cdkMenuItemRadio [cdkMenuItemChecked]="color() === c" [attr.aria-label]="colorName(c)" [style.--swatch]="'var(--c-' + c + ')'" (cdkMenuItemTriggered)="setColor(c)"></button>
          }
        </div>
        <div class="bm-swatch-sep" role="separator"></div>
        <div class="bm-swatch-grid" role="group" [attr.aria-label]="t('selection.color')">
          @for (c of more; track c) {
            <button type="button" class="bm-pal-swatch" cdkMenuItemRadio [cdkMenuItemChecked]="color() === c" [attr.aria-label]="colorName(c)" [style.--swatch]="'var(--c-' + c + ')'" (cdkMenuItemTriggered)="setColor(c)"></button>
          }
        </div>
        <button type="button" class="bm-button" cdkMenuItem (cdkMenuItemTriggered)="setColor(undefined)">
          {{ colorInherited() ? t('selection.inherited') : t('selection.resetInherited') }}
        </button>
      </div>
    </ng-template>
    <ng-template #tagMenu>
      <div class="bm-menu bm-panel" cdkMenu [attr.aria-label]="t('selection.tags')">
        @for (tag of tags(); track tag.id) {
          <button
            type="button"
            class="bm-button"
            cdkMenuItemCheckbox
            [cdkMenuItemChecked]="hasTag(tag.id)"
            (cdkMenuItemTriggered)="store.toggleTag(tag.id)"
          >
            <span class="bm-chip" [style.--chip]="'var(--c-' + tag.color + ')'">{{ tag.name }}</span>
            @if (hasTag(tag.id)) {
              <bm-icon name="check" [size]="14" />
            }
          </button>
        } @empty {
          <p class="bm-menu-note">{{ t('selection.noTags') }}</p>
        }
        <button type="button" class="bm-button" cdkMenuItem (cdkMenuItemTriggered)="registry.run('tags.manage')">{{ t('selection.manageTags') }}</button>
        <button type="button" class="bm-button" cdkMenuItem (cdkMenuItemTriggered)="store.resetTags()">{{ t('selection.resetInherited') }}</button>
      </div>
    </ng-template>
  `,
})
export class ContextToolbar {
  protected readonly t = t;
  protected readonly store = inject(EditorStore);
  protected readonly registry = inject(CommandRegistry);
  private readonly dialog = inject(Dialog);
  private readonly session = inject(BoardSession);
  protected readonly vivid = PALETTE_VIVID;
  protected readonly more = PALETTE_MORE;
  protected readonly shapes: { id: Shape; label: MessageKey }[] = [
    { id: 'none', label: 'shape.none' },
    { id: 'rectangle', label: 'shape.rectangle' },
    { id: 'rounded', label: 'shape.rounded' },
  ];

  protected readonly colorName = colorName;

  private readonly ids = computed(() => this.store.selectedIds());
  private readonly primary = computed(() => this.store.primaryId());
  protected readonly single = computed(() => this.ids().length === 1);
  private readonly primaryStyle = computed(() => {
    const p = this.primary();
    return p ? this.store.styles()[p] : null;
  });
  protected readonly primaryNode = computed(() => {
    const p = this.primary();
    return p ? this.store.doc().nodes[p] : null;
  });
  protected readonly shape = computed(() => this.primaryStyle()?.shape);
  protected readonly shapeOwn = computed(() => this.primaryNode()?.shape !== undefined && !!this.primaryNode()?.parentId);
  protected readonly color = computed(() => this.primaryStyle()?.color);
  protected readonly colorInherited = computed(() => this.primaryNode()?.color === undefined);
  protected readonly emoji = computed(() => this.primaryStyle()?.emoji);
  protected readonly tags = computed(() => Object.values(this.store.doc().tags));
  protected readonly canConvert = computed(() => this.primaryNode()?.kind === 'topic');

  /** Docked at the top of the canvas so it never covers neighbouring nodes. */
  protected readonly pos = computed(() => (this.store.selectionToolbarVisible() ? true : null));

  protected hasTag(tagId: string): boolean {
    const nodes = this.store.doc().nodes;
    return this.ids().every((id) => nodes[id]?.tags?.includes(tagId));
  }

  protected setColor(c: ColorKey | undefined): void {
    this.store.setColor(c);
  }

  protected openReparent(): void {
    const nodeId = this.store.primaryId();
    if (!nodeId) return;
    this.dialog.open(ReparentDialog, {
      data: { boardId: this.store.doc().id, nodeId, repository: this.session.repository },
      ariaLabelledBy: 'bm-reparent-title',
    });
  }

  protected openReferences(): void {
    const nodeId = this.store.primaryId();
    if (!nodeId) return;
    this.dialog.open(BoardReferenceDialog, {
      data: { boardId: this.store.doc().id, nodeId, repository: this.session.repository },
      ariaLabelledBy: 'bm-references-title',
    });
  }

  protected openMoveSubtree(): void {
    const nodeId = this.store.primaryId();
    if (!nodeId || !this.store.doc().nodes[nodeId]?.parentId || this.store.readOnly()) return;
    this.dialog.open(MoveSubtreeDialog, {
      data: { boardId: this.store.doc().id, nodeId, repository: this.session.repository },
      ariaLabelledBy: 'bm-move-subtree-title',
    });
  }
}
