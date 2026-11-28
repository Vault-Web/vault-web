import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
  TestRequest,
} from '@angular/common/http/testing';
import {
  ComponentFixture,
  fakeAsync,
  TestBed,
  tick,
} from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { environment } from '../../../environments/environment';
import {
  REQUIRE_ACTIVE_SESSION,
  SKIP_GLOBAL_ERROR_PAGE,
} from '../../core/interceptors/token.interceptor';
import { UiToastService } from '../../core/services/ui-toast.service';
import { ResourceShareService } from '../../services/resource-share.service';
import { UserService } from '../../services/user.service';
import { CloudComponent } from './cloud.component';

describe('Cloud storage quota', () => {
  const baseUrl = environment.cloudServiceApiUrl;
  const quotaUrl = baseUrl + '/folders/quota';
  const folder = { path: '/root', name: 'Root', files: [], folders: [] };
  let fixture: ComponentFixture<CloudComponent>;
  let component: CloudComponent;
  let http: HttpTestingController;
  let toast: jasmine.SpyObj<UiToastService>;

  beforeEach(() => {
    toast = jasmine.createSpyObj('UiToastService', ['success', 'error']);
    TestBed.configureTestingModule({
      imports: [CloudComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideNoopAnimations(),
        provideRouter([]),
        { provide: UiToastService, useValue: toast },
        { provide: UserService, useValue: { getAllUsers: () => of([]) } },
        {
          provide: ResourceShareService,
          useValue: { listOwned: () => of([]), listReceived: () => of([]) },
        },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(CloudComponent);
    component = fixture.componentInstance;
  });

  afterEach(() => http.verify());

  function request(method: string, endpoint: string): TestRequest {
    return http.expectOne({ method, url: baseUrl + endpoint });
  }

  function flushFolder(endpoint: string, target = folder): void {
    http.expectOne((req) => req.url === baseUrl + endpoint).flush(target);
    http
      .expectOne((req) => req.url === baseUrl + '/folders/content')
      .flush({
        pageNumber: 0,
        content: [],
        totalPages: 0,
        totalElements: 0,
      });
  }

  function start(): TestRequest {
    fixture.detectChanges();
    flushFolder('/folders');
    tick(150);
    return request('GET', '/folders/quota');
  }

  function storageText(): string | null {
    fixture.detectChanges();
    const usage = fixture.nativeElement.querySelector(
      '.cloud-headline [aria-live="polite"]',
    ) as HTMLElement | null;
    return usage?.textContent?.trim() ?? null;
  }

  function meter(): HTMLMeterElement | null {
    return fixture.nativeElement.querySelector('.cloud-headline meter');
  }

  function upload(name: string): TestRequest {
    component.uploadFile('/', new File(['content'], name));
    return http.expectOne((req) => req.url === baseUrl + '/files/upload');
  }

  it('renders usage in own storage, with a named meter and exact byte bounds', fakeAsync(() => {
    const req = start();
    expect(req.request.context.get(REQUIRE_ACTIVE_SESSION)).toBeTrue();
    expect(req.request.context.get(SKIP_GLOBAL_ERROR_PAGE)).toBeTrue();
    req.flush({ usedBytes: 125_000, quotaBytes: 1_048_576 });

    expect(storageText()).toBe('125 KB of 1.05 MB used');
    expect(meter()?.getAttribute('aria-label')).toBe('Cloud storage');
    expect(meter()?.getAttribute('aria-valuetext')).toBe(
      '125 KB of 1.05 MB used',
    );
    expect(meter()?.value).toBe(125_000);
    expect(meter()?.max).toBe(1_048_576);

    component.enterSharedRoot();
    expect(storageText()).toBeNull();
    expect(meter()).toBeNull();
    component.exitSharedMode();
    flushFolder('/folders');
    tick(150);
    request('GET', '/folders/quota').flush({
      usedBytes: 126_000,
      quotaBytes: 1_048_576,
    });
    expect(storageText()).toBe('126 KB of 1.05 MB used');
  }));

  it('distinguishes zero capacity from unlimited storage', fakeAsync(() => {
    start().flush({ usedBytes: 0, quotaBytes: 0 });
    expect(storageText()).toBe('0 Bytes of 0 Bytes used');
    expect(meter()).toBeNull();

    component.reloadCurrentFolder();
    flushFolder('/folders/path');
    tick(150);
    request('GET', '/folders/quota').flush({
      usedBytes: 500,
      quotaBytes: null,
    });
    expect(storageText()).toBe('500 Bytes used · No storage limit');
    expect(meter()).toBeNull();
  }));

  it('keeps old backends usable when the quota route is absent', fakeAsync(() => {
    start().flush(null, { status: 404, statusText: 'Not Found' });
    upload('legacy.txt').flush(folder);
    flushFolder('/folders/path');
    tick(150);

    http.expectNone(quotaUrl);
    expect(storageText()).toBeNull();
    expect(toast.success).toHaveBeenCalledWith(
      'Upload complete',
      '"legacy.txt" uploaded successfully.',
    );
    expect(toast.error).not.toHaveBeenCalled();
  }));

  it('batches completed uploads and supersedes a pending response after deletion', fakeAsync(() => {
    const initial = start();
    upload('a.txt').flush(folder);
    flushFolder('/folders/path');
    expect(initial.cancelled).toBeTrue();
    tick(100);
    upload('b.txt').flush(folder);
    flushFolder('/folders/path');
    tick(50);
    http.expectNone(quotaUrl);
    tick(100);
    request('GET', '/folders/quota').flush({ usedBytes: 14, quotaBytes: 100 });
    expect(storageText()).toBe('14 Bytes of 100 Bytes used');

    component.deleteFile('/root/a.txt');
    http
      .expectOne(
        (req) => req.method === 'DELETE' && req.url === baseUrl + '/files',
      )
      .flush(folder);
    flushFolder('/folders/path');
    tick(150);
    const afterFileDelete = request('GET', '/folders/quota');

    component.deleteFolder('/root/docs');
    http
      .expectOne(
        (req) => req.method === 'DELETE' && req.url === baseUrl + '/folders',
      )
      .flush(folder);
    flushFolder('/folders/path');
    expect(afterFileDelete.cancelled).toBeTrue();
    tick(150);
    request('GET', '/folders/quota').flush({ usedBytes: 7, quotaBytes: 100 });
    expect(storageText()).toBe('7 Bytes of 100 Bytes used');

    component.navigateToFolder('/root/another');
    flushFolder('/folders/path', { ...folder, path: '/root/another' });
    tick(150);
    http.expectNone(quotaUrl);
  }));

  it('distinguishes quota errors from request-size failures', fakeAsync(() => {
    start().flush({ usedBytes: 0, quotaBytes: 0 });
    upload('a.txt').flush('The Cloud storage quota was reached.', {
      status: 400,
      statusText: 'Bad Request',
      headers: { 'X-Cloud-Error-Code': 'STORAGE_QUOTA_EXCEEDED' },
    });
    upload('b.txt').flush('The uploaded file is too large.', {
      status: 413,
      statusText: 'Content Too Large',
    });

    expect(toast.error.calls.allArgs()).toEqual([
      [
        'Storage limit reached',
        'Choose a smaller file or delete files from your Cloud to free up storage.',
      ],
      ['Upload failed', 'The uploaded file is too large.'],
    ]);
    tick(150);
    http.expectNone(quotaUrl);
  }));
});
