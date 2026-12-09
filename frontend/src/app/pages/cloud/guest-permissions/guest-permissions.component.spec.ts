import {
  ALL_GUEST_PERMISSIONS,
  guestAccessLevel,
  guestAccessSummary,
  permissionsForLevel,
} from '../../../models/dtos/SecureSendLinkDto';
import { GuestPermissionsComponent } from './guest-permissions.component';

describe('GuestPermissionsComponent', () => {
  let component: GuestPermissionsComponent;
  let emitted: string[][];

  beforeEach(() => {
    component = new GuestPermissionsComponent();
    emitted = [];
    component.permissionsChange.subscribe((p) => emitted.push(p));
  });

  it('maps the two choices to view rights and to every right', () => {
    expect(permissionsForLevel('VIEW')).toEqual(['VIEW', 'DOWNLOAD']);
    expect(permissionsForLevel('EDIT')).toEqual(ALL_GUEST_PERMISSIONS);
    expect(ALL_GUEST_PERMISSIONS).toContain('DELETE');
  });

  it('recognises the current level regardless of order', () => {
    expect(guestAccessLevel(['DOWNLOAD', 'VIEW'])).toBe('VIEW');
    expect(guestAccessLevel([...ALL_GUEST_PERMISSIONS].reverse())).toBe('EDIT');
    expect(guestAccessLevel(['VIEW', 'UPLOAD'])).toBe('CUSTOM');
  });

  it('adds only the selected permission', () => {
    component.permissions = ['VIEW', 'DOWNLOAD'];
    component.toggle('UPLOAD');

    expect(emitted).toEqual([['VIEW', 'DOWNLOAD', 'UPLOAD']]);
  });

  it('preserves upload access when browsing is switched off', () => {
    component.permissions = ['VIEW', 'DOWNLOAD', 'UPLOAD', 'RENAME'];
    component.toggle('VIEW');

    expect(emitted).toEqual([['UPLOAD']]);
  });

  it('requires browsing before granting actions on existing items', () => {
    component.permissions = ['UPLOAD'];
    component.toggle('DELETE');
    component.toggle('DOWNLOAD');

    expect(component.isDisabled('DELETE')).toBeTrue();
    expect(emitted).toEqual([]);
  });

  it('allows removing but not adding write rights to a link without expiry', () => {
    component.writeBlockedReason = 'never expires';
    component.permissions = ['VIEW', 'UPLOAD'];
    component.toggle('RENAME');
    component.toggle('UPLOAD');

    expect(component.isDisabled('RENAME')).toBeTrue();
    expect(emitted).toEqual([['VIEW']]);
  });

  it('labels older links by what they allow', () => {
    expect(guestAccessSummary({ mode: 'READ_ONLY' }).label).toBe('Can view');
    expect(guestAccessSummary({ mode: 'UPLOAD_ONLY' }).label).toBe(
      'Upload only',
    );
    expect(guestAccessSummary({ permissions: ['VIEW', 'UPLOAD'] })).toEqual(
      jasmine.objectContaining({ label: 'Custom access', writes: true }),
    );
    expect(
      guestAccessSummary({ permissions: ALL_GUEST_PERMISSIONS }).writes,
    ).toBeTrue();
  });
});
