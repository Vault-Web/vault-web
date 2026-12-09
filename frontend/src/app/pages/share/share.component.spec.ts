import {
  ComponentFixture,
  fakeAsync,
  flushMicrotasks,
  TestBed,
} from '@angular/core/testing';
import { HttpClientTestingModule } from '@angular/common/http/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { ActivatedRoute } from '@angular/router';
import {
  HttpErrorResponse,
  HttpEvent,
  HttpEventType,
  HttpHeaders,
  HttpResponse,
} from '@angular/common/http';
import { of, Subject, throwError } from 'rxjs';
import { FolderContentItemDto } from '../../models/dtos/FolderContentItemDto';
import { PublicShareDto } from '../../models/dtos/SecureSendLinkDto';
import { PublicShareService } from '../../services/public-share.service';
import { ShareComponent } from './share.component';

/**
 * The page an external recipient lands on. It has to work with no account and no
 * session: a file link downloads, a folder link browses, and the password — when
 * there is one — rides along on every request the recipient triggers.
 */
describe('ShareComponent', () => {
  let component: ShareComponent;
  let fixture: ComponentFixture<ShareComponent>;
  let shareServiceSpy: jasmine.SpyObj<PublicShareService>;

  const folderShare: PublicShareDto = {
    fileName: 'project',
    sizeBytes: 0,
    expiresAt: '2099-01-01T00:00:00Z',
    passwordProtected: false,
    resourceType: 'FOLDER',
  };

  const fileShare: PublicShareDto = {
    fileName: 'report.pdf',
    sizeBytes: 2048,
    expiresAt: '2099-01-01T00:00:00Z',
    passwordProtected: false,
    resourceType: 'FILE',
  };

  const entries: FolderContentItemDto[] = [
    {
      name: 'images',
      path: 'images',
      directory: true,
      size: 0,
      mimeType: null,
      lastModifiedAt: 1,
    },
    {
      name: 'readme.md',
      path: 'readme.md',
      directory: false,
      size: 12,
      mimeType: null,
      lastModifiedAt: 2,
    },
    {
      name: 'archive.zip',
      path: 'archive.zip',
      directory: false,
      size: 99,
      mimeType: 'application/zip',
      lastModifiedAt: 3,
    },
  ];

  function createComponent(): void {
    fixture = TestBed.createComponent(ShareComponent);
    component = fixture.componentInstance;
  }

  beforeEach(async () => {
    shareServiceSpy = jasmine.createSpyObj<PublicShareService>(
      'PublicShareService',
      [
        'describe',
        'content',
        'download',
        'view',
        'editSnapshot',
        'replaceFile',
        'downloadFolder',
        'downloadUrl',
        'open',
        'upload',
      ],
    );
    shareServiceSpy.open.and.returnValue(of(undefined));

    await TestBed.configureTestingModule({
      imports: [ShareComponent, HttpClientTestingModule, NoopAnimationsModule],
      providers: [
        { provide: PublicShareService, useValue: shareServiceSpy },
        {
          provide: ActivatedRoute,
          useValue: { snapshot: { paramMap: new Map([['token', 'tok']]) } },
        },
      ],
    }).compileComponents();
  });

  it('opens an unprotected folder link straight away', () => {
    shareServiceSpy.describe.and.returnValue(of(folderShare));
    shareServiceSpy.content.and.returnValue(of(entries));
    createComponent();

    component.ngOnInit();

    expect(component.isFolder).toBeTrue();
    expect(component.opened).toBeTrue();
    expect(component.entries.length).toBe(3);
    expect(shareServiceSpy.content).toHaveBeenCalledWith('tok', '', undefined);
    // The visit is logged for the owner, once, even as the guest navigates on.
    component.openFolder('images');
    expect(shareServiceSpy.open).toHaveBeenCalledOnceWith('tok', undefined);
  });

  it('holds a protected folder behind the password and unlocks it by listing', () => {
    shareServiceSpy.describe.and.returnValue(
      of({ ...folderShare, passwordProtected: true }),
    );
    createComponent();
    component.ngOnInit();

    // Nothing is listed before a password has been entered.
    expect(component.opened).toBeFalse();
    expect(shareServiceSpy.content).not.toHaveBeenCalled();

    component.unlockFolder();
    expect(component.passwordError).toBe(
      'Please enter the password for this link.',
    );

    shareServiceSpy.content.and.returnValue(
      throwError(() => ({ status: 401 })),
    );
    component.password = 'wrong';
    component.unlockFolder();
    expect(component.opened).toBeFalse();
    expect(component.passwordError).toBe('That password is not correct.');

    shareServiceSpy.content.and.returnValue(of(entries));
    component.password = 'right';
    component.unlockFolder();
    expect(component.opened).toBeTrue();
    expect(component.passwordError).toBe('');
    expect(shareServiceSpy.content).toHaveBeenCalledWith('tok', '', 'right');
  });

  it('navigates into sub-folders and builds a trail back out', () => {
    shareServiceSpy.describe.and.returnValue(of(folderShare));
    shareServiceSpy.content.and.returnValue(of(entries));
    createComponent();
    component.ngOnInit();

    component.onEntryOpen(entries[0]);

    expect(component.path).toBe('images');
    expect(shareServiceSpy.content).toHaveBeenCalledWith(
      'tok',
      'images',
      undefined,
    );
    expect(component.breadcrumbs.map((crumb) => crumb.label)).toEqual([
      'project',
      'images',
    ]);
  });

  it('previews what it can and downloads what it cannot', () => {
    shareServiceSpy.describe.and.returnValue(of(folderShare));
    shareServiceSpy.content.and.returnValue(of(entries));
    shareServiceSpy.view.and.returnValue(of(new Blob(['# hello'])));
    shareServiceSpy.downloadUrl.and.returnValue('/cloud-api/x');
    createComponent();
    component.ngOnInit();

    // A markdown file previews by the same rules the cloud view uses.
    component.onEntryOpen(entries[1]);
    expect(shareServiceSpy.view).toHaveBeenCalledWith(
      'tok',
      'readme.md',
      undefined,
    );
    expect(component.preview?.kind).toBe('text');

    // A zip can only be taken away, and an unprotected link lets the browser
    // fetch it rather than buffering it as a blob.
    component.closePreview();
    component.onEntryOpen(entries[2]);
    expect(component.preview).toBeNull();
    expect(shareServiceSpy.download).not.toHaveBeenCalled();
    expect(shareServiceSpy.downloadUrl).toHaveBeenCalledWith(
      'tok',
      'archive.zip',
      false,
    );
  });

  it('downloads the folder currently being viewed, not always the root', () => {
    shareServiceSpy.describe.and.returnValue(of(folderShare));
    shareServiceSpy.content.and.returnValue(of(entries));
    shareServiceSpy.downloadUrl.and.returnValue('/cloud-api/x');
    createComponent();
    component.ngOnInit();
    component.openFolder('images');

    component.downloadCurrentFolder();

    expect(shareServiceSpy.downloadUrl).toHaveBeenCalledWith(
      'tok',
      'images',
      true,
    );
    expect(component.archiving).toBeFalse();
  });

  it('leaves a single-file link on its download card', () => {
    shareServiceSpy.describe.and.returnValue(of(fileShare));
    shareServiceSpy.downloadUrl.and.returnValue('/cloud-api/x');
    createComponent();
    component.ngOnInit();

    expect(component.isFolder).toBeFalse();
    expect(shareServiceSpy.content).not.toHaveBeenCalled();

    component.download();

    expect(shareServiceSpy.downloadUrl).toHaveBeenCalledWith('tok', '', false);
  });

  it('previews a password-protected single-file PDF and keeps the download available', () => {
    shareServiceSpy.describe.and.returnValue(
      of({ ...fileShare, passwordProtected: true }),
    );
    shareServiceSpy.view.and.returnValue(
      of(new Blob(['%PDF-1.7'], { type: 'application/pdf' })),
    );
    const { componentInstance } = TestBed.createComponent(ShareComponent);
    componentInstance.ngOnInit();

    componentInstance.previewSharedFile();
    expect(shareServiceSpy.view).not.toHaveBeenCalled();
    expect(componentInstance.passwordError).toContain('enter the password');

    componentInstance.password = 'passphrase';
    componentInstance.previewSharedFile();
    expect(shareServiceSpy.view).toHaveBeenCalledWith('tok', '', 'passphrase');
    expect(componentInstance.preview?.pdfUrl).toBeDefined();
    expect(componentInstance.previewPdfUrl).toMatch(/^blob:/);

    const download = spyOn(componentInstance, 'download');
    componentInstance.downloadPreviewed();
    expect(download).toHaveBeenCalled();
    componentInstance.closePreview();
    expect(componentInstance.previewPdfUrl).toBeNull();
  });

  it('previews a protected PDF when the password is submitted with Enter', () => {
    shareServiceSpy.describe.and.returnValue(
      of({ ...fileShare, passwordProtected: true }),
    );
    shareServiceSpy.view.and.returnValue(
      of(new Blob(['%PDF-1.7'], { type: 'application/pdf' })),
    );
    createComponent();
    fixture.detectChanges();
    component.password = 'right';

    const input: HTMLInputElement =
      fixture.nativeElement.querySelector('#share-password');
    input.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter' }));
    fixture.detectChanges();

    expect(shareServiceSpy.view).toHaveBeenCalledWith('tok', '', 'right');
    expect(shareServiceSpy.download).not.toHaveBeenCalled();
    const link: HTMLAnchorElement = document.querySelector('.share-open-pdf')!;
    expect(link.href).toMatch(/^blob:/);
    expect(link.target).toBe('_blank');
    expect(link.rel).toContain('noopener');
  });

  it('keeps a successful retry open after a rejected password', () => {
    shareServiceSpy.describe.and.returnValue(
      of({ ...fileShare, passwordProtected: true }),
    );
    shareServiceSpy.view.and.returnValues(
      throwError(() => ({ status: 401 })),
      of(new Blob(['%PDF-1.7'], { type: 'application/pdf' })),
    );
    createComponent();
    fixture.detectChanges();

    component.password = 'wrong';
    component.submitSharePassword();
    fixture.detectChanges();
    expect(component.passwordError).toBe('That password is not correct.');

    component.password = 'right';
    component.submitSharePassword();
    fixture.detectChanges();

    expect(component.showPreview).toBeTrue();
    expect(component.previewPdfUrl).toMatch(/^blob:/);
  });

  it('closes the preview when the link expires before download', () => {
    shareServiceSpy.describe.and.returnValue(
      of({ ...fileShare, passwordProtected: true }),
    );
    shareServiceSpy.view.and.returnValue(
      of(new Blob(['%PDF-1.7'], { type: 'application/pdf' })),
    );
    shareServiceSpy.download.and.returnValue(
      throwError(() => ({ status: 404 })),
    );
    createComponent();
    component.ngOnInit();

    component.password = 'right';
    component.previewSharedFile();
    component.downloadPreviewed();

    expect(component.unavailable).toBeTrue();
    expect(component.showPreview).toBeFalse();
    expect(component.previewPdfUrl).toBeNull();
  });

  it('does not embed a non-PDF response in the preview frame', () => {
    shareServiceSpy.describe.and.returnValue(of(fileShare));
    shareServiceSpy.view.and.returnValue(
      of(new Blob(['Unexpected response'], { type: 'text/html' })),
    );
    createComponent();
    component.ngOnInit();

    component.previewSharedFile();

    expect(component.showPreview).toBeTrue();
    expect(component.preview?.pdfUrl).toBeUndefined();
    expect(component.previewError).toContain('download');
  });

  it('announces an undecodable shared image and keeps its download available', async () => {
    const photo = { ...entries[1], name: 'photo.png', path: 'photo.png' };
    shareServiceSpy.describe.and.returnValue(
      of({ ...folderShare, passwordProtected: true }),
    );
    shareServiceSpy.content.and.returnValue(of([photo]));
    shareServiceSpy.view.and.returnValue(
      of(new Blob(['bad image'], { type: 'image/png' })),
    );
    shareServiceSpy.download.and.returnValue(
      throwError(() => ({ status: 500 })),
    );
    const revoke = spyOn(URL, 'revokeObjectURL').and.callThrough();
    createComponent();
    fixture.detectChanges();
    component.password = 'right';
    component.unlockFolder();
    component.onEntryOpen(photo);
    fixture.detectChanges();

    const earlierImage = document.querySelector<HTMLImageElement>(
      '.share-preview-image',
    )!;
    component.onEntryOpen(photo);
    fixture.detectChanges();
    const image = document.querySelector<HTMLImageElement>(
      '.share-preview-image',
    )!;
    expect(image).not.toBe(earlierImage);
    earlierImage.dispatchEvent(new Event('error'));
    expect(component.previewError).toBe('');

    const url = image.src;
    await new Promise<void>((resolve) =>
      image.addEventListener('error', () => resolve(), { once: true }),
    );
    fixture.detectChanges();

    expect(revoke).toHaveBeenCalledWith(url);
    expect(document.querySelector('.share-preview-image')).toBeNull();
    expect(
      document.querySelector('[role="dialog"] [role="alert"]')?.textContent,
    ).toContain('You can download the file instead.');
    const buttons = document.querySelectorAll<HTMLButtonElement>(
      '[role="dialog"] button',
    );
    const download = Array.from(buttons).find(
      (button) => button.textContent?.trim() === 'Download',
    );
    download?.click();
    expect(shareServiceSpy.download).toHaveBeenCalledWith(
      'tok',
      'right',
      photo.path,
    );
  });

  it('cancels a pending preview when the dialog closes', () => {
    const response = new Subject<Blob>();
    shareServiceSpy.describe.and.returnValue(of(fileShare));
    shareServiceSpy.view.and.returnValue(response);
    createComponent();
    component.ngOnInit();

    component.previewSharedFile();
    expect(component.previewLoading).toBeTrue();
    component.closePreview();
    response.next(new Blob(['%PDF-1.7'], { type: 'application/pdf' }));

    expect(component.preview).toBeNull();
    expect(component.previewLoading).toBeFalse();
  });

  it('keeps a protected link on the XHR path, which can carry the password', async () => {
    const { HttpResponse } = await import('@angular/common/http');
    shareServiceSpy.describe.and.returnValue(
      of({ ...folderShare, passwordProtected: true }),
    );
    shareServiceSpy.content.and.returnValue(of(entries));
    shareServiceSpy.downloadFolder.and.returnValue(
      of(new HttpResponse({ body: new Blob(['zip']) })),
    );
    createComponent();
    component.ngOnInit();
    component.password = 'right';
    component.unlockFolder();

    component.downloadCurrentFolder();

    // A plain navigation cannot send the password header, so this one may not
    // take the browser-streaming shortcut.
    expect(shareServiceSpy.downloadUrl).not.toHaveBeenCalled();
    expect(shareServiceSpy.downloadFolder).toHaveBeenCalledWith(
      'tok',
      '',
      'right',
    );
  });

  it('reports a link that disappears while it is open as unavailable', () => {
    shareServiceSpy.describe.and.returnValue(of(folderShare));
    shareServiceSpy.content.and.returnValue(of(entries));
    createComponent();
    component.ngOnInit();

    shareServiceSpy.content.and.returnValue(
      throwError(() => ({ status: 404 })),
    );
    component.openFolder('images');

    expect(component.unavailable).toBeTrue();
    expect(component.share).toBeNull();
  });
  describe('guest permissions', () => {
    function file(name: string, size = 10): File {
      return new File(['x'.repeat(size)], name);
    }

    it('turns an upload-only link into a file request with nothing to browse', () => {
      shareServiceSpy.describe.and.returnValue(
        of({ ...folderShare, mode: 'UPLOAD_ONLY' }),
      );
      createComponent();
      component.ngOnInit();

      expect(component.opened).toBeFalse();
      component.unlockFolder();

      expect(shareServiceSpy.open).toHaveBeenCalledWith('tok', undefined);
      expect(component.opened).toBeTrue();
      expect(component.isUploadOnly).toBeTrue();
      expect(shareServiceSpy.content).not.toHaveBeenCalled();
      expect(component.permissions.map((p) => p.label)).toEqual(['Add files']);
    });

    it('offers no download and only inline previews on a view-only link', () => {
      shareServiceSpy.describe.and.returnValue(
        of({ ...folderShare, mode: 'VIEW_ONLY' }),
      );
      shareServiceSpy.content.and.returnValue(of(entries));
      createComponent();
      component.ngOnInit();
      component.unlockFolder();

      expect(component.canDownload).toBeFalse();
      expect(component.permissions.map((p) => p.label)).toEqual([
        'Browse and preview',
      ]);
      // readme.md is shown inline; a zip can neither be shown nor downloaded.
      expect(component.canOpenEntry(entries[1])).toBeTrue();
      expect(component.canOpenEntry(entries[2])).toBeFalse();
      expect(
        component.canOpenEntry({ ...entries[1], name: 'data.json' }),
      ).toBeFalse();
    });

    it('uploads dropped files one after another and refreshes the folder', () => {
      shareServiceSpy.describe.and.returnValue(
        of({ ...folderShare, mode: 'CONTRIBUTE' }),
      );
      shareServiceSpy.content.and.returnValue(of(entries));
      const first = new Subject<HttpEvent<void>>();
      const second = new Subject<HttpEvent<void>>();
      shareServiceSpy.upload.and.returnValues(
        first.asObservable(),
        second.asObservable(),
      );
      createComponent();
      component.ngOnInit();
      component.unlockFolder();
      shareServiceSpy.content.calls.reset();

      component.queueUploads([file('a.txt'), file('b.txt')]);

      expect(shareServiceSpy.upload).toHaveBeenCalledTimes(1);
      expect(component.uploads.map((u) => u.status)).toEqual([
        'queued',
        'uploading',
      ]);

      first.next({
        type: HttpEventType.UploadProgress,
        loaded: 5,
        total: 10,
      });
      expect(component.uploads[1].progress).toBe(50);
      first.next(new HttpResponse<void>({ status: 204 }));
      first.complete();

      expect(shareServiceSpy.upload).toHaveBeenCalledTimes(2);
      expect(shareServiceSpy.content).toHaveBeenCalledWith(
        'tok',
        '',
        undefined,
      );
      second.next(new HttpResponse<void>({ status: 204 }));
      second.complete();

      expect(component.completedUploads).toBe(2);
      expect(component.uploading).toBeFalse();
    });

    it('rejects empty and oversized files before sending them', () => {
      shareServiceSpy.describe.and.returnValue(
        of({ ...folderShare, mode: 'UPLOAD_ONLY' }),
      );
      createComponent();
      component.ngOnInit();
      component.unlockFolder();

      component.queueUploads([
        file('empty.txt', 0),
        { name: 'huge.bin', size: 26 * 1024 * 1024 } as File,
      ]);

      expect(shareServiceSpy.upload).not.toHaveBeenCalled();
      expect(component.uploads.every((u) => u.status === 'failed')).toBeTrue();
    });

    it('explains a name clash and lets the guest retry', () => {
      shareServiceSpy.describe.and.returnValue(
        of({ ...folderShare, mode: 'UPLOAD_ONLY' }),
      );
      shareServiceSpy.upload.and.returnValue(
        throwError(() => ({ status: 409 })),
      );
      createComponent();
      component.ngOnInit();
      component.unlockFolder();

      component.queueUploads([file('report.pdf')]);
      expect(component.uploads[0].status).toBe('failed');
      expect(component.uploads[0].error).toContain('already exists');

      shareServiceSpy.upload.and.returnValue(
        of(new HttpResponse<void>({ status: 204 })),
      );
      component.retryUpload(component.uploads[0]);
      expect(component.uploads[0].status).toBe('done');
    });

    it('sends the password with every upload of a protected link', () => {
      shareServiceSpy.describe.and.returnValue(
        of({ ...folderShare, mode: 'UPLOAD_ONLY', passwordProtected: true }),
      );
      shareServiceSpy.upload.and.returnValue(
        of(new HttpResponse<void>({ status: 204 })),
      );
      createComponent();
      component.ngOnInit();
      component.password = 'secret';
      component.unlockFolder();

      const picked = file('scan.pdf');
      component.queueUploads([picked]);

      expect(shareServiceSpy.open).toHaveBeenCalledWith('tok', 'secret');
      expect(shareServiceSpy.upload).toHaveBeenCalledWith(
        'tok',
        picked,
        'secret',
      );
    });
  });
  describe('editing a shared folder', () => {
    const allRights = [
      'VIEW',
      'DOWNLOAD',
      'UPLOAD',
      'CREATE_FOLDER',
      'RENAME',
      'REPLACE',
      'DELETE',
    ] as PublicShareDto['permissions'];

    function openEditable(): void {
      shareServiceSpy.describe.and.returnValue(
        of({ ...folderShare, permissions: allRights }),
      );
      shareServiceSpy.content.and.returnValue(of(entries));
      createComponent();
      component.ngOnInit();
      component.unlockFolder();
    }

    it('puts all seven rights in a disclosure that starts closed', () => {
      openEditable();
      fixture.detectChanges();

      const disclosure = fixture.nativeElement.querySelector(
        'details.share-permissions',
      ) as HTMLDetailsElement;
      expect(disclosure.open).toBeFalse();
      expect(disclosure.querySelectorAll('li').length).toBe(7);
      expect(disclosure.textContent).toContain('Move items to Trash');
    });

    it('opens a menu with only the actions that apply to the entry', () => {
      openEditable();
      fixture.detectChanges();

      expect(
        fixture.nativeElement.querySelector(
          'button[aria-label="Actions for readme.md"]',
        ),
      ).not.toBeNull();
      expect(
        component.getEntryActions(entries[0]).map(({ label }) => label),
      ).toEqual(['Rename', 'Move to Trash']);
      expect(
        component.getEntryActions(entries[1]).map(({ label }) => label),
      ).toEqual([
        'Edit text',
        'Download',
        'Rename',
        'Replace file',
        'Move to Trash',
      ]);
    });

    function openEditor(content: Uint8Array<ArrayBuffer>): void {
      const body = new Blob([content]);
      spyOn(body, 'arrayBuffer').and.resolveTo(content.buffer);
      shareServiceSpy.editSnapshot.and.returnValue(
        of(
          new HttpResponse({
            body,
            headers: new HttpHeaders({ ETag: '"current"' }),
          }),
        ),
      );
      component.beginMutation('edit', entries[1]);
      flushMicrotasks();
    }

    it('saves an emptied text file with its snapshot revision', fakeAsync(() => {
      openEditable();
      openEditor(new TextEncoder().encode('Original'));
      expect(component.editText).toBe('Original');
      expect(component.canSubmitMutation).toBeFalse();
      shareServiceSpy.replaceFile.and.returnValue(of(undefined));
      component.editText = '';
      component.submitMutation();

      const [token, path, revision, file] =
        shareServiceSpy.replaceFile.calls.mostRecent().args;
      expect([token, path, revision, file.name, file.size]).toEqual([
        'tok',
        'readme.md',
        '"current"',
        'readme.md',
        0,
      ]);
      expect(component.mutationMessage).toBe('File saved.');
    }));

    it('keeps unsaved text when a concurrent edit wins', fakeAsync(() => {
      openEditable();
      openEditor(new TextEncoder().encode('Original'));
      shareServiceSpy.replaceFile.and.returnValue(
        throwError(() => new HttpErrorResponse({ status: 412 })),
      );
      component.editText = 'My draft';
      component.submitMutation();
      expect(component.editText).toBe('My draft');
      expect(component.canSubmitMutation).toBeFalse();
      expect(component.mutationError).toContain('Copy your draft');

      component.closeMutation();
      expect(component.confirmDiscard).toBeTrue();
      expect(component.mutation).not.toBeNull();
    }));

    it('refuses to open files with invalid UTF-8 bytes', fakeAsync(() => {
      openEditable();
      openEditor(new Uint8Array([0xff, 0x00]));
      expect(component.canSubmitMutation).toBeFalse();
      expect(component.mutationError).toContain('UTF-8');
    }));

    it('only offers download for a read-only link', () => {
      shareServiceSpy.describe.and.returnValue(of(folderShare));
      shareServiceSpy.content.and.returnValue(of(entries));
      createComponent();
      component.ngOnInit();

      expect(component.permissions.map((p) => p.label)).toEqual([
        'Browse and preview',
        'Download',
      ]);
      expect(component.hasEntryActions(entries[0])).toBeFalse();
      expect(
        component.getEntryActions(entries[1]).map(({ label }) => label),
      ).toEqual(['Download']);
    });
  });
});
