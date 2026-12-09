import { CommonModule } from '@angular/common';
import { Component, EventEmitter, Input, Output } from '@angular/core';
import {
  GUEST_PERMISSION_OPTIONS,
  GuestPermission,
} from '../../../models/dtos/SecureSendLinkDto';

@Component({
  selector: 'app-guest-permissions',
  standalone: true,
  imports: [CommonModule],
  styleUrl: './guest-permissions.component.scss',
  template: `
    <fieldset *ngFor="let group of groups" class="permissions">
      <legend>{{ group.title }}</legend>
      <div class="permission-list">
        <label
          *ngFor="let option of group.options"
          class="permission"
          [class.permission-disabled]="isDisabled(option.value)"
        >
          <span>{{ option.label }}</span>
          <input
            type="checkbox"
            role="switch"
            [checked]="permissions.includes(option.value)"
            [disabled]="isDisabled(option.value)"
            (change)="toggle(option.value)"
          />
        </label>
      </div>
    </fieldset>

    <p *ngIf="writeBlockedReason; else accessHint" class="permission-note">
      <i class="pi pi-lock" aria-hidden="true"></i>
      {{ writeBlockedReason }}
    </p>
    <ng-template #accessHint>
      <p *ngIf="!permissions.includes('VIEW')" class="permission-note">
        <i class="pi pi-info-circle" aria-hidden="true"></i>
        Enable browsing to grant access to existing files.
      </p>
    </ng-template>
    <p *ngIf="permissions.includes('DELETE')" class="permission-note">
      <i class="pi pi-trash" aria-hidden="true"></i>
      You can restore deleted items from your Trash.
    </p>
  `,
})
export class GuestPermissionsComponent {
  @Input() permissions: GuestPermission[] = [];
  @Input() disabled = false;
  @Input() writeBlockedReason: string | null = null;
  @Output() readonly permissionsChange = new EventEmitter<GuestPermission[]>();

  readonly groups = [
    { title: 'Folder access', options: GUEST_PERMISSION_OPTIONS.slice(0, 2) },
    {
      title: 'Changes guests can make',
      options: GUEST_PERMISSION_OPTIONS.slice(2),
    },
  ];

  isDisabled(permission: GuestPermission): boolean {
    const option = GUEST_PERMISSION_OPTIONS.find(
      ({ value }) => value === permission,
    );
    const isWrite = permission !== 'VIEW' && permission !== 'DOWNLOAD';
    return (
      this.disabled ||
      Boolean(option?.requiresView && !this.permissions.includes('VIEW')) ||
      Boolean(
        isWrite &&
        this.writeBlockedReason &&
        !this.permissions.includes(permission),
      )
    );
  }

  toggle(permission: GuestPermission): void {
    if (this.isDisabled(permission)) return;
    if (!this.permissions.includes(permission)) {
      this.permissionsChange.emit([...this.permissions, permission]);
      return;
    }
    this.permissionsChange.emit(
      this.permissions.filter(
        (current) =>
          current !== permission &&
          (permission !== 'VIEW' || current === 'UPLOAD'),
      ),
    );
  }
}
