import { ComponentFixture, TestBed } from '@angular/core/testing';
import { HttpClientTestingModule } from '@angular/common/http/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { ActivatedRoute } from '@angular/router';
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
        'downloadFolder',
        'downloadUrl',
      ],
    );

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
});
