import { of, Subject, throwError } from 'rxjs';
import { ResourceShareDto } from '../../../models/dtos/ResourceShareDto';
import {
  GuestShareEvent,
  SecureSendLinkDto,
} from '../../../models/dtos/SecureSendLinkDto';
import { SharedLinksComponent } from './shared-links.component';

/**
 * The page where a user withdraws sharing they handed out. Both kinds are
 * destructive and irreversible, so each one has to pass the confirmation dialog
 * and only touch its own row.
 */
describe('SharedLinksComponent', () => {
  let component: SharedLinksComponent;
  let cloudMock: jasmine.SpyObj<{
    listSecureSendLinks: () => unknown;
    revokeSecureSendLink: (id: string) => unknown;
    reactivateSecureSendLink: (id: string) => unknown;
    getGuestShareActivity: (id: string) => unknown;
  }>;
  let shareMock: jasmine.SpyObj<{
    listOwned: () => unknown;
    revoke: (id: string) => unknown;
  }>;
  let confirmMock: jasmine.SpyObj<{ confirm: (config: unknown) => void }>;
  let toastMock: jasmine.SpyObj<{
    success: (a: string, b: string) => void;
    error: (a: string, b: string) => void;
  }>;

  const link: SecureSendLinkDto = {
    id: 'link1',
    filePath: '/a.txt',
    fileName: 'a.txt',
    expiresAt: '2099-01-01T00:00:00Z',
    createdAt: '2026-07-20T00:00:00Z',
    isRevoked: false,
  };

  const share: ResourceShareDto = {
    id: 'share1',
    ownerUsername: 'alice',
    recipientUsername: 'bob',
    displayName: 'project',
    relativePath: 'project',
    resourceType: 'FOLDER',
    permissions: ['VIEW', 'DOWNLOAD'],
    createdAt: '2026-07-20T00:00:00Z',
    revoked: false,
  };

  /** Answers the next confirmation with "accept", as a user clicking through would. */
  function acceptNextConfirmation(): void {
    confirmMock.confirm.and.callFake((config: unknown) =>
      (config as { accept: () => void }).accept(),
    );
  }

  beforeEach(() => {
    cloudMock = jasmine.createSpyObj('CloudService', [
      'listSecureSendLinks',
      'revokeSecureSendLink',
      'reactivateSecureSendLink',
      'getGuestShareActivity',
    ]);
    shareMock = jasmine.createSpyObj('ResourceShareService', [
      'listOwned',
      'revoke',
    ]);
    confirmMock = jasmine.createSpyObj('ConfirmationService', ['confirm']);
    toastMock = jasmine.createSpyObj('UiToastService', ['success', 'error']);

    cloudMock.listSecureSendLinks.and.returnValue(of([{ ...link }]));
    shareMock.listOwned.and.returnValue(of([{ ...share }]));

    component = new SharedLinksComponent(
      cloudMock as never,
      shareMock as never,
      confirmMock as never,
      toastMock as never,
      {} as never,
    );
  });

  it('loads both kinds of sharing on init', () => {
    component.ngOnInit();

    expect(component.sent.length).toBe(1);
    expect(component.links.length).toBe(1);
    expect(component.loading).toBeFalse();
    expect(component.error).toBeUndefined();
  });

  it('reports a failed load instead of showing an empty page', () => {
    cloudMock.listSecureSendLinks.and.returnValue(
      throwError(() => ({ status: 500 })),
    );

    component.ngOnInit();

    expect(component.error).toBe('Error loading shares');
    expect(component.loading).toBeFalse();
  });

  it('revokes a link only after confirmation and marks it revoked', () => {
    component.ngOnInit();
    const loaded = component.links[0];
    cloudMock.revokeSecureSendLink.and.returnValue(of(void 0));

    component.confirmRevokeLink(loaded);
    expect(cloudMock.revokeSecureSendLink).not.toHaveBeenCalled();

    acceptNextConfirmation();
    component.confirmRevokeLink(loaded);

    expect(cloudMock.revokeSecureSendLink).toHaveBeenCalledWith('link1');
    expect(loaded.isRevoked).toBeTrue();
    expect(component.linkStatus(loaded)).toBe('revoked');
    expect(component.isProcessing('link1')).toBeFalse();
    expect(toastMock.success).toHaveBeenCalledWith(
      'Link revoked',
      'The share link for "a.txt" no longer works.',
    );
  });

  it('reactivates a revoked link only after confirmation', () => {
    const revoked = {
      ...link,
      isRevoked: true,
      revokedAt: '2026-07-21T00:00:00Z',
    };
    cloudMock.reactivateSecureSendLink.and.returnValue(of(void 0));

    component.confirmReactivateLink(revoked);
    expect(cloudMock.reactivateSecureSendLink).not.toHaveBeenCalled();

    acceptNextConfirmation();
    component.confirmReactivateLink(revoked);

    expect(cloudMock.reactivateSecureSendLink).toHaveBeenCalledWith('link1');
    expect(revoked.isRevoked).toBeFalse();
    expect(component.linkStatus(revoked)).toBe('active');
    expect(component.isProcessing('link1')).toBeFalse();
    expect(toastMock.success).toHaveBeenCalled();
  });

  it('marks an unbound link for replacement and prevents reactivation', () => {
    const unbound = { ...link, isRevoked: true, requiresNewLink: true };

    expect(component.linkStatus(unbound)).toBe('requires-new-link');
    expect(component.canReactivate(unbound)).toBeFalse();
    component.confirmReactivateLink(unbound);
    expect(cloudMock.reactivateSecureSendLink).not.toHaveBeenCalled();
  });

  it('allows a reactivated never-expiring link to be revoked again', () => {
    const revoked: SecureSendLinkDto = {
      ...link,
      expiresAt: null,
      isRevoked: true,
    };
    cloudMock.reactivateSecureSendLink.and.returnValue(of(void 0));
    cloudMock.revokeSecureSendLink.and.returnValue(of(void 0));
    acceptNextConfirmation();

    component.confirmReactivateLink(revoked);
    expect(component.linkStatus(revoked)).toBe('never-expires');
    expect(component.canRevoke(revoked)).toBeTrue();

    component.confirmRevokeLink(revoked);
    expect(cloudMock.revokeSecureSendLink).toHaveBeenCalledWith('link1');
    expect(revoked.isRevoked).toBeTrue();
  });

  it('keeps a link revoked and shows an error when reactivation fails', () => {
    const revoked = { ...link, isRevoked: true };
    cloudMock.reactivateSecureSendLink.and.returnValue(
      throwError(() => ({ status: 500 })),
    );
    acceptNextConfirmation();

    component.confirmReactivateLink(revoked);

    expect(revoked.isRevoked).toBeTrue();
    expect(component.isProcessing('link1')).toBeFalse();
    expect(toastMock.error).toHaveBeenCalledWith(
      'Reactivation failed',
      'The share link could not be reactivated.',
    );
  });

  it('does not offer reactivation for expired or non-revoked links', () => {
    const expired = {
      ...link,
      isRevoked: true,
      expiresAt: '2020-01-01T00:00:00Z',
    };
    acceptNextConfirmation();

    component.confirmReactivateLink(expired);
    component.confirmReactivateLink({ ...link });

    expect(component.canReactivate(expired)).toBeFalse();
    expect(confirmMock.confirm).not.toHaveBeenCalled();
    expect(cloudMock.reactivateSecureSendLink).not.toHaveBeenCalled();
  });

  it('drops a revoked member share from the list', () => {
    component.ngOnInit();
    shareMock.revoke.and.returnValue(of(void 0));
    acceptNextConfirmation();

    component.confirmRevokeShare(component.sent[0]);

    expect(shareMock.revoke).toHaveBeenCalledWith('share1');
    expect(component.sent).toEqual([]);
    expect(component.isProcessing('share1')).toBeFalse();
  });

  it('keeps the share listed when revoking fails', () => {
    component.ngOnInit();
    shareMock.revoke.and.returnValue(throwError(() => ({ status: 500 })));
    acceptNextConfirmation();

    component.confirmRevokeShare(component.sent[0]);

    expect(component.sent.length).toBe(1);
    expect(component.isProcessing('share1')).toBeFalse();
    expect(toastMock.error).toHaveBeenCalledWith(
      'Revocation failed',
      'Access was not changed.',
    );
  });
  it('shows guest activity for one link and ignores a late answer for another', () => {
    const late = new Subject<GuestShareEvent[]>();
    const events: GuestShareEvent[] = [
      {
        action: 'UPLOADED',
        fileName: 'scan.pdf',
        occurredAt: '2026-12-01T10:00:00Z',
      },
    ];
    cloudMock.getGuestShareActivity.and.returnValues(late, of(events));
    const other = { ...link, id: 'link2', mode: 'UPLOAD_ONLY' as const };

    component.showActivity(link);
    component.showActivity(other);
    late.next([]);

    expect(component.activityLink).toBe(other);
    expect(component.activityEvents).toEqual(events);
    expect(component.activityLoading).toBeFalse();
    expect(component.guestAccessLabel(other)).toBe('Upload only');
    expect(component.guestAccessIcon(other)).toBe('pi-inbox');

    component.closeActivity();
    expect(component.activityLink).toBeNull();
  });

  it('reports activity that cannot be loaded', () => {
    cloudMock.getGuestShareActivity.and.returnValue(
      throwError(() => new Error('down')),
    );

    component.showActivity(link);

    expect(component.activityError).toBeTrue();
    expect(component.activityLoading).toBeFalse();
  });
});
