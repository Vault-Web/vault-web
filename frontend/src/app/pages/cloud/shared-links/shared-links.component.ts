import { GuestPermissionsComponent } from '../guest-permissions/guest-permissions.component';
import { CommonModule } from '@angular/common';
import { Component, OnInit } from '@angular/core';
import { Router } from '@angular/router';
import { ConfirmationService } from 'primeng/api';
import { ButtonModule } from 'primeng/button';
import { ConfirmDialogModule } from 'primeng/confirmdialog';
import { DialogModule } from 'primeng/dialog';
import { TableModule } from 'primeng/table';
import { TooltipModule } from 'primeng/tooltip';
import { finalize } from 'rxjs';
import { ResourceShareDto } from '../../../models/dtos/ResourceShareDto';
import {
  allowsGuestChanges,
  effectiveGuestPermissions,
  GuestPermission,
  GuestShareEvent,
  SecureSendLinkDto,
  guestAccessSummary,
} from '../../../models/dtos/SecureSendLinkDto';
import { CloudService } from '../../../services/cloud.service';
import { ResourceShareService } from '../../../services/resource-share.service';
import { UiToastService } from '../../../core/services/ui-toast.service';

type ShareView = 'sent' | 'links';

/**
 * Manages sharing the user gives out: files/folders shared with other members
 * (revoke access) and expiring public links (revoke). Receiving and browsing
 * shared content lives in the main cloud view under the "Shared with me" folder,
 * so this page deliberately has no browser of its own.
 */
@Component({
  selector: 'app-shared-links',
  standalone: true,
  imports: [
    GuestPermissionsComponent,
    CommonModule,
    TableModule,
    ButtonModule,
    ConfirmDialogModule,
    DialogModule,
    TooltipModule,
  ],
  providers: [ConfirmationService],
  templateUrl: './shared-links.component.html',
  styleUrls: ['./shared-links.component.scss'],
})
export class SharedLinksComponent implements OnInit {
  view: ShareView = 'sent';

  sent: ResourceShareDto[] = [];
  links: SecureSendLinkDto[] = [];

  activityLink: SecureSendLinkDto | null = null;
  activityEvents: GuestShareEvent[] = [];
  activityLoading = false;
  activityError = false;
  private activityRequest = 0;
  readonly activityLabels = {
    OPENED: 'Opened the link',
    DOWNLOADED: 'Requested a download',
    UPLOADED: 'Added a file',
    FOLDER_CREATED: 'Created a folder',
    RENAMED: 'Renamed an item',
    REPLACED: 'Updated file contents',
    DELETED: 'Moved an item to Trash',
  };
  readonly activityIcons = {
    OPENED: 'pi-eye',
    DOWNLOADED: 'pi-download',
    UPLOADED: 'pi-upload',
    FOLDER_CREATED: 'pi-folder-plus',
    RENAMED: 'pi-pencil',
    REPLACED: 'pi-file-edit',
    DELETED: 'pi-trash',
  };

  guestAccessLabel(link: SecureSendLinkDto): string {
    return guestAccessSummary(link).label;
  }

  guestAccessIcon(link: SecureSendLinkDto): string {
    return guestAccessSummary(link).icon;
  }

  /** Links that let strangers change the folder get a stronger badge. */
  guestCanChange(link: SecureSendLinkDto): boolean {
    return guestAccessSummary(link).writes;
  }

  writeBlockedReason(link: SecureSendLinkDto): string | null {
    return link.expiresAt
      ? null
      : 'Guest changes require a link with an expiry date.';
  }

  editingLink: SecureSendLinkDto | null = null;
  pendingPermissions: GuestPermission[] = [];
  savingPermissions = false;
  permissionsError = '';

  get permissionsNeedExpiry(): boolean {
    return Boolean(
      this.editingLink &&
      !this.editingLink.expiresAt &&
      allowsGuestChanges(this.pendingPermissions),
    );
  }

  editGuestPermissions(link: SecureSendLinkDto): void {
    this.editingLink = link;
    this.pendingPermissions = effectiveGuestPermissions(link);
    this.permissionsError = '';
  }

  saveGuestPermissions(): void {
    const link = this.editingLink;
    if (
      !link ||
      this.savingPermissions ||
      this.permissionsNeedExpiry ||
      !this.pendingPermissions.length
    )
      return;
    const permissions = [...this.pendingPermissions];
    this.savingPermissions = true;
    this.permissionsError = '';
    this.cloudService
      .updateGuestSharePermissions(link.id, permissions)
      .pipe(finalize(() => (this.savingPermissions = false)))
      .subscribe({
        next: () => {
          link.permissions = permissions;
          this.editingLink = null;
          this.toast.success(
            'Guest permissions saved',
            'The existing link now uses these permissions.',
          );
        },
        error: () =>
          (this.permissionsError =
            'Could not save guest permissions. Please try again.'),
      });
  }

  showActivity(link: SecureSendLinkDto): void {
    const request = ++this.activityRequest;
    this.activityLink = link;
    this.activityLoading = true;
    this.activityError = false;
    this.activityEvents = [];
    this.cloudService.getGuestShareActivity(link.id).subscribe({
      next: (events) => {
        if (request !== this.activityRequest) return;
        this.activityEvents = events;
        this.activityLoading = false;
      },
      error: () => {
        if (request !== this.activityRequest) return;
        this.activityError = true;
        this.activityLoading = false;
      },
    });
  }

  closeActivity(): void {
    this.activityRequest++;
    this.activityLink = null;
  }

  loading = true;
  error?: string;
  processingIds = new Set<string>();

  constructor(
    private cloudService: CloudService,
    private shareService: ResourceShareService,
    private confirmationService: ConfirmationService,
    private toast: UiToastService,
    private router: Router,
  ) {}

  ngOnInit(): void {
    this.loadAll();
  }

  loadAll(): void {
    this.loading = true;
    this.error = undefined;
    this.shareService.listOwned().subscribe({
      next: (shares) => (this.sent = shares),
      error: () => (this.error = 'Error loading shares'),
    });
    this.cloudService
      .listSecureSendLinks()
      .pipe(finalize(() => (this.loading = false)))
      .subscribe({
        next: (links) => (this.links = links),
        error: () => (this.error = 'Error loading shares'),
      });
  }

  switchView(view: ShareView): void {
    this.view = view;
    this.closeActivity();
  }

  goToCloud(): void {
    this.router.navigate(['/cloud']);
  }

  isProcessing(id: string): boolean {
    return this.processingIds.has(id);
  }

  permissionLabel(share: ResourceShareDto): string {
    const order = ['VIEW', 'DOWNLOAD', 'EDIT'] as const;
    return order
      .filter((p) => share.permissions.includes(p))
      .map((p) => p.charAt(0) + p.slice(1).toLowerCase())
      .join(', ');
  }

  // --- shares I gave out -----------------------------------------------------

  confirmRevokeShare(share: ResourceShareDto): void {
    this.confirmationService.confirm({
      header: 'Revoke access',
      message: `${share.recipientUsername} will lose access to "${share.displayName}" immediately.`,
      icon: 'pi pi-exclamation-triangle',
      acceptLabel: 'Revoke',
      rejectLabel: 'Cancel',
      acceptButtonStyleClass: 'p-button-danger p-button-sm',
      rejectButtonStyleClass: 'p-button-text p-button-sm',
      accept: () => this.revokeShare(share),
    });
  }

  private revokeShare(share: ResourceShareDto): void {
    this.processingIds.add(share.id);
    this.shareService
      .revoke(share.id)
      .pipe(finalize(() => this.processingIds.delete(share.id)))
      .subscribe({
        next: () => {
          this.sent = this.sent.filter((s) => s.id !== share.id);
          this.toast.success(
            'Access revoked',
            `${share.recipientUsername} can no longer reach "${share.displayName}".`,
          );
        },
        error: () =>
          this.toast.error('Revocation failed', 'Access was not changed.'),
      });
  }

  // --- public links ----------------------------------------------------------

  isExpired(link: SecureSendLinkDto): boolean {
    return (
      link.expiresAt != null && new Date(link.expiresAt).getTime() <= Date.now()
    );
  }

  linkStatus(
    link: SecureSendLinkDto,
  ): 'revoked' | 'expired' | 'active' | 'never-expires' | 'requires-new-link' {
    if (link.requiresNewLink) {
      return 'requires-new-link';
    }
    if (link.isRevoked) {
      return 'revoked';
    }
    if (link.expiresAt == null) {
      return 'never-expires';
    }
    return this.isExpired(link) ? 'expired' : 'active';
  }

  canRevoke(link: SecureSendLinkDto): boolean {
    return !link.requiresNewLink && !link.isRevoked && !this.isExpired(link);
  }

  confirmRevokeLink(link: SecureSendLinkDto): void {
    if (this.isProcessing(link.id) || !this.canRevoke(link)) return;
    this.confirmationService.confirm({
      header: 'Revoke share link',
      message: `Anyone holding the link to "${link.fileName}" will lose access immediately. You can reactivate it later unless it expires or is deleted.`,
      icon: 'pi pi-exclamation-triangle',
      acceptLabel: 'Revoke',
      rejectLabel: 'Cancel',
      acceptButtonStyleClass: 'p-button-danger p-button-sm',
      rejectButtonStyleClass: 'p-button-text p-button-sm',
      accept: () => this.revokeLink(link),
    });
  }

  private revokeLink(link: SecureSendLinkDto): void {
    if (this.isProcessing(link.id) || !this.canRevoke(link)) return;
    this.processingIds.add(link.id);
    this.cloudService
      .revokeSecureSendLink(link.id)
      .pipe(finalize(() => this.processingIds.delete(link.id)))
      .subscribe({
        next: () => {
          link.isRevoked = true;
          link.revokedAt = new Date().toISOString();
          this.toast.success(
            'Link revoked',
            `The share link for "${link.fileName}" no longer works.`,
          );
        },
        error: () =>
          this.toast.error(
            'Revocation failed',
            'The share link could not be revoked.',
          ),
      });
  }

  canReactivate(link: SecureSendLinkDto): boolean {
    return (
      !link.requiresNewLink && Boolean(link.isRevoked) && !this.isExpired(link)
    );
  }

  confirmReactivateLink(link: SecureSendLinkDto): void {
    if (this.isProcessing(link.id) || !this.canReactivate(link)) {
      return;
    }
    this.confirmationService.confirm({
      header: 'Reactivate share link',
      message: `Anyone who still has the old link to "${link.fileName}" will regain access immediately.`,
      icon: 'pi pi-exclamation-triangle',
      acceptLabel: 'Reactivate',
      rejectLabel: 'Cancel',
      acceptButtonStyleClass: 'p-button-sm',
      rejectButtonStyleClass: 'p-button-text p-button-sm',
      accept: () => this.reactivateLink(link),
    });
  }

  private reactivateLink(link: SecureSendLinkDto): void {
    if (this.isProcessing(link.id) || !this.canReactivate(link)) return;
    this.processingIds.add(link.id);
    this.cloudService
      .reactivateSecureSendLink(link.id)
      .pipe(finalize(() => this.processingIds.delete(link.id)))
      .subscribe({
        next: () => {
          link.isRevoked = false;
          link.revokedAt = null;
          this.toast.success(
            'Link reactivated',
            `The share link for "${link.fileName}" works again.`,
          );
        },
        error: () =>
          this.toast.error(
            'Reactivation failed',
            'The share link could not be reactivated.',
          ),
      });
  }

  confirmDeleteLink(link: SecureSendLinkDto): void {
    this.confirmationService.confirm({
      header: 'Delete share link',
      message: `This permanently removes the link to "${link.fileName}" from your list. This cannot be undone.`,
      icon: 'pi pi-exclamation-triangle',
      acceptLabel: 'Delete',
      rejectLabel: 'Cancel',
      acceptButtonStyleClass: 'p-button-danger p-button-sm',
      rejectButtonStyleClass: 'p-button-text p-button-sm',
      accept: () => this.deleteLink(link),
    });
  }

  private deleteLink(link: SecureSendLinkDto): void {
    this.processingIds.add(link.id);
    this.cloudService
      .deleteSecureSendLink(link.id)
      .pipe(finalize(() => this.processingIds.delete(link.id)))
      .subscribe({
        next: () => {
          this.links = this.links.filter((l) => l.id !== link.id);
          if (this.activityLink?.id === link.id) this.closeActivity();
          this.toast.success(
            'Link deleted',
            `The share link for "${link.fileName}" has been removed.`,
          );
        },
        error: () =>
          this.toast.error(
            'Delete failed',
            'The share link could not be deleted.',
          ),
      });
  }
}
