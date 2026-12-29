import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import {
  RnfButton,
  RnfModal,
  RnfModalActions,
  RnfModalTitle,
} from '@rn-forge/ng-tailwind';
import { Plan, PlanItem, Refusal } from '../media/media';
import { changedFields, FieldChange, formatValue, targetLabel } from './diff';

/** What the dry-run dialog is opened with. */
export interface DryRunDialogData {
  title: string;
  plan: Plan;
  notice?: string;
}

/** An item's changed fields, then its file move as a "File" change. */
function itemChanges(item: PlanItem): FieldChange[] {
  const move = item.relocation;
  return [
    ...changedFields(item),
    ...(move ? [{ field: 'File', before: move.from, after: move.to }] : []),
  ];
}

/** The confirm dialog of a dry run: the plan's diff and refusals. Closes with true to apply. */
@Component({
  selector: 'app-dry-run-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RnfButton, RnfModal, RnfModalTitle, RnfModalActions],
  template: `
    <rnf-modal>
      <h2 rnfModalTitle>{{ data.title }}</h2>
      @if (data.notice) {
        <p role="status">{{ data.notice }}</p>
      }
      <p>{{ summary }}</p>
      @if (data.plan.truncated) {
        <p>Showing the first {{ data.plan.items.length }}</p>
      }
      @if (rows.length === 0) {
        <p>Nothing to change</p>
      } @else {
        <table class="apollo-table">
          <thead>
            <tr>
              <th>Item</th>
              <th>Field</th>
              <th>Before</th>
              <th>After</th>
            </tr>
          </thead>
          <tbody>
            @for (row of rows; track $index) {
              <tr>
                <td>{{ row.label }}</td>
                <td>{{ row.change.field }}</td>
                <td>{{ format(row.change.before) }}</td>
                <td>{{ format(row.change.after) }}</td>
              </tr>
            }
          </tbody>
        </table>
      }
      @for (group of groups; track group.code) {
        <section>
          <h3>{{ group.code }}</h3>
          <ul>
            @for (refusal of group.refusals; track $index) {
              <li>{{ line(refusal) }}</li>
            }
          </ul>
        </section>
      }
      <div rnfModalActions class="flex gap-2">
        <button type="button" rnfButton (click)="ref.close(false)">
          {{ rows.length > 0 ? 'Cancel' : 'Close' }}
        </button>
        @if (rows.length > 0) {
          <button
            type="button"
            rnfButton
            variant="primary"
            (click)="ref.close(true)">
            Apply
          </button>
        }
      </div>
    </rnf-modal>
  `,
})
export class DryRunDialog {
  protected readonly data = inject<DryRunDialogData>(DIALOG_DATA);
  protected readonly ref = inject<DialogRef<boolean>>(DialogRef);

  protected readonly changes = this.data.plan.items.filter(
    (item) => itemChanges(item).length > 0,
  );
  protected readonly rows = this.data.plan.items.flatMap((item) =>
    itemChanges(item).map((change) => ({
      label: targetLabel(item.target),
      change,
    })),
  );
  protected readonly groups = this.data.plan.refusals.reduce(
    (groups, refusal) => {
      const group = groups.find((g) => g.code === refusal.code);
      if (group) group.refusals.push(refusal);
      else groups.push({ code: refusal.code, refusals: [refusal] });
      return groups;
    },
    [] as { code: string; refusals: Refusal[] }[],
  );

  /** What the plan changes: staged files are not tracks yet. */
  private readonly noun =
    this.data.plan.noun ??
    (this.data.plan.items[0]?.target.kind === 'inbox' ? 'file' : 'track');

  protected readonly summary =
    (this.data.plan.affected === undefined
      ? `${this.changes.length} changes`
      : `${this.data.plan.affected} ${this.noun}${this.data.plan.affected === 1 ? '' : 's'} will change`) +
    (this.data.plan.refusals.length > 0
      ? ` · ${this.data.plan.refusals.length} refused`
      : '');

  protected readonly format = formatValue;

  /** An annotation's refusal names itself; its target is only a stand-in. */
  protected line({ target, message }: Refusal): string {
    const named =
      target.kind === 'inbox' &&
      target.path === 'Staged file' &&
      /^(Artist|Album): /.test(message);
    return named ? message : `${targetLabel(target)}: ${message}`;
  }
}
