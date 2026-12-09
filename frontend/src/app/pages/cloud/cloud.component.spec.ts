import {
  ComponentFixture,
  TestBed,
  fakeAsync,
  flushMicrotasks,
  tick,
} from '@angular/core/testing';
import { HttpClientTestingModule } from '@angular/common/http/testing';
import { RouterTestingModule } from '@angular/router/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { EMPTY, of, throwError, Subject } from 'rxjs';
import { ConfirmationService } from 'primeng/api';
import { UiToastService } from '../../core/services/ui-toast.service';
import { CloudComponent } from './cloud.component';
import { CloudService } from '../../services/cloud.service';
import { ScanJobDto } from '../../models/dtos/ScanJobDto';
import { SecureSendLinkDto } from '../../models/dtos/SecureSendLinkDto';
import { FolderDto } from '../../models/dtos/FolderDto';
import { FileDto } from '../../models/dtos/FileDto';
import { PageResponseDto } from '../../models/dtos/PageResponseDto';
import { FolderContentItemDto } from '../../models/dtos/FolderContentItemDto';
import { ResourceShareDto } from '../../models/dtos/ResourceShareDto';
import { ResourceShareService } from '../../services/resource-share.service';

describe('CloudComponent folder pagination', () => {
  let component: CloudComponent;
  let cloud: jasmine.SpyObj<CloudService>;
  const folder = (path: string): FolderDto => ({
    path,
    name: path.split('/').pop() || 'root',
    files: [],
    folders: [],
    lastModifiedAt: 0,
  });
  const page = (
    pageNumber: number,
    totalElements = 125,
  ): PageResponseDto<FolderContentItemDto> => ({
    pageNumber,
    totalElements,
    totalPages: Math.ceil(totalElements / 50),
    content: totalElements
      ? [
          {
            name: 'note.txt',
            path: 'docs/note.txt',
            directory: false,
            size: 1,
            mimeType: 'text/plain',
            lastModifiedAt: 0,
          },
        ]
      : [],
  });

  beforeEach(() => {
    cloud = jasmine.createSpyObj<CloudService>('cloud', [
      'getFolderContent',
      'getFolderByPath',
      'getRootFolder',
      'deleteFile',
    ]);
    cloud.getFolderByPath.and.callFake((path) => of(folder('/root/' + path)));
    cloud.getFolderContent.and.callFake((_, index) => of(page(index ?? 0)));
    cloud.deleteFile.and.returnValue(of(folder('/root/docs')));
    component = new CloudComponent(
      cloud,
      {} as ConfirmationService,
      jasmine.createSpyObj<UiToastService>('toast', ['error', 'success']),
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    component.rootPath = '/root';
    component.currentFolder = folder('/root/docs');
    component.loading = false;
  });

  it('requests bounded sorted pages and preserves the page on refresh', () => {
    component.onPageChange({ first: 50, rows: 50 });
    expect(cloud.getFolderContent).toHaveBeenCalledWith(
      'docs',
      1,
      50,
      'name,asc',
      false,
    );
    expect(component.totalItemsInView).toBe(125);
    expect(component.contentFirst).toBe(50);
    component.reloadCurrentFolder();
    expect(cloud.getFolderContent.calls.mostRecent().args[1]).toBe(1);
    component.setSort('name,desc');
    expect(cloud.getFolderContent).toHaveBeenCalledWith(
      'docs',
      0,
      50,
      'name,desc',
      false,
    );
    expect(component.contentFirst).toBe(0);
  });

  it('recovers the last available page after the folder shrinks', () => {
    cloud.getFolderContent.and.callFake((_, index) => of(page(index ?? 0, 51)));
    component.onPageChange({ first: 100, rows: 50 });
    expect(
      cloud.getFolderContent.calls.allArgs().map((args) => args[1]),
    ).toEqual([2, 1]);
    expect(component.contentFirst).toBe(50);
    expect(component.entries.length).toBe(1);
  });

  it('refreshes the same page after deleting a file', () => {
    component.onPageChange({ first: 50, rows: 50 });
    component.deleteFile('/root/docs/note.txt');
    expect(cloud.deleteFile).toHaveBeenCalledWith('docs/note.txt');
    expect(cloud.getFolderContent.calls.mostRecent().args[1]).toBe(1);
    component.navigateToFolder('/root/other');
    expect(cloud.getFolderContent.calls.mostRecent().args[1]).toBe(0);
    expect(component.contentFirst).toBe(0);
  });

  it('ignores stale root metadata after navigating to another folder', () => {
    const root = new Subject<FolderDto>();
    cloud.getRootFolder.and.returnValue(root);
    component.loadRootFolder();
    component.navigateToFolder('/root/new');
    root.next(folder('/obsolete-root'));
    expect(component.rootPath).toBe('/root');
    expect(component.currentFolder?.path).toBe('/root/new');
    expect(cloud.getFolderContent).toHaveBeenCalledTimes(1);
  });

  it('returns to page zero for a now-empty folder', () => {
    cloud.getFolderContent.and.callFake((_, index) => of(page(index ?? 0, 0)));
    component.onPageChange({ first: 50, rows: 50 });
    expect(component.contentFirst).toBe(0);
    expect(component.totalElements).toBe(0);
    expect(component.entries).toEqual([]);
    expect(component.loading).toBeFalse();
  });

  it('ignores stale navigation metadata and errors', () => {
    const old = new Subject<FolderDto>();
    cloud.getFolderByPath.and.returnValues(old, of(folder('/root/new')));
    component.navigateToFolder('/root/old');
    component.navigateToFolder('/root/new');
    old.next(folder('/root/old'));
    old.error(new Error('late error'));
    expect(component.currentFolder?.path).toBe('/root/new');
    expect(component.error).toBeUndefined();
    expect(cloud.getFolderContent).toHaveBeenCalledTimes(1);
  });

  it('clears a previous load error after retrying', () => {
    cloud.getFolderContent.and.returnValues(
      throwError(() => new Error('offline')),
      of(page(1)),
    );
    component.onPageChange({ first: 50, rows: 50 });
    expect(component.error).toBeDefined();
    component.onPageChange({ first: 50, rows: 50 });
    expect(component.error).toBeUndefined();
    expect(component.contentFirst).toBe(50);
  });

  it('rejects external drops while destination metadata is pending', () => {
    const destination = new Subject<FolderDto>();
    cloud.getFolderByPath.and.returnValue(destination);
    const upload = spyOn(component, 'uploadFile');
    const transfer = new DataTransfer();
    transfer.items.add(new File(['hello'], 'upload.txt'));
    const drop = new DragEvent('drop', { dataTransfer: transfer });
    component.navigateToFolder('/root/new');
    component.onExternalDrop(drop);
    expect(upload).not.toHaveBeenCalled();
    destination.next(folder('/root/new'));
    component.onExternalDrop(drop);
    expect(upload).toHaveBeenCalledOnceWith('new', transfer.files[0]);
  });
});

/**
 * Exercises the folder virus-scan state machine end to end with a mocked
 * CloudService and Jasmine's fake clock driving the poll timer.
 */
describe('CloudComponent virus scan', () => {
  let component: CloudComponent;
  let cloudMock: jasmine.SpyObj<CloudService>;

  const runningJob: ScanJobDto = {
    jobId: 'job-1',
    path: '',
    status: 'RUNNING',
    filesScanned: 2,
    infectedCount: 0,
  };

  const noopToast = {
    success: () => {},
    info: () => {},
    warn: () => {},
    error: () => {},
  };

  beforeEach(() => {
    jasmine.clock().install();
    cloudMock = jasmine.createSpyObj<CloudService>('CloudService', [
      'startFolderScan',
      'getScanJob',
    ]);
    component = new CloudComponent(
      cloudMock,
      {} as never,
      noopToast as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    component.rootPath = '/root';
    component.currentFolder = { path: '/root', name: 'root' } as never;
  });

  afterEach(() => jasmine.clock().uninstall());

  it('polls until COMPLETED, then stops and exposes infected findings', () => {
    cloudMock.startFolderScan.and.returnValue(of({ ...runningJob }));
    const stillRunning: ScanJobDto = { ...runningJob, filesScanned: 3 };
    const completed: ScanJobDto = {
      jobId: 'job-1',
      path: '',
      status: 'COMPLETED',
      filesScanned: 3,
      infectedCount: 1,
      findings: [{ path: 'a/evil.exe', verdict: 'INFECTED', detail: 'Eicar' }],
    };
    cloudMock.getScanJob.and.returnValues(of(stillRunning), of(completed));

    component.scanCurrentFolder();
    expect(component.scanning).toBeTrue();
    expect(component.scanJob?.status).toBe('RUNNING');

    jasmine.clock().tick(1200); // first poll -> still running -> reschedule
    expect(component.scanning).toBeTrue();

    jasmine.clock().tick(1200); // second poll -> completed
    expect(component.scanning).toBeFalse();
    expect(component.scanJob?.status).toBe('COMPLETED');
    expect(component.scanInfectedFindings.length).toBe(1);
    expect(component.scanNoThreats).toBeFalse();

    const callsSoFar = cloudMock.getScanJob.calls.count();
    jasmine.clock().tick(6000); // terminal: must not poll again
    expect(cloudMock.getScanJob.calls.count()).toBe(callsSoFar);
  });

  it('detects a disabled scanner (every file errored) with a clear message', () => {
    cloudMock.startFolderScan.and.returnValue(of({ ...runningJob }));
    cloudMock.getScanJob.and.returnValue(
      of({
        jobId: 'job-1',
        path: '',
        status: 'COMPLETED',
        filesScanned: 2,
        infectedCount: 0,
        findings: [
          {
            path: 'a.txt',
            verdict: 'ERROR',
            detail: 'virus scanning is disabled',
          },
          {
            path: 'b.txt',
            verdict: 'ERROR',
            detail: 'virus scanning is disabled',
          },
        ],
      }),
    );

    component.scanCurrentFolder();
    jasmine.clock().tick(1200);

    expect(component.scanScannerUnavailable).toBeTrue();
    expect(component.scanUnavailableMessage).toContain('turned off');
    expect(component.scanNoThreats).toBeFalse();
  });

  it('treats an unreachable scanner as unavailable (no "disabled" detail)', () => {
    cloudMock.startFolderScan.and.returnValue(of({ ...runningJob }));
    cloudMock.getScanJob.and.returnValue(
      of({
        jobId: 'job-1',
        path: '',
        status: 'COMPLETED',
        filesScanned: 1,
        infectedCount: 0,
        findings: [
          { path: 'a.txt', verdict: 'ERROR', detail: 'connection refused' },
        ],
      }),
    );

    component.scanCurrentFolder();
    jasmine.clock().tick(1200);

    expect(component.scanScannerUnavailable).toBeTrue();
    expect(component.scanUnavailableMessage).toContain('unavailable');
  });

  it('reports a clean scan as no threats', () => {
    cloudMock.startFolderScan.and.returnValue(of({ ...runningJob }));
    cloudMock.getScanJob.and.returnValue(
      of({
        jobId: 'job-1',
        path: '',
        status: 'COMPLETED',
        filesScanned: 4,
        infectedCount: 0,
        findings: [],
      }),
    );

    component.scanCurrentFolder();
    jasmine.clock().tick(1200);

    expect(component.scanNoThreats).toBeTrue();
    expect(component.scanScannerUnavailable).toBeFalse();
    expect(component.scanInfectedFindings.length).toBe(0);
  });

  it('surfaces a rate-limit (429) on start and never polls', () => {
    cloudMock.startFolderScan.and.returnValue(
      throwError(() => ({ status: 429 })),
    );

    component.scanCurrentFolder();

    expect(component.scanning).toBeFalse();
    expect(component.scanError).toContain('wait');
    jasmine.clock().tick(6000);
    expect(cloudMock.getScanJob).not.toHaveBeenCalled();
  });

  it('keeps the scan alive when polling is rate limited, and still completes', () => {
    cloudMock.startFolderScan.and.returnValue(of({ ...runningJob }));
    // throttled once, then the backend lets us through again
    cloudMock.getScanJob.and.returnValues(
      throwError(() => ({ status: 429 })),
      of({ ...runningJob, status: 'COMPLETED', findings: [] }),
    );

    component.scanCurrentFolder();
    jasmine.clock().tick(1200); // first poll -> 429

    expect(component.scanning).toBeTrue();
    expect(component.scanError).toBeUndefined();

    jasmine.clock().tick(5000); // backoff elapses -> poll succeeds
    expect(component.scanning).toBeFalse();
    expect(component.scanError).toBeUndefined();
    expect(component.scanJob?.status).toBe('COMPLETED');
  });

  it('gives up on a persistently rate-limited scan without claiming it failed', () => {
    cloudMock.startFolderScan.and.returnValue(of({ ...runningJob }));
    cloudMock.getScanJob.and.returnValue(throwError(() => ({ status: 429 })));

    component.scanCurrentFolder();
    jasmine.clock().tick(1200); // first poll
    jasmine.clock().tick(5000 * 5); // exhaust the retries

    expect(component.scanning).toBeFalse();
    expect(component.scanError).toContain('may still be running');
    expect(cloudMock.getScanJob).toHaveBeenCalledTimes(6); // initial + 5 retries
  });

  it('handles an expired job (404) during polling', () => {
    cloudMock.startFolderScan.and.returnValue(of({ ...runningJob }));
    cloudMock.getScanJob.and.returnValue(throwError(() => ({ status: 404 })));

    component.scanCurrentFolder();
    jasmine.clock().tick(1200);

    expect(component.scanning).toBeFalse();
    expect(component.scanError).toContain('no longer available');
  });

  it('stops polling once the dialog is closed mid-scan', () => {
    cloudMock.startFolderScan.and.returnValue(of({ ...runningJob }));
    cloudMock.getScanJob.and.returnValue(of({ ...runningJob })); // never terminal

    component.scanCurrentFolder();
    jasmine.clock().tick(1200);
    const calls = cloudMock.getScanJob.calls.count();

    component.onScanDialogHide();
    jasmine.clock().tick(6000);

    expect(cloudMock.getScanJob.calls.count()).toBe(calls);
  });

  it('does not start polling if closed while the start request is in flight', () => {
    const start$ = new Subject<ScanJobDto>();
    cloudMock.startFolderScan.and.returnValue(start$.asObservable());
    cloudMock.getScanJob.and.returnValue(of({ ...runningJob }));

    component.scanCurrentFolder(); // POST in flight
    component.onScanDialogHide(); // user closes before it resolves
    start$.next({ ...runningJob }); // POST resolves late
    start$.complete();
    jasmine.clock().tick(6000);
  });
});

describe('CloudComponent PDF preview', () => {
  let component: CloudComponent;
  let cloudMock: jasmine.SpyObj<CloudService>;
  let toastMock: jasmine.SpyObj<UiToastService>;
  let tab: Window;

  beforeEach(() => {
    cloudMock = jasmine.createSpyObj<CloudService>('CloudService', [
      'createMediaPreview',
      'getFileView',
      'renewMediaPreview',
    ]);
    toastMock = jasmine.createSpyObj<UiToastService>('UiToastService', [
      'error',
    ]);
    component = new CloudComponent(
      cloudMock,
      {} as never,
      toastMock as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    component.rootPath = '/root';
    tab = {
      location: { href: '' },
      closed: false,
      close: jasmine.createSpy('close'),
    } as unknown as Window;
    spyOn(window, 'open').and.returnValue(tab);
  });

  it('opens an authenticated PDF blob when the issued media URL returns 502', fakeAsync(() => {
    const blob = new Blob(['%PDF-1.7'], { type: 'application/pdf' });
    const fallback = new Subject<Blob>();
    const mediaUrl = '/api/media/stream/preview/preview-id';
    cloudMock.createMediaPreview.and.returnValue(
      of({ url: mediaUrl, expiresIn: 30 }),
    );
    const probe = spyOn(window, 'fetch').and.resolveTo(
      new Response(null, { status: 502 }),
    );
    cloudMock.getFileView.and.returnValue(fallback);
    spyOn(URL, 'createObjectURL').and.returnValue('blob:pdf-preview');
    spyOn(URL, 'revokeObjectURL');

    const file = {
      name: 'doc.pdf',
      path: '/root/doc.pdf',
      size: 8,
      mimeType: 'application/pdf',
    };
    component.previewFile(file);
    expect(window.open).toHaveBeenCalledOnceWith('', '_blank');
    expect(component.isOpeningFile(file.path)).toBeTrue();
    component.previewFile(file);
    expect(window.open).toHaveBeenCalledTimes(1);

    expect(cloudMock.createMediaPreview).toHaveBeenCalledOnceWith(
      'doc.pdf',
      true,
    );
    expect(probe).toHaveBeenCalledOnceWith(
      mediaUrl,
      jasmine.objectContaining({ headers: { Range: 'bytes=0-4' } }),
    );
    flushMicrotasks();
    expect(cloudMock.getFileView).toHaveBeenCalledOnceWith('doc.pdf');
    expect(component.isOpeningFile(file.path)).toBeTrue();
    fallback.next(blob);

    expect(component.isOpeningFile(file.path)).toBeFalse();
    expect(tab.location.href).toBe('blob:pdf-preview');
    expect(toastMock.error).not.toHaveBeenCalled();
    Object.defineProperty(tab, 'closed', { value: true });
    tick(30_000);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:pdf-preview');
  }));

  it('keeps native streaming for a healthy PDF range response', fakeAsync(() => {
    const mediaUrl = '/api/media/stream/preview/preview-id';
    cloudMock.createMediaPreview.and.returnValue(
      of({ url: mediaUrl, expiresIn: 30 }),
    );
    spyOn(window, 'fetch').and.resolveTo(
      new Response(null, {
        status: 206,
        headers: { 'Content-Type': 'application/pdf' },
      }),
    );
    component.previewFile({
      name: 'doc.pdf',
      path: '/root/doc.pdf',
      size: 8,
      mimeType: 'application/pdf',
    });
    flushMicrotasks();
    expect(tab.location.href).toBe(mediaUrl);
    expect(cloudMock.getFileView).not.toHaveBeenCalled();
  }));

  it('reports the Cloud view error and closes the preview tab', () => {
    cloudMock.createMediaPreview.and.returnValue(
      throwError(() => new Error('Media unavailable')),
    );
    cloudMock.getFileView.and.returnValue(
      throwError(() => new Error('Cloud view unavailable')),
    );

    component.previewFile({
      name: 'doc.pdf',
      path: '/root/doc.pdf',
      size: 8,
      mimeType: 'application/pdf',
    });

    expect(tab.close).toHaveBeenCalled();
    expect(component.isOpeningFile('/root/doc.pdf')).toBeFalse();
    expect(toastMock.error).toHaveBeenCalledWith(
      'Preview failed',
      'Cloud view unavailable',
    );
  });

  it('renews a native video at the same URL and stops when the tab closes', fakeAsync(() => {
    cloudMock.createMediaPreview.and.returnValue(
      of({
        url: '/api/media/stream/preview/preview-id',
        previewId: 'preview-id',
        expiresIn: 3,
      }),
    );
    cloudMock.renewMediaPreview.and.returnValue(of(void 0));
    component.previewFile({
      name: 'movie.mp4',
      path: '/root/movie.mp4',
      size: 10,
      mimeType: 'video/mp4',
    });

    tick(4_000);
    expect(tab.location.href).toBe('/api/media/stream/preview/preview-id');
    expect(cloudMock.renewMediaPreview).toHaveBeenCalledTimes(4);
    expect(cloudMock.renewMediaPreview).toHaveBeenCalledWith('preview-id');

    Object.defineProperty(tab, 'closed', { value: true });
    tick(2_000);
    expect(cloudMock.renewMediaPreview).toHaveBeenCalledTimes(4);
  }));
});

describe('CloudComponent file opening', () => {
  let component: CloudComponent;
  let cloud: jasmine.SpyObj<CloudService>;
  let shares: jasmine.SpyObj<ResourceShareService>;
  let toast: jasmine.SpyObj<UiToastService>;

  const file = (name: string): FileDto => ({
    name,
    path: '/root/' + name,
    size: 0,
    mimeType: 'text/plain',
  });
  const share: ResourceShareDto = {
    id: 'share-1',
    ownerUsername: 'owner',
    recipientUsername: 'recipient',
    displayName: 'notes.txt',
    relativePath: 'notes.txt',
    resourceType: 'FILE',
    permissions: ['VIEW'],
    createdAt: '2026-01-01T00:00:00Z',
    revoked: false,
  };

  beforeEach(() => {
    cloud = jasmine.createSpyObj<CloudService>('CloudService', [
      'getFileContent',
    ]);
    shares = jasmine.createSpyObj<ResourceShareService>(
      'ResourceShareService',
      ['listReceived', 'listContent', 'viewFile', 'downloadFile'],
    );
    toast = jasmine.createSpyObj<UiToastService>('UiToastService', ['error']);
    component = new CloudComponent(
      cloud,
      {} as never,
      toast,
      {} as never,
      {} as never,
      shares,
      {} as never,
    );
    component.rootPath = '/root';
  });

  it('clears a superseded open without replacing the newer editor', () => {
    const first = new Subject<string>();
    const second = new Subject<string>();
    cloud.getFileContent.and.returnValues(first, second);

    component.editFile(file('first.txt'));
    expect(component.isOpeningFile('/root/first.txt')).toBeTrue();
    expect(component.editingFile).toBeNull();
    component.editFile(file('second.txt'));
    expect(component.isOpeningFile('/root/first.txt')).toBeFalse();
    expect(component.isOpeningFile('/root/second.txt')).toBeTrue();

    second.next('second content');
    first.next('obsolete first content');
    expect(component.isOpeningFile('/root/second.txt')).toBeFalse();
    expect(component.showFileEditor).toBeTrue();
    expect(component.editingFile?.name).toBe('second.txt');
    expect(component.fileContent).toBe('second content');
  });

  it('keeps an existing editor intact when another file fails to open', () => {
    const failed = new Subject<string>();
    cloud.getFileContent.and.returnValues(of('original content'), failed);
    component.editFile(file('original.txt'));
    component.editFile(file('unavailable.txt'));
    failed.error(new Error('Offline'));

    expect(component.isOpeningFile('/root/unavailable.txt')).toBeFalse();
    expect(component.editingFile?.name).toBe('original.txt');
    expect(component.fileContent).toBe('original content');
    expect(toast.error).toHaveBeenCalledOnceWith(
      'Could not open file',
      'Offline',
    );
  });

  it('stays busy on the shared row until a view-only text blob is decoded', fakeAsync(() => {
    const blob = new Blob();
    let completeText!: (value: string) => void;
    spyOn(blob, 'text').and.returnValue(
      new Promise((resolve) => {
        completeText = resolve;
      }),
    );
    shares.listReceived.and.returnValue(
      of([share, { ...share, id: 'other-share' }]),
    );
    shares.viewFile.and.returnValue(of(blob));
    component.enterSharedRoot();
    const entry = component.entries[0];
    component.onEntryOpen(entry);
    component.onEntryOpen(entry);

    expect(shares.viewFile).toHaveBeenCalledOnceWith('share-1', '');
    expect(shares.downloadFile).not.toHaveBeenCalled();
    expect(component.isOpeningFile(entry.path)).toBeTrue();
    expect(component.showFileEditor).toBeFalse();
    completeText('shared content');
    flushMicrotasks();

    expect(component.isOpeningFile(entry.path)).toBeFalse();
    expect(component.showFileEditor).toBeTrue();
    expect(component.fileContent).toBe('shared content');

    component.onEntryOpen(component.entries[1]);
    expect(component.shareCtx?.share.id).toBe('share-1');
    expect(shares.viewFile).toHaveBeenCalledTimes(1);
  }));

  it('tracks a shared folder file opened through its permitted download', () => {
    const response = new Subject<Blob>();
    shares.listReceived.and.returnValue(
      of([
        {
          ...share,
          resourceType: 'FOLDER',
          permissions: ['VIEW', 'DOWNLOAD'],
        },
      ]),
    );
    shares.listContent.and.returnValue(
      of([
        {
          name: 'manual.zip',
          path: 'manual.zip',
          directory: false,
          size: 1,
          mimeType: 'application/zip',
          lastModifiedAt: 0,
        },
      ]),
    );
    shares.downloadFile.and.returnValue(response);
    component.enterSharedRoot();
    component.onEntryOpen(component.entries[0]);
    const entry = component.entries[0];
    component.onEntryOpen(entry);
    component.onEntryOpen(entry);

    expect(shares.downloadFile).toHaveBeenCalledOnceWith(
      'share-1',
      'manual.zip',
    );
    expect(component.isOpeningFile(entry.path)).toBeTrue();
    response.error(new Error('Offline'));
    expect(component.isOpeningFile(entry.path)).toBeFalse();
    expect(toast.error).toHaveBeenCalledOnceWith('Download failed', 'Offline');
  });

  it('views a shared PDF with VIEW permission only', () => {
    const response = new Subject<Blob>();
    shares.listReceived.and.returnValue(
      of([
        {
          ...share,
          resourceType: 'FOLDER',
          permissions: ['VIEW'],
        },
      ]),
    );
    shares.listContent.and.returnValue(
      of([
        {
          name: 'manual.pdf',
          path: 'manual.pdf',
          directory: false,
          size: 1,
          mimeType: 'application/pdf',
          lastModifiedAt: 0,
        },
      ]),
    );
    shares.viewFile.and.returnValue(response);
    const tab = {
      closed: false,
      close: jasmine.createSpy('close'),
    } as unknown as Window;
    spyOn(window, 'open').and.returnValue(tab);
    component.enterSharedRoot();
    component.onEntryOpen(component.entries[0]);
    const entry = component.entries[0];
    component.onEntryOpen(entry);
    component.onEntryOpen(entry);

    expect(shares.downloadFile).not.toHaveBeenCalled();
    expect(shares.viewFile).toHaveBeenCalledOnceWith('share-1', 'manual.pdf');
    expect(component.isOpeningFile(entry.path)).toBeTrue();
    response.error(new Error('Offline'));
    expect(component.isOpeningFile(entry.path)).toBeFalse();
    expect(toast.error).toHaveBeenCalledOnceWith('Preview failed', 'Offline');
  });
});

describe('CloudComponent Unsaved Changes Flow', () => {
  let component: CloudComponent;
  let cloudMock: jasmine.SpyObj<CloudService>;
  let confirmMock: jasmine.SpyObj<ConfirmationService>;
  let toastMock: jasmine.SpyObj<UiToastService>;

  beforeEach(() => {
    cloudMock = jasmine.createSpyObj<CloudService>('CloudService', [
      'getFileContent',
      'uploadFile',
      'renameOrMoveFile',
      'getFolderByPath',
      'getFolderContent',
    ]);
    cloudMock.getFolderByPath.and.returnValue(
      of({ path: '/root', name: 'root', entries: [] } as any),
    );
    cloudMock.getFolderContent.and.returnValue(
      of({ content: [], totalElements: 0, totalPages: 0, pageNumber: 0 }),
    );

    confirmMock = jasmine.createSpyObj<ConfirmationService>(
      'ConfirmationService',
      ['confirm'],
    );
    toastMock = jasmine.createSpyObj<UiToastService>('UiToastService', [
      'success',
      'error',
    ]);

    const sanitizerMock = {
      bypassSecurityTrustHtml: (html: string) => html,
    };

    component = new CloudComponent(
      cloudMock,
      confirmMock,
      toastMock as any,
      {} as any,
      sanitizerMock as any,
      {} as any,
      {} as any,
    );
  });

  it('should track original content and not be dirty initially', () => {
    expect(component.isEditorDirty).toBeFalse();
  });

  it('should not be dirty when file is opened and unchanged', () => {
    component.showFileEditor = true;
    component.originalFileContent = 'hello';
    component.fileContent = 'hello';
    component.originalFileName = 'a.txt';
    component.newFileName = 'a.txt';
    expect(component.isEditorDirty).toBeFalse();
  });

  it('should be dirty when file content is changed', () => {
    component.showFileEditor = true;
    component.originalFileContent = 'hello';
    component.fileContent = 'hello world';
    component.originalFileName = 'a.txt';
    component.newFileName = 'a.txt';
    expect(component.isEditorDirty).toBeTrue();
  });

  it('should be dirty when file name is changed', () => {
    component.showFileEditor = true;
    component.originalFileContent = 'hello';
    component.fileContent = 'hello';
    component.originalFileName = 'a.txt';
    component.newFileName = 'b.txt';
    expect(component.isEditorDirty).toBeTrue();
  });

  it('should show the inline discard choice on requestCloseFileEditor when dirty', () => {
    component.showFileEditor = true;
    component.originalFileContent = 'hello';
    component.fileContent = 'hello world';
    component.originalFileName = 'a.txt';
    component.newFileName = 'a.txt';

    component.requestCloseFileEditor();

    expect(component.confirmDiscardFileEditor).toBeTrue();
    expect(confirmMock.confirm).not.toHaveBeenCalled();
  });

  it('should not prompt user on requestCloseFileEditor when not dirty', () => {
    component.showFileEditor = true;
    component.originalFileContent = 'hello';
    component.fileContent = 'hello';
    component.originalFileName = 'a.txt';
    component.newFileName = 'a.txt';

    component.requestCloseFileEditor();

    expect(confirmMock.confirm).not.toHaveBeenCalled();
    expect(component.showFileEditor).toBeFalse();
  });

  it('should reset state and close editor upon successful save', async () => {
    component.showFileEditor = true;
    component.editingFile = {
      path: '/a.txt',
      name: 'a.txt',
      size: 0,
      mimeType: 'text/plain',
    };
    component.newFileName = 'a.txt';
    component.fileContent = 'hello world';
    component.originalFileContent = 'hello';
    component.originalFileName = 'a.txt';
    component.currentFolder = { path: '/root', name: 'root' } as any;

    cloudMock.uploadFile.and.returnValue(of({} as any));

    await component.saveFile();

    expect(component.showFileEditor).toBeFalse();
    expect(component.isEditorDirty).toBeFalse();
  });

  it('should return false in canDeactivate and prompt user when dirty', async () => {
    component.showFileEditor = true;
    component.originalFileContent = 'hello';
    component.fileContent = 'hello world';
    component.originalFileName = 'a.txt';
    component.newFileName = 'a.txt';

    const result = component.canDeactivate() as Promise<boolean>;
    expect(component.confirmDiscardFileEditor).toBeTrue();
    component.keepEditingFile();
    expect(await result).toBeFalse();
    expect(confirmMock.confirm).not.toHaveBeenCalled();
  });

  it('should return true in canDeactivate and close editor when accepted', async () => {
    component.showFileEditor = true;
    component.originalFileContent = 'hello';
    component.fileContent = 'hello world';
    component.originalFileName = 'a.txt';
    component.newFileName = 'a.txt';

    const result = component.canDeactivate() as Promise<boolean>;
    expect(component.confirmDiscardFileEditor).toBeTrue();
    component.discardFileEditorChanges();
    expect(await result).toBeTrue();
    expect(confirmMock.confirm).not.toHaveBeenCalled();
    expect(component.showFileEditor).toBeFalse();
  });

  describe('Markdown Workspace Mode', () => {
    beforeEach(() => {
      jasmine.clock().install();
    });

    afterEach(() => {
      jasmine.clock().uninstall();
    });

    it('should generate document outline from content headings', () => {
      component.fileContent =
        '# Heading 1\nSome text\n## Heading 2\n### Heading 3';
      component.updateOutline();
      expect(component.outline.length).toBe(3);
      expect(component.outline[0]).toEqual({ text: 'Heading 1', level: 1 });
      expect(component.outline[1]).toEqual({ text: 'Heading 2', level: 2 });
      expect(component.outline[2]).toEqual({ text: 'Heading 3', level: 3 });
    });

    it('should parse wikilinks to anchor tags during preview update', () => {
      component.newFileName = 'doc.md';
      component.fileContent =
        'Check out [[another-doc]] and [[my folder/notes]].';
      component.updatePreview();

      const parsedHtml = component.previewHtml.toString();
      expect(parsedHtml).toContain('data-target="another-doc"');
      expect(parsedHtml).toContain('data-target="my folder/notes"');
    });

    it('should resolve wikilinks correctly if matching file exists', () => {
      component.entries = [
        {
          kind: 'file',
          name: 'target-note.md',
          path: '/root/target-note.md',
          size: 0,
          mimeType: 'text/markdown',
        } as any,
      ];

      const fileRef = component.resolveWikilink('target-note');
      expect(fileRef).not.toBeNull();
      expect(fileRef?.name).toBe('target-note.md');
      expect(fileRef?.path).toBe('/root/target-note.md');

      const missingFileRef = component.resolveWikilink('non-existent');
      expect(missingFileRef).toBeNull();
    });

    it('should handle click on wikilink and open matched file', () => {
      spyOn(component, 'editFile');
      component.entries = [
        {
          kind: 'file',
          name: 'target-note.md',
          path: '/root/target-note.md',
          size: 0,
          mimeType: 'text/markdown',
        } as any,
      ];

      const mockEvent = {
        target: {
          classList: {
            contains: (cls: string) => cls === 'wikilink',
          },
          getAttribute: (attr: string) =>
            attr === 'data-target' ? 'target-note' : null,
        },
        preventDefault: jasmine.createSpy('preventDefault'),
      } as any;

      component.handlePreviewClick(mockEvent);
      expect(mockEvent.preventDefault).toHaveBeenCalled();
      expect(component.editFile).toHaveBeenCalledWith({
        path: '/root/target-note.md',
        name: 'target-note.md',
        size: 0,
        mimeType: '',
      });
    });

    it('toggles the outline collapsed state', () => {
      expect(component.outlineCollapsed).toBeFalse();
      component.toggleOutline();
      expect(component.outlineCollapsed).toBeTrue();
      component.toggleOutline();
      expect(component.outlineCollapsed).toBeFalse();
    });

    it('clamps the split width to usable minimum sizes', () => {
      component.setSplitPercent(5);
      expect(component.splitPercent).toBe(component.minSplitPercent);
      component.setSplitPercent(95);
      expect(component.splitPercent).toBe(component.maxSplitPercent);
      component.setSplitPercent(60);
      expect(component.splitPercent).toBe(60);
    });

    it('adjusts the split with arrow keys', () => {
      component.splitPercent = 50;
      const right = new KeyboardEvent('keydown', { key: 'ArrowRight' });
      component.onSplitKeydown(right);
      expect(component.splitPercent).toBe(55);
      const left = new KeyboardEvent('keydown', { key: 'ArrowLeft' });
      component.onSplitKeydown(left);
      component.onSplitKeydown(left);
      expect(component.splitPercent).toBe(45);
    });

    it('keeps edits and shows an error state when saving fails', async () => {
      component.showFileEditor = true;
      component.editingFile = {
        path: '/root/note.md',
        name: 'note.md',
        size: 0,
        mimeType: '',
      };
      component.newFileName = 'note.md';
      component.originalFileName = 'note.md';
      component.originalFileContent = 'old';
      component.fileContent = 'new';
      component.currentFolder = { path: '/root', name: 'root' } as any;
      cloudMock.uploadFile.and.returnValue(throwError(() => new Error('boom')));

      await component.saveFile();

      expect(component.saveStatus).toBe('error');
      expect(component.showFileEditor).toBeTrue();
      expect(component.fileContent).toBe('new');
      expect(component.originalFileContent).toBe('old');
      expect(component.isEditorDirty).toBeTrue();
    });

    it('returns to unsaved after editing following a failed save', () => {
      component.showFileEditor = true;
      component.newFileName = 'note.md';
      component.originalFileName = 'note.md';
      component.originalFileContent = 'old';
      component.fileContent = 'newer';
      component.saveStatus = 'error';
      component.onContentChange();
      expect(component.saveStatus).toBe('unsaved');
    });

    it('shows saving while the save is in flight and ignores re-entry', async () => {
      component.showFileEditor = true;
      component.newFileName = 'note.md';
      component.originalFileName = 'note.md';
      component.originalFileContent = 'old';
      component.fileContent = 'new';
      component.currentFolder = { path: '/root', name: 'root' } as any;
      const pending = new Subject<any>();
      cloudMock.uploadFile.and.returnValue(pending);

      const first = component.saveFile();
      expect(component.saveStatus).toBe('saving');
      await component.saveFile();
      expect(cloudMock.uploadFile).toHaveBeenCalledTimes(1);

      pending.next({});
      pending.complete();
      await first;
      expect(component.saveStatus).toBe('saved');
    });

    it('keeps later edits unsaved while a previous version is uploading', async () => {
      component.showFileEditor = true;
      component.editingFile = {
        path: '/root/note.md',
        name: 'note.md',
        size: 0,
        mimeType: 'text/markdown',
      };
      component.newFileName = 'note.md';
      component.originalFileName = 'note.md';
      component.originalFileContent = 'old';
      component.fileContent = 'first edit';
      component.currentFolder = { path: '/root', name: 'root' } as any;
      const pending = new Subject<any>();
      cloudMock.uploadFile.and.returnValue(pending);

      const firstSave = component.saveFile();
      component.fileContent = 'second edit';
      component.onContentChange();
      await component.saveFile();

      expect(component.saveStatus).toBe('saving');
      expect(cloudMock.uploadFile).toHaveBeenCalledTimes(1);

      pending.next({});
      pending.complete();
      await firstSave;

      expect(component.showFileEditor).toBeTrue();
      expect(component.fileContent).toBe('second edit');
      expect(component.originalFileContent).toBe('first edit');
      expect(component.saveStatus).toBe('unsaved');
      expect(component.isEditorDirty).toBeTrue();
    });

    it('can retry an upload after a successful rename and failed upload', async () => {
      component.showFileEditor = true;
      component.editingFile = {
        path: '/root/note.md',
        name: 'note.md',
        size: 0,
        mimeType: 'text/markdown',
      };
      component.newFileName = 'renamed.md';
      component.originalFileName = 'note.md';
      component.originalFileContent = 'old';
      component.fileContent = 'new';
      component.currentFolder = { path: '/root', name: 'root' } as any;
      cloudMock.renameOrMoveFile.and.returnValue(of({} as any));
      cloudMock.uploadFile.and.returnValues(
        throwError(() => new Error('upload failed')),
        of({} as any),
      );

      await component.saveFile();
      expect(component.saveStatus).toBe('error');
      expect(component.editingFile?.path).toBe('/root/renamed.md');

      await component.saveFile();
      expect(cloudMock.renameOrMoveFile).toHaveBeenCalledTimes(1);
      expect(component.showFileEditor).toBeFalse();
    });

    it('does not autosave or reload the folder while typing (#300 regression)', () => {
      component.showFileEditor = true;
      component.newFileName = 'note.md';
      component.fileContent = 'new markdown';
      component.originalFileContent = '';
      component.originalFileName = 'note.md';
      component.currentFolder = { path: '/root', name: 'root' } as any;

      component.onContentChange();

      // Dirty state still tracked correctly, with no background save kicked off.
      expect(component.saveStatus).toBe('unsaved');
      expect(component.isEditorDirty).toBeTrue();

      // Well past the old 2s autosave delay — nothing should fire.
      jasmine.clock().tick(5000);

      expect(cloudMock.uploadFile).not.toHaveBeenCalled();
      expect(cloudMock.getFolderByPath).not.toHaveBeenCalled();
      expect(component.saveStatus).toBe('unsaved');
      expect(component.fileContent).toBe('new markdown');
      expect(component.originalFileContent).toBe(''); // unchanged: no autosave wrote it
    });

    it('still updates the local outline and preview while typing, without saving', () => {
      component.showFileEditor = true;
      component.newFileName = 'note.md';
      component.originalFileName = 'note.md';
      component.originalFileContent = '';
      component.fileContent = '# New Heading\nbody text';
      component.currentFolder = { path: '/root', name: 'root' } as any;

      component.onContentChange();

      expect(component.outline).toEqual([{ text: 'New Heading', level: 1 }]);
      expect(component.previewHtml.toString()).toContain('New Heading');
      expect(cloudMock.uploadFile).not.toHaveBeenCalled();
      expect(cloudMock.getFolderByPath).not.toHaveBeenCalled();
    });
  });
});

describe('CloudComponent File Checksum', () => {
  let component: CloudComponent;
  let cloudMock: jasmine.SpyObj<CloudService>;
  let toastMock: { success: jasmine.Spy; error: jasmine.Spy };

  beforeEach(() => {
    cloudMock = jasmine.createSpyObj<CloudService>('CloudService', [
      'getFileChecksum',
    ]);
    toastMock = {
      success: jasmine.createSpy('success'),
      error: jasmine.createSpy('error'),
    };
    component = new CloudComponent(
      cloudMock,
      {} as never,
      toastMock as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    component.rootPath = '/root';
  });

  it('should open dialog and load file checksum successfully', () => {
    const mockChecksum = {
      filePath: 'test.pdf',
      checksum:
        'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
      algorithm: 'SHA-256',
    };
    cloudMock.getFileChecksum.and.returnValue(of(mockChecksum));

    component.openChecksumDialog({
      name: 'test.pdf',
      path: '/root/test.pdf',
    });

    expect(component.showChecksumDialog).toBeTrue();
    expect(component.selectedFileForChecksum?.name).toBe('test.pdf');
    expect(component.checksumLoading).toBeFalse();
    expect(component.checksumResult?.checksum).toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    );
  });

  it('should handle checksum error and invoke toast notification', () => {
    cloudMock.getFileChecksum.and.returnValue(
      throwError(() => new Error('Checksum endpoint failure')),
    );

    component.openChecksumDialog({
      name: 'corrupted.zip',
      path: '/root/corrupted.zip',
    });

    expect(component.checksumLoading).toBeFalse();
    expect(component.checksumError).toContain('Checksum endpoint failure');
    expect(toastMock.error).toHaveBeenCalled();
  });

  it('should evaluate expected hash comparison correctly', () => {
    component.checksumResult = {
      filePath: 'doc.txt',
      checksum: 'A1B2C3D4E5',
      algorithm: 'SHA-256',
    };

    component.expectedHash = '';
    expect(component.hashMatchStatus).toBe('empty');

    component.expectedHash = 'a1b2c3d4e5';
    expect(component.hashMatchStatus).toBe('match');

    component.expectedHash = 'wronghash123';
    expect(component.hashMatchStatus).toBe('mismatch');
  });

  describe('Clipboard Copy functionality', () => {
    let originalClipboard: PropertyDescriptor | undefined;

    beforeEach(() => {
      originalClipboard = Object.getOwnPropertyDescriptor(
        navigator,
        'clipboard',
      );
    });

    afterEach(() => {
      if (originalClipboard) {
        Object.defineProperty(navigator, 'clipboard', originalClipboard);
      } else {
        Reflect.deleteProperty(navigator, 'clipboard');
      }
    });

    it('should copy checksum to clipboard and set success toast notification on success', fakeAsync(() => {
      component.checksumResult = {
        filePath: 'doc.txt',
        checksum: '1234567890abcdef',
        algorithm: 'SHA-256',
      };

      const writeTextSpy = jasmine
        .createSpy('writeText')
        .and.returnValue(Promise.resolve());
      Object.defineProperty(navigator, 'clipboard', {
        value: { writeText: writeTextSpy },
        configurable: true,
        writable: true,
      });

      component.copyChecksumToClipboard();
      tick();

      expect(writeTextSpy).toHaveBeenCalledWith('1234567890abcdef');
      expect(component.copiedHashState).toBeTrue();
      expect(toastMock.success).toHaveBeenCalledWith(
        'Checksum Copied',
        jasmine.any(String),
      );
    }));

    it('should handle clipboard writeText failure and show error toast', fakeAsync(() => {
      component.checksumResult = {
        filePath: 'doc.txt',
        checksum: '1234567890abcdef',
        algorithm: 'SHA-256',
      };

      const writeTextSpy = jasmine
        .createSpy('writeText')
        .and.returnValue(Promise.reject('error'));
      Object.defineProperty(navigator, 'clipboard', {
        value: { writeText: writeTextSpy },
        configurable: true,
        writable: true,
      });

      component.copyChecksumToClipboard();
      tick();

      expect(writeTextSpy).toHaveBeenCalledWith('1234567890abcdef');
      expect(component.copiedHashState).toBeFalse();
      expect(toastMock.error).toHaveBeenCalledWith(
        'Copy Failed',
        jasmine.any(String),
      );
    }));

    it('should handle unsupported clipboard API and show error toast', () => {
      component.checksumResult = {
        filePath: 'doc.txt',
        checksum: '1234567890abcdef',
        algorithm: 'SHA-256',
      };

      Object.defineProperty(navigator, 'clipboard', {
        value: undefined,
        configurable: true,
        writable: true,
      });

      component.copyChecksumToClipboard();

      expect(component.copiedHashState).toBeFalse();
      expect(toastMock.error).toHaveBeenCalledWith(
        'Copy Failed',
        jasmine.any(String),
      );
    });
  });
});

describe('CloudComponent Secure Send Flow', () => {
  let component: CloudComponent;
  let fixture: ComponentFixture<CloudComponent>;
  let cloudServiceSpy: jasmine.SpyObj<CloudService>;
  let toastSpy: jasmine.SpyObj<UiToastService>;

  beforeEach(async () => {
    cloudServiceSpy = jasmine.createSpyObj('CloudService', [
      'getRootFolder',
      'getFolderByPath',
      'getFolderContent',
      'getStorageQuota',
      'createSecureSendLink',
      'listSecureSendLinks',
      'revokeSecureSendLink',
    ]);

    cloudServiceSpy.getRootFolder.and.returnValue(
      of({ id: 'root', name: 'Root', path: '/' } as any),
    );
    cloudServiceSpy.getFolderContent.and.returnValue(
      of({ content: [], totalElements: 0, totalPages: 0, page: 0 } as any),
    );
    cloudServiceSpy.getStorageQuota.and.returnValue(EMPTY);

    toastSpy = jasmine.createSpyObj('UiToastService', [
      'success',
      'error',
      'info',
      'warn',
    ]);

    await TestBed.configureTestingModule({
      imports: [
        CloudComponent,
        HttpClientTestingModule,
        RouterTestingModule,
        NoopAnimationsModule,
      ],
      providers: [
        { provide: CloudService, useValue: cloudServiceSpy },
        { provide: UiToastService, useValue: toastSpy },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(CloudComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should open create share link dialog for a file', () => {
    component.openCreateShareDialog('/file.txt', 'file.txt');
    expect(component.selectedFileForShare).toEqual({
      path: '/file.txt',
      name: 'file.txt',
    });
    expect(component.showCreateShareDialog).toBeTrue();
    expect(component.shareExpiryMinutes).toBe(1440);
  });

  it('should create a secure send link and open generated URL dialog on success', () => {
    component.selectedFileForShare = { path: '/doc.pdf', name: 'doc.pdf' };
    component.shareExpiryMinutes = 60;
    component.sharePassword = 'pass';

    const mockLink: SecureSendLinkDto = {
      id: 's1',
      filePath: '/doc.pdf',
      fileName: 'doc.pdf',
      shareUrl: 'http://localhost/share/s1',
      expiresAt: '2026-07-21T00:00:00Z',
      createdAt: '2026-07-20T00:00:00Z',
    };

    cloudServiceSpy.createSecureSendLink.and.returnValue(of(mockLink));

    component.submitCreateShareLink();

    expect(cloudServiceSpy.createSecureSendLink).toHaveBeenCalledWith(
      '/doc.pdf',
      60,
      'pass',
      undefined,
      undefined,
    );
    expect(component.createdShareUrl).toBe('http://localhost/share/s1');
    expect(component.showCreateShareDialog).toBeFalse();
    expect(component.showGeneratedLinkDialog).toBeTrue();
    expect(toastSpy.success).toHaveBeenCalledWith(
      'Share link created',
      'Link for "doc.pdf" created successfully.',
    );
  });

  it('should handle rate limit error (HTTP 429) when creating share link', () => {
    component.selectedFileForShare = { path: '/doc.pdf', name: 'doc.pdf' };
    cloudServiceSpy.createSecureSendLink.and.returnValue(
      throwError(() => ({ status: 429, message: 'Too Many Requests' })),
    );

    component.submitCreateShareLink();

    expect(toastSpy.error).toHaveBeenCalledWith(
      'Rate limit reached',
      'Too many share links created. Please wait before trying again.',
    );
  });
});

/**
 * The unsaved-changes guard on the Cloud file editor: every exit path (Cancel,
 * the dialog dismiss, and a full-page leave) must confirm before discarding
 * edits, and a clean editor must close without a prompt.
 */
describe('CloudComponent unsaved-edit guard', () => {
  let component: CloudComponent;
  let confirmMock: jasmine.SpyObj<{ confirm: (config: unknown) => void }>;

  beforeEach(() => {
    confirmMock = jasmine.createSpyObj('ConfirmationService', ['confirm']);
    component = new CloudComponent(
      {} as never,
      confirmMock as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
  });

  // Open the editor on a file whose loaded state is not yet dirty.
  function openEditor(content: string, fileName = 'note.txt'): void {
    component.showFileEditor = true;
    component.newFileName = fileName;
    component.originalFileName = fileName;
    component.fileContent = content;
    component.originalFileContent = content;
  }

  it('closes without asking when the editor has no unsaved edits', () => {
    openEditor('hello');
    component.requestCloseFileEditor();
    expect(confirmMock.confirm).not.toHaveBeenCalled();
    expect(component.showFileEditor).toBeFalse();
  });

  it('keeps the editor open until Discard changes is chosen', () => {
    openEditor('hello');
    component.fileContent = 'hello world'; // dirty

    component.requestCloseFileEditor();
    expect(component.confirmDiscardFileEditor).toBeTrue();
    expect(confirmMock.confirm).not.toHaveBeenCalled();
    expect(component.showFileEditor).toBeTrue(); // stays open until confirmed

    component.discardFileEditorChanges();
    expect(component.showFileEditor).toBeFalse();
    expect(component.confirmDiscardFileEditor).toBeFalse();
    expect(component.fileContent).toBe(''); // editor state fully reset
  });

  it('keeps unsaved edits when Keep editing is chosen', () => {
    openEditor('hello');
    component.fileContent = 'hello world';

    component.requestCloseFileEditor();
    component.keepEditingFile();

    expect(component.confirmDiscardFileEditor).toBeFalse();
    expect(component.showFileEditor).toBeTrue();
    expect(component.fileContent).toBe('hello world');
  });

  it('asks before discarding when only the file name changed', () => {
    openEditor('hello', 'old.txt');
    component.newFileName = 'new.txt';

    component.requestCloseFileEditor();

    expect(component.confirmDiscardFileEditor).toBeTrue();
    expect(component.showFileEditor).toBeTrue();
  });

  it('reverses a dialog dismiss and confirms when there are unsaved edits', () => {
    openEditor('hello');
    component.fileContent = 'changed';
    component.showFileEditor = false; // the dismiss already flipped visible off

    component.onFileEditorHide();

    expect(component.showFileEditor).toBeTrue(); // reopened
    expect(component.confirmDiscardFileEditor).toBeTrue();
  });

  it('lets a clean dialog dismiss close with no prompt', () => {
    openEditor('hello');
    component.showFileEditor = false;

    component.onFileEditorHide();

    expect(confirmMock.confirm).not.toHaveBeenCalled();
    expect(component.showFileEditor).toBeFalse();
  });

  it('blocks a full-page leave only while there are unsaved edits', () => {
    openEditor('hello');
    const clean = {
      preventDefault: jasmine.createSpy('preventDefault'),
      returnValue: '',
    } as unknown as BeforeUnloadEvent;
    component.warnBeforeUnload(clean);
    expect(clean.preventDefault).not.toHaveBeenCalled();

    component.fileContent = 'changed';
    const dirty = {
      preventDefault: jasmine.createSpy('preventDefault'),
      returnValue: '',
    } as unknown as BeforeUnloadEvent;
    component.warnBeforeUnload(dirty);
    expect(dirty.preventDefault).toHaveBeenCalled();
  });

  describe('folder download', () => {
    let component: CloudComponent;
    let cloudMock: jasmine.SpyObj<CloudService>;
    let toastMock: jasmine.SpyObj<UiToastService>;

    beforeEach(() => {
      jasmine.clock().uninstall();
      cloudMock = jasmine.createSpyObj<CloudService>('CloudService', [
        'getFolderArchive',
      ]);
      toastMock = jasmine.createSpyObj<UiToastService>('UiToastService', [
        'success',
        'info',
        'warn',
        'error',
      ]);
      component = new CloudComponent(
        cloudMock,
        {} as never,
        toastMock as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
      );
      component.rootPath = '/root';
      component.currentFolder = { path: '/root/sub', name: 'sub' } as never;
    });

    it('downloads the folder as a zip archive and triggers browser download', fakeAsync(() => {
      const mockBlob = new Blob(['zip content'], { type: 'application/zip' });
      cloudMock.getFolderArchive.and.returnValue(of(mockBlob));

      const mockAnchor = document.createElement('a');
      spyOn(mockAnchor, 'click');
      spyOn(document, 'createElement').and.returnValue(mockAnchor);
      spyOn(URL, 'createObjectURL').and.returnValue('blob:mock-url');
      spyOn(URL, 'revokeObjectURL');

      component.downloadFolder('/root/sub', 'sub');

      expect(cloudMock.getFolderArchive).toHaveBeenCalledWith('sub');
      expect(document.createElement).toHaveBeenCalledWith('a');
      expect(mockAnchor.href).toBe('blob:mock-url');
      expect(mockAnchor.download).toBe('sub.zip');
      expect(mockAnchor.click).toHaveBeenCalled();
      expect(document.body.contains(mockAnchor)).toBeFalse();
      tick(60_000);
      expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:mock-url');
      expect(toastMock.info).toHaveBeenCalledWith(
        'Download started',
        '"sub.zip" is downloading.',
      );
    }));

    it('surfaces folder archive backend errors using toast notifications', async () => {
      const mockErrorResponse = {
        error: new Blob([JSON.stringify({ message: 'Rate limit exceeded' })], {
          type: 'application/json',
        }),
      };
      cloudMock.getFolderArchive.and.returnValue(
        throwError(() => mockErrorResponse),
      );
      const notified = new Promise<void>((resolve) => {
        toastMock.error.and.callFake(() => resolve());
      });
      component.downloadFolder('/root/sub', 'sub');
      await notified;
      expect(toastMock.error).toHaveBeenCalledOnceWith(
        'Download failed',
        'Rate limit exceeded',
      );
    });

    it('falls back to generic error message if error blob is not parseable', async () => {
      const mockErrorResponse = {
        error: new Blob(['invalid json'], { type: 'application/json' }),
      };
      cloudMock.getFolderArchive.and.returnValue(
        throwError(() => mockErrorResponse),
      );
      const notified = new Promise<void>((resolve) => {
        toastMock.error.and.callFake(() => resolve());
      });
      component.downloadFolder('/root/sub', 'sub');
      await notified;
      expect(toastMock.error).toHaveBeenCalledOnceWith(
        'Download failed',
        'Request failed. Please try again.',
      );
    });
  });
});

describe('CloudComponent Move to dialog', () => {
  let component: CloudComponent;
  let cloudMock: jasmine.SpyObj<CloudService>;
  let toastMock: jasmine.SpyObj<UiToastService>;
  let reloadSpy: jasmine.Spy;

  /** A table row as the template passes it to openMoveDialog. */
  function entry(kind: 'file' | 'folder', path: string): never {
    return {
      kind,
      name: path.split('/').pop(),
      path,
      sizeLabel: '',
      typeLabel: '',
      lastModifiedAt: 0,
    } as never;
  }

  beforeEach(() => {
    cloudMock = jasmine.createSpyObj<CloudService>('CloudService', [
      'renameOrMoveFile',
      'renameOrMoveFolder',
    ]);
    cloudMock.renameOrMoveFile.and.returnValue(of({} as any));
    cloudMock.renameOrMoveFolder.and.returnValue(of({} as any));

    toastMock = jasmine.createSpyObj<UiToastService>('UiToastService', [
      'success',
      'info',
      'warn',
      'error',
    ]);

    component = new CloudComponent(
      cloudMock,
      {} as any,
      toastMock as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );
    component.rootPath = 'root';
    component.currentFolder = { path: 'root/Docs', name: 'Docs' } as never;
    reloadSpy = spyOn(component, 'reloadCurrentFolder');
  });

  it('canMoveTo refuses the current folder, a moved folder and its subtree', () => {
    component.openMoveDialog([
      entry('file', 'root/Docs/a.txt'),
      entry('folder', 'root/Docs/Sub'),
    ]);

    expect(component.showMoveDialog).toBeTrue();
    expect(component.canMoveTo('root/Docs')).toBeFalse();
    expect(component.canMoveTo('root/Docs/Sub')).toBeFalse();
    expect(component.canMoveTo('root/Docs/Sub/Deep')).toBeFalse();
    expect(component.canMoveTo('root/Other')).toBeTrue();
  });

  it('never offers the "Shared with me" entry as a move item', () => {
    component.openMoveDialog([entry('folder', component.SHARED_ROOT_TOKEN)]);

    expect(component.moveItems).toEqual([]);
    expect(component.showMoveDialog).toBeFalse();
  });

  it('moves a single file, reloads once, clears selection and confirms', async () => {
    const file = entry('file', 'root/Docs/a.txt');
    component.selectedEntries = [file];
    component.openMoveDialog([file]);

    await component.onMoveConfirmed({
      targetPath: 'root/Other',
      existingNames: [],
    });

    expect(cloudMock.renameOrMoveFile).toHaveBeenCalledOnceWith(
      'Docs/a.txt',
      'Other/a.txt',
    );
    expect(cloudMock.renameOrMoveFolder).not.toHaveBeenCalled();
    expect(reloadSpy).toHaveBeenCalledTimes(1);
    expect(component.selectedEntries).toEqual([]);
    expect(component.showMoveDialog).toBeFalse();
    expect(toastMock.success).toHaveBeenCalledWith(
      'Item moved',
      'Moved "a.txt" to Other.',
    );
  });

  it('moves a folder with renameOrMoveFolder', async () => {
    component.openMoveDialog([entry('folder', 'root/Docs/Sub')]);

    await component.onMoveConfirmed({
      targetPath: 'root',
      existingNames: [],
    });

    expect(cloudMock.renameOrMoveFolder).toHaveBeenCalledOnceWith(
      'Docs/Sub',
      'Sub',
    );
    expect(toastMock.success).toHaveBeenCalledWith(
      'Item moved',
      'Moved "Sub" to My files.',
    );
  });

  it('skips a name conflict, moves the rest and names the conflict', async () => {
    component.openMoveDialog([
      entry('file', 'root/Docs/a.txt'),
      entry('file', 'root/Docs/b.txt'),
      entry('folder', 'root/Docs/Sub'),
    ]);

    await component.onMoveConfirmed({
      targetPath: 'root/Other',
      existingNames: ['b.txt'],
    });

    expect(cloudMock.renameOrMoveFile).toHaveBeenCalledOnceWith(
      'Docs/a.txt',
      'Other/a.txt',
    );
    expect(cloudMock.renameOrMoveFolder).toHaveBeenCalledOnceWith(
      'Docs/Sub',
      'Other/Sub',
    );
    expect(reloadSpy).toHaveBeenCalledTimes(1);
    expect(toastMock.warn).toHaveBeenCalledWith(
      'Some items were not moved',
      jasmine.stringContaining('"b.txt" already exists in Other.'),
    );
  });

  it('keeps going after a failed move and reports the error', async () => {
    cloudMock.renameOrMoveFile.and.returnValues(
      throwError(() => ({ error: { message: 'Disk full' } })),
      of({} as any),
    );
    component.openMoveDialog([
      entry('file', 'root/Docs/a.txt'),
      entry('file', 'root/Docs/b.txt'),
    ]);

    await component.onMoveConfirmed({
      targetPath: 'root/Other',
      existingNames: [],
    });

    expect(cloudMock.renameOrMoveFile).toHaveBeenCalledTimes(2);
    expect(reloadSpy).toHaveBeenCalledTimes(1);
    expect(toastMock.warn).toHaveBeenCalledWith(
      'Some items were not moved',
      jasmine.stringContaining('"a.txt": Disk full'),
    );
  });

  it('does not reload when nothing was moved', async () => {
    component.openMoveDialog([entry('file', 'root/Docs/a.txt')]);

    await component.onMoveConfirmed({
      targetPath: 'root/Other',
      existingNames: ['a.txt'],
    });

    expect(cloudMock.renameOrMoveFile).not.toHaveBeenCalled();
    expect(reloadSpy).not.toHaveBeenCalled();
    expect(toastMock.error).toHaveBeenCalledWith(
      'Move failed',
      '"a.txt" already exists in Other.',
    );
  });

  it('moves items one after another, not in parallel', async () => {
    const firstMove = new Subject<any>();
    cloudMock.renameOrMoveFile.and.returnValues(
      firstMove.asObservable(),
      of({} as any),
    );
    component.openMoveDialog([
      entry('file', 'root/Docs/a.txt'),
      entry('file', 'root/Docs/b.txt'),
    ]);

    const done = component.onMoveConfirmed({
      targetPath: 'root/Other',
      existingNames: [],
    });
    await Promise.resolve();

    expect(cloudMock.renameOrMoveFile).toHaveBeenCalledTimes(1);

    firstMove.next({});
    firstMove.complete();
    await done;

    expect(cloudMock.renameOrMoveFile).toHaveBeenCalledTimes(2);
    expect(cloudMock.renameOrMoveFile.calls.argsFor(1)).toEqual([
      'Docs/b.txt',
      'Other/b.txt',
    ]);
  });
  it('drops selected items that sit inside a selected folder', async () => {
    component.openMoveDialog([
      entry('folder', 'root/Docs'),
      entry('file', 'root/Docs/Docs.txt'),
      entry('file', 'root/Docsy.txt'),
    ]);

    expect(component.moveItems.map((item) => item.path)).toEqual([
      'root/Docs',
      'root/Docsy.txt',
    ]);

    await component.onMoveConfirmed({
      targetPath: 'root/Other',
      existingNames: [],
    });

    expect(cloudMock.renameOrMoveFolder).toHaveBeenCalledOnceWith(
      'Docs',
      'Other/Docs',
    );
    expect(cloudMock.renameOrMoveFile).toHaveBeenCalledOnceWith(
      'Docsy.txt',
      'Other/Docsy.txt',
    );
    expect(toastMock.success).toHaveBeenCalledWith(
      'Items moved',
      'Moved 2 items to Other.',
    );
  });

  it("keeps the running move's items when the dialog is reopened mid-move", async () => {
    const firstMove = new Subject<any>();
    cloudMock.renameOrMoveFile.and.returnValue(firstMove.asObservable());
    component.openMoveDialog([entry('file', 'root/Docs/a.txt')]);

    const done = component.onMoveConfirmed({
      targetPath: 'root/Other',
      existingNames: [],
    });
    await Promise.resolve();

    component.openMoveDialog([entry('file', 'root/Docs/b.txt')]);
    expect(component.moveItems.map((item) => item.path)).toEqual([
      'root/Docs/a.txt',
    ]);

    firstMove.next({});
    firstMove.complete();
    await done;

    expect(toastMock.success).toHaveBeenCalledWith(
      'Item moved',
      'Moved "a.txt" to Other.',
    );
  });
});
