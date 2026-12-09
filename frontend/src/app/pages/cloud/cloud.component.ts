import { GuestPermissionsComponent } from './guest-permissions/guest-permissions.component';
import { CommonModule } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import {
  Component,
  ElementRef,
  HostListener,
  OnDestroy,
  OnInit,
  ViewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { DomSanitizer, SafeHtml } from '@angular/platform-browser';
import { marked } from 'marked';
import DOMPurify from 'dompurify';
import { MenuItem, ConfirmationService } from 'primeng/api';
import { BreadcrumbModule } from 'primeng/breadcrumb';
import { ButtonModule } from 'primeng/button';
import { ConfirmDialogModule } from 'primeng/confirmdialog';
import { DialogModule } from 'primeng/dialog';
import { InputTextModule } from 'primeng/inputtext';
import { Menu } from 'primeng/menu';
import { MenuModule } from 'primeng/menu';
import { TooltipModule } from 'primeng/tooltip';
import { TableLazyLoadEvent, TableModule } from 'primeng/table';
import { ToolbarModule } from 'primeng/toolbar';
import { FileDto } from '../../models/dtos/FileDto';
import { FolderDto } from '../../models/dtos/FolderDto';
import { FolderContentItemDto } from '../../models/dtos/FolderContentItemDto';
import { SearchResultDto } from '../../models/dtos/SearchResultDto';
import { ScanJobDto } from '../../models/dtos/ScanJobDto';
import { FileScanResultDto } from '../../models/dtos/FileScanResultDto';
import { FileChecksumDto } from '../../models/dtos/FileChecksumDto';
import {
  allowsGuestChanges,
  GuestPermission,
} from '../../models/dtos/SecureSendLinkDto';
import {
  CloudMediaPreview,
  CloudService,
  CloudStorageQuota,
} from '../../services/cloud.service';
import {
  Observable,
  Subject,
  Subscription,
  EMPTY,
  catchError,
  exhaustMap,
  finalize,
  firstValueFrom,
  from,
  map,
  mergeMap,
  of,
  switchMap,
  take,
  takeWhile,
  tap,
  throwError,
  timer,
} from 'rxjs';
import { UiToastService } from '../../core/services/ui-toast.service';
import {
  ResourceShareDto,
  SharePermission,
} from '../../models/dtos/ResourceShareDto';
import { UserDto } from '../../models/dtos/UserDto';
import { ResourceShareService } from '../../services/resource-share.service';
import { UserService } from '../../services/user.service';
import {
  MoveConfirmedEvent,
  MoveItem,
  MoveToDialogComponent,
} from './move-to-dialog/move-to-dialog.component';
import { formatFileSize } from '../../core/utils/file-size.util';

interface Breadcrumb {
  name: string;
  path: string;
}

const SIZE_REQUEST_CONCURRENCY = 3;
const STORAGE_QUOTA_REFRESH_DELAY_MS = 150;

interface CloudEntry {
  kind: 'folder' | 'file';
  name: string;
  path: string;
  sizeLabel: string;
  typeLabel: string;
  lastModifiedAt: number;
}

type CloudSort =
  | 'name,asc'
  | 'name,desc'
  | 'lastModifiedAt,asc'
  | 'lastModifiedAt,desc'
  | 'size,asc'
  | 'size,desc';

const tabPreviewExtensions = new Set([
  'png',
  'jpg',
  'jpeg',
  'gif',
  'bmp',
  'webp',
  'svg',
  'pdf',
  'mp4',
  'webm',
  'mov',
  'ogg',
  'ogv',
  'mp3',
  'wav',
  'flac',
  'm4a',
  'aac',
]);

export function usesCloudPreviewTab(path: string, shared: boolean): boolean {
  const extension = path.split('/').pop()?.split('.').pop()?.toLowerCase();
  return shared
    ? extension === 'pdf'
    : !!extension && tabPreviewExtensions.has(extension);
}

export interface CloudResourceLocation {
  kind: 'cloud-resource';
  path: string;
  folder: boolean;
  shareId: string | null;
  previewTab?: Window | null;
}

@Component({
  selector: 'app-cloud',
  standalone: true,
  imports: [
    GuestPermissionsComponent,
    CommonModule,
    FormsModule,
    TableModule,
    ButtonModule,
    ToolbarModule,
    MenuModule,
    BreadcrumbModule,
    DialogModule,
    InputTextModule,
    ConfirmDialogModule,
    TooltipModule,
    MoveToDialogComponent,
  ],
  providers: [ConfirmationService],
  templateUrl: './cloud.component.html',
  styleUrls: ['./cloud.component.scss'],
})
export class CloudComponent implements OnInit, OnDestroy {
  @ViewChild('fileUploadInput') fileUploadInput?: ElementRef<HTMLInputElement>;

  currentFolder?: FolderDto;
  loading = true;
  error?: string;
  breadcrumbs: Breadcrumb[] = [];
  rootPath = '';
  storageQuota: CloudStorageQuota | null = null;
  private storageQuotaSupported = true;
  private readonly storageQuotaRefresh = new Subject<void>();
  private storageQuotaSubscription?: Subscription;

  showFileEditor = false;
  editingFile: FileDto | null = null;
  newFileName = '';
  fileContent = '';
  // The editor state as last loaded or saved.
  originalFileName = '';
  originalFileContent = '';
  outline: { text: string; level: number }[] = [];
  saveStatus: 'saved' | 'saving' | 'unsaved' | 'error' = 'saved';
  isSavingFile = false;
  confirmDiscardFileEditor = false;
  private pendingEditorLeave?: (allow: boolean) => void;
  outlineCollapsed = false;
  // Editor share of the split view, in percent.
  splitPercent = 50;
  readonly minSplitPercent = 25;
  readonly maxSplitPercent = 75;
  private draggingSplit = false;
  editorMode: 'edit' | 'preview' | 'split' = 'edit';
  previewHtml: SafeHtml = '';

  showCreateFolderDialog = false;
  showRenameFolderDialog = false;
  showRenameFileDialog = false;
  showCreateShareDialog = false;
  showGeneratedLinkDialog = false;

  selectedFileForShare: { path: string; name: string } | null = null;
  /** A folder link is browsable, which the dialog says out loud before creating it. */
  selectedShareIsFolder = false;
  shareExpiryMinutes = 1440;
  sharePassword = '';
  guestSharePermissions: GuestPermission[] = ['VIEW', 'DOWNLOAD'];
  get requiresShareExpiry(): boolean {
    return allowsGuestChanges(this.guestSharePermissions);
  }

  updateGuestSharePermissions(permissions: GuestPermission[]): void {
    this.guestSharePermissions = permissions;
    if (this.requiresShareExpiry && Number(this.shareExpiryMinutes) === 0) {
      this.shareExpiryMinutes = 1440;
    }
  }
  createdShareUrl = '';
  creatingShareLink = false;
  showShareWithMemberDialog = false;
  selectedEntryForMemberShare: { path: string; name: string } | null = null;
  shareCandidates: UserDto[] = [];
  shareRecipientUsername = '';
  shareAllowDownload = true;
  shareAllowEdit = false;
  creatingMemberShare = false;
  isAtRoot = true;

  // "Shared with me" browsing, rendered inside the normal cloud view so the same
  // table, toolbar and editor are reused. `inSharedRoot` shows the list of
  // received shares; `shareCtx` means we are inside one share at sub-path `sub`.
  // Both null/false => ordinary own-storage behaviour, left untouched.
  readonly SHARED_ROOT_TOKEN = '__shared-with-me__';
  private readonly SHARE_ENTRY_PREFIX = '__share:';
  inSharedRoot = false;
  shareCtx: { share: ResourceShareDto; sub: string } | null = null;
  private receivedShares: ResourceShareDto[] = [];

  // Who currently has access, for the avatar stack on own shared folders.
  // sharesByPath: own active shares grouped by their folder path (relative to
  // the user's root). avatarByUsername: username -> profile-picture URL (or null
  // -> render an initial).
  private sharesByPath = new Map<string, ResourceShareDto[]>();
  private avatarByUsername = new Map<string, string | null>();

  expiryOptions = [
    { label: '1 Hour', value: 60 },
    { label: '1 Day', value: 1440 },
    { label: '7 Days', value: 10080 },
    { label: '30 Days', value: 43200 },
    { label: 'Never', value: 0 },
  ];

  newFolderName = '';
  renameFolderName = '';
  renameFileName = '';
  selectedFolderPathForRename: string | null = null;
  selectedFolderNameForRename: string | null = null;
  selectedFileForRename: FileDto | null = null;

  createMenuItems: MenuItem[] = [];
  sortMenuItems: MenuItem[] = [];
  sort: CloudSort = 'name,asc';
  entries: CloudEntry[] = [];
  downloadingPaths = new Set<string>();
  private readonly openingFilePaths = new Set<string>();
  private pendingEdit?: Subscription;

  searchQuery = '';
  searchActive = false;
  searching = false;

  showScanDialog = false;
  scanning = false;
  scanJob?: ScanJobDto;
  scanError?: string;
  scanFolderLabel = '';
  private scanJobId?: string;
  private scanPollHandle?: ReturnType<typeof setTimeout>;
  private readonly scanPollIntervalMs = 1200;
  // A 429 while polling means we asked too often, not that the scan died — it
  // keeps running on the server. Back off and keep waiting instead of tearing
  // the dialog down, giving up only if the backend stays rate limited.
  private scanRateLimitedPolls = 0;
  private readonly maxRateLimitedPolls = 5;
  private readonly scanRateLimitBackoffMs = 5000;
  // Bumped whenever a scan starts or the dialog closes; in-flight start/poll
  // callbacks compare against it and bail if they've been superseded (mirrors
  // the contentRequestId guard used for folder loads/searches).
  private scanRunId = 0;

  private checksumRequestId = 0;
  showChecksumDialog = false;
  checksumLoading = false;
  checksumError?: string;
  checksumResult?: FileChecksumDto;
  selectedFileForChecksum?: { name: string; path: string } | null;
  expectedHash = '';
  copiedHashState = false;

  pageSize = 50;
  totalElements = 0;
  contentFirst = 0;
  private contentPage = 0;
  private contentRequestId = 0;

  private draggedPath: string | null = null;
  private draggedIsFolder = false;
  draggedOverPath: string | null = null;
  isExternalDrag = false;

  // "Move to…": a keyboard- and touch-friendly alternative to drag and drop.
  selectedEntries: CloudEntry[] = [];
  showMoveDialog = false;
  moveItems: MoveItem[] = [];
  moving = false;

  /** The "Shared with me" entry is a shortcut, not a movable item. */
  readonly isRowSelectable = (row: { data: CloudEntry }): boolean =>
    row.data.path !== this.SHARED_ROOT_TOKEN;

  /** Passed to the picker; true only if every item may move to `targetPath`. */
  readonly canMoveTo = (targetPath: string): boolean =>
    this.moveItems.length > 0 &&
    this.moveItems.every(
      (item) =>
        !this.isInvalidMove(item.path, targetPath, item.kind === 'folder'),
    );

  readonly toRelativePath = (path: string): string =>
    this.getRelativePath(path);

  private readonly initialResource?: CloudResourceLocation;

  constructor(
    private cloudService: CloudService,
    private confirmationService: ConfirmationService,
    private toast: UiToastService,
    private router: Router,
    private sanitizer: DomSanitizer,
    private resourceShareService: ResourceShareService,
    private userService: UserService,
  ) {
    const target = router.getCurrentNavigation?.()?.extras.info as
      | CloudResourceLocation
      | undefined;
    if (target?.kind === 'cloud-resource') this.initialResource = target;
  }

  private getErrorMessage(err: unknown): string {
    const candidate = err as {
      message?: string;
      error?: string | { message?: string };
    };
    if (typeof candidate?.error === 'string' && candidate.error.trim()) {
      return candidate.error;
    }
    const body =
      typeof candidate?.error === 'object' ? candidate.error : undefined;
    return (
      body?.message || candidate?.message || 'Request failed. Please try again.'
    );
  }

  private showStorageWriteError(
    summary: string,
    err: unknown,
    shared = false,
  ): void {
    const message = this.getErrorMessage(err);
    const legacyQuotaMessage =
      /^(?:Edit rejected: )?storage limit of \d+ MB would be exceeded$/i;
    if (
      err instanceof HttpErrorResponse &&
      err.status === 400 &&
      (err.headers.get('X-Cloud-Error-Code') === 'STORAGE_QUOTA_EXCEEDED' ||
        legacyQuotaMessage.test(message.trim()))
    ) {
      this.toast.error(
        'Storage limit reached',
        shared
          ? 'Choose a smaller file or ask the share owner to free up storage.'
          : 'Choose a smaller file or delete files from your Cloud to free up storage.',
      );
      return;
    }
    this.toast.error(summary, message);
  }

  ngOnInit(): void {
    this.storageQuotaSubscription = this.storageQuotaRefresh
      .pipe(
        // The backend scans the whole root. Batch nearby upload completions and
        // cancel an older refresh as soon as a newer result is needed.
        switchMap(() =>
          timer(STORAGE_QUOTA_REFRESH_DELAY_MS).pipe(
            switchMap(() => this.cloudService.getStorageQuota()),
            catchError((error: HttpErrorResponse) => {
              if (error.status === 404) this.storageQuotaSupported = false;
              return of(null);
            }),
          ),
        ),
      )
      .subscribe((quota) => {
        this.storageQuota = quota;
      });
    this.loadSharingMeta();
    this.createMenuItems = [
      {
        label: 'New Folder',
        icon: 'pi pi-folder',
        command: () => this.openCreateFolderDialog(),
      },
      {
        label: 'New File',
        icon: 'pi pi-file',
        command: () => this.createNewFile(),
      },
      {
        label: 'Upload',
        icon: 'pi pi-upload',
        command: () => this.openFileUploadDialog(),
      },
    ];
    this.sortMenuItems = [
      {
        label: 'Name (A–Z)',
        icon: 'pi pi-sort-alpha-down',
        command: () => this.setSort('name,asc'),
      },
      {
        label: 'Name (Z–A)',
        icon: 'pi pi-sort-alpha-up-alt',
        command: () => this.setSort('name,desc'),
      },
      {
        label: 'Newest first',
        icon: 'pi pi-sort-amount-down',
        command: () => this.setSort('lastModifiedAt,desc'),
      },
      {
        label: 'Oldest first',
        icon: 'pi pi-sort-amount-up',
        command: () => this.setSort('lastModifiedAt,asc'),
      },
      {
        label: 'Largest first',
        icon: 'pi pi-sort-amount-down',
        command: () => this.setSort('size,desc'),
      },
      {
        label: 'Smallest first',
        icon: 'pi pi-sort-amount-up',
        command: () => this.setSort('size,asc'),
      },
    ];
    const target = this.initialResource;
    if (target?.shareId) {
      this.enterSharedRoot(target.shareId, target.previewTab);
    } else {
      this.loadRootFolder(target);
    }
  }

  private refreshStorageQuota(): void {
    if (!this.sharedMode && this.storageQuotaSupported) {
      this.storageQuotaRefresh.next();
    }
  }

  get breadcrumbItems(): MenuItem[] {
    return this.breadcrumbs.map((crumb) => ({
      label: crumb.name,
      id: crumb.path,
      command: () => this.navigateToFolder(crumb.path),
    }));
  }

  get homeBreadcrumb(): MenuItem {
    return {
      icon: 'pi pi-home',
      id: this.rootPath,
      command: () => this.navigateToRoot(),
    };
  }

  get totalItemsInView(): number {
    return this.totalElements;
  }

  private buildEntries(items: FolderContentItemDto[]): CloudEntry[] {
    return items.map((item) => ({
      kind: item.directory ? 'folder' : 'file',
      name: item.name,
      path: item.path,
      sizeLabel:
        item.directory && item.size < 0 ? '…' : this.formatFileSize(item.size),
      typeLabel: item.directory ? 'Folder' : item.mimeType || 'Unknown',
      lastModifiedAt: item.lastModifiedAt,
    }));
  }

  private loadDirectorySizes(entries: CloudEntry[], requestId: number) {
    const pending = entries.filter(
      (entry) => entry.kind === 'folder' && entry.sizeLabel === '…',
    );
    if (!pending.length) return;

    from(pending)
      .pipe(
        mergeMap(
          (entry) =>
            this.cloudService.getFolderSize(entry.path).pipe(
              map((size) => ({ entry, size })),
              catchError(() => of({ entry, size: -1 })),
            ),
          SIZE_REQUEST_CONCURRENCY,
        ),
      )
      .subscribe(({ entry, size }) => {
        if (requestId !== this.contentRequestId) return;
        entry.sizeLabel = size < 0 ? '—' : this.formatFileSize(size);
      });
  }

  private buildSearchEntries(results: SearchResultDto[]): CloudEntry[] {
    return results.map((result) => ({
      kind: result.type === 'folder' ? 'folder' : 'file',
      name: result.name,
      path: result.path,
      sizeLabel: this.formatFileSize(result.size ?? 0),
      typeLabel:
        result.type === 'folder' ? 'Folder' : result.mimeType || 'Unknown',
      lastModifiedAt: result.lastModifiedAt,
    }));
  }

  private loadFolderContent(relativePath: string, page: number) {
    this.error = undefined;
    // The "Shared with me" entry point only belongs at the top of the user's
    // own root, not inside sub-folders or search results.
    this.isAtRoot = relativePath === '/' || relativePath === '';
    // Guard against out-of-order responses: when the user navigates or pages
    // quickly, an earlier (slower) request must not overwrite newer state.
    const requestId = ++this.contentRequestId;
    this.cloudService
      .getFolderContent(relativePath, page, this.pageSize, this.sort, false)
      .subscribe({
        next: (contentPage) => {
          if (requestId !== this.contentRequestId) return;
          const lastPage = Math.max(0, contentPage.totalPages - 1);
          if (page > lastPage) {
            this.loadFolderContent(relativePath, lastPage);
            return;
          }
          this.entries = this.buildEntries(contentPage.content);
          // Surface "Shared with me" as the first entry of the own root, so it
          // sits among the user's normal folders and opens in this same view.
          if (
            this.isAtRoot &&
            contentPage.pageNumber === 0 &&
            !this.searchActive
          ) {
            this.entries = [this.sharedRootEntry(), ...this.entries];
          }
          this.totalElements = contentPage.totalElements;
          this.contentPage = contentPage.pageNumber;
          this.contentFirst = this.contentPage * this.pageSize;
          this.loading = false;
          this.loadDirectorySizes(this.entries, requestId);
        },
        error: () => {
          if (requestId !== this.contentRequestId) return;
          this.error = 'Error loading folder contents';
          this.toast.error(
            'Could not load folder',
            'Folder contents are unavailable.',
          );
          this.loading = false;
        },
      });
  }

  onPageChange(event: TableLazyLoadEvent) {
    if (this.loading || this.searchActive || this.sharedMode) return;
    const rows = event.rows ?? this.pageSize;
    const first = Array.isArray(event.first)
      ? (event.first[0] ?? 0)
      : (event.first ?? 0);
    const page = Math.floor(first / rows);
    if (page === this.contentPage && rows === this.pageSize) return;
    this.selectedEntries = [];
    this.contentFirst = first;
    this.pageSize = rows;
    this.loading = true;
    const relativePath = this.getRelativePath(
      this.currentFolder?.path || this.rootPath,
    );
    this.loadFolderContent(relativePath, page);
  }

  setSort(sort: CloudSort) {
    if (this.sort === sort) return;
    this.selectedEntries = [];
    this.sort = sort;
    this.searchActive = false;
    this.searchQuery = '';
    this.searching = false;
    this.contentFirst = 0;
    this.loading = true;
    const relativePath = this.getRelativePath(
      this.currentFolder?.path || this.rootPath,
    );
    this.loadFolderContent(relativePath, 0);
  }

  onSearch() {
    const query = this.searchQuery.trim();
    if (!query) {
      this.clearSearch();
      return;
    }
    const relativePath = this.getRelativePath(
      this.currentFolder?.path || this.rootPath,
    );
    const wasSearchActive = this.searchActive;
    this.selectedEntries = [];
    this.searching = true;
    this.searchActive = true;
    const requestId = ++this.contentRequestId;
    this.cloudService.searchInFolder(relativePath, query, 100).subscribe({
      next: (results) => {
        if (requestId !== this.contentRequestId) return;
        this.entries = this.buildSearchEntries(results);
        this.totalElements = this.entries.length;
        this.searching = false;
      },
      error: (err) => {
        if (requestId !== this.contentRequestId) return;
        this.searching = false;
        // Restore the prior mode so a failed search doesn't strand the UI in
        // "search mode" (no pagination, wrong subtitle) over folder contents.
        this.searchActive = wasSearchActive;
        this.toast.error('Search failed', this.getErrorMessage(err));
      },
    });
  }

  clearSearch() {
    if (!this.searchActive && this.searchQuery === '') return;
    this.selectedEntries = [];
    this.searchQuery = '';
    this.searchActive = false;
    this.searching = false;
    this.contentFirst = 0;
    this.loading = true;
    const relativePath = this.getRelativePath(
      this.currentFolder?.path || this.rootPath,
    );
    this.loadFolderContent(relativePath, 0);
  }

  loadRootFolder(target?: CloudResourceLocation) {
    this.cancelFileEdit();
    this.selectedEntries = [];
    this.searchActive = false;
    this.searchQuery = '';
    this.searching = false;
    this.loading = true;
    this.error = undefined;
    this.contentFirst = 0;
    // Invalidate any in-flight search/content request so a stale, fast
    // response can't overwrite the root reload that's about to start.
    const requestId = ++this.contentRequestId;
    this.cloudService.getRootFolder(false).subscribe({
      next: (folder) => {
        if (requestId !== this.contentRequestId) return;
        this.currentFolder = folder;
        this.rootPath = folder.path;
        this.updateBreadcrumbs(folder.path);
        if (target) {
          const path = target.path;
          const parent = path.substring(0, path.lastIndexOf('/')) || '/';
          this.navigateToFolder(target.folder ? path : parent);
          if (!target.folder) {
            this.previewFile(
              this.toFileRef(path, path.split('/').pop() || path),
              target.previewTab,
            );
          }
        } else {
          this.loadFolderContent('/', 0);
        }
        this.refreshStorageQuota();
      },
      error: () => {
        if (requestId !== this.contentRequestId) return;
        target?.previewTab?.close();
        this.error = 'Error loading root folder';
        this.toast.error(
          'Could not load folder',
          'Root folder is unavailable.',
        );
        this.loading = false;
      },
    });
  }

  reloadRootFolder() {
    this.loadRootFolder();
  }

  goToTrash() {
    this.router.navigate(['/cloud/trash']);
  }

  goToSharedLinks() {
    this.router.navigate(['/cloud/shared']);
  }

  // --- "Shared with me" inside the normal cloud view ------------------------

  /** True while browsing the shared area (list of shares or inside one). */
  get sharedMode(): boolean {
    return this.inSharedRoot || !!this.shareCtx;
  }

  /**
   * Whether write actions (new file/folder, upload, delete, save) apply here.
   * Always true in own storage; inside a share only with the EDIT permission.
   */
  get canWriteHere(): boolean {
    if (!this.sharedMode) {
      return true;
    }
    return !!this.shareCtx?.share.permissions.includes('EDIT');
  }

  /**
   * Whether files here may be taken out of the vault. Always true in own storage;
   * inside a share only with DOWNLOAD, so a VIEW-only share offers no download
   * button instead of failing against the backend.
   */
  get canDownloadHere(): boolean {
    if (!this.sharedMode) {
      return true;
    }
    return !!this.shareCtx?.share.permissions.includes('DOWNLOAD');
  }

  /** Synthetic root entry that opens the shared area, shown among own folders. */
  private sharedRootEntry(): CloudEntry {
    return {
      kind: 'folder',
      name: 'Shared with me',
      path: this.SHARED_ROOT_TOKEN,
      sizeLabel: '',
      typeLabel: 'Shared',
      lastModifiedAt: 0,
    };
  }

  /** Single dispatch for a row click, routing to own storage or a share. */
  onEntryOpen(entry: CloudEntry): void {
    if (entry.kind === 'file' && this.isOpeningFile(entry.path)) {
      return;
    }
    if (entry.path === this.SHARED_ROOT_TOKEN) {
      this.enterSharedRoot();
      return;
    }
    if (this.inSharedRoot) {
      this.openShareEntry(entry);
      return;
    }
    if (this.shareCtx) {
      if (entry.kind === 'folder') {
        this.loadShareContent(entry.path);
      } else {
        this.openSharedFile(entry);
      }
      return;
    }
    if (entry.kind === 'folder') {
      this.navigateToFolder(entry.path);
    } else {
      this.previewFileByPath(entry.path, entry.name);
    }
  }

  enterSharedRoot(targetShareId?: string, previewTab?: Window | null): void {
    this.cancelFileEdit();
    this.selectedEntries = [];
    this.inSharedRoot = true;
    this.shareCtx = null;
    this.isAtRoot = false;
    this.searchActive = false;
    this.searchQuery = '';
    this.loading = true;
    this.error = undefined;
    this.contentRequestId++;
    this.resourceShareService.listReceived().subscribe({
      next: (shares) => {
        this.receivedShares = shares.filter((s) => !s.revoked);
        this.entries = this.receivedShares.map((s) => ({
          kind: s.resourceType === 'FOLDER' ? 'folder' : 'file',
          name: `${s.displayName} — from ${s.ownerUsername}`,
          path: this.SHARE_ENTRY_PREFIX + s.id,
          sizeLabel: '',
          typeLabel:
            s.resourceType === 'FOLDER' ? 'Shared folder' : 'Shared file',
          lastModifiedAt: new Date(s.createdAt).getTime(),
        }));
        this.totalElements = this.entries.length;
        this.loading = false;
        if (targetShareId) {
          const entry = this.entries.find(
            ({ path }) => path === this.SHARE_ENTRY_PREFIX + targetShareId,
          );
          if (entry) {
            this.openShareEntry(entry, previewTab);
          } else {
            previewTab?.close();
            this.error = 'This shared item is no longer available.';
          }
        }
      },
      error: () => {
        previewTab?.close();
        this.error = 'Error loading shared items';
        this.loading = false;
      },
    });
  }

  private openShareEntry(entry: CloudEntry, previewTab?: Window | null): void {
    // Do not switch the backing share while an editor is bound to it.
    if (this.showFileEditor) return;
    const id = entry.path.slice(this.SHARE_ENTRY_PREFIX.length);
    const share = this.receivedShares.find((s) => s.id === id);
    if (!share) {
      return;
    }
    this.shareCtx = { share, sub: '' };
    if (share.resourceType === 'FOLDER') {
      this.inSharedRoot = false;
      this.loadShareContent('');
    } else {
      // A shared single file: open it directly like any file.
      this.openSharedFile(
        {
          kind: 'file',
          name: share.displayName,
          path: '',
          sizeLabel: '',
          typeLabel: 'file',
          lastModifiedAt: 0,
        },
        previewTab,
      );
    }
  }

  loadShareContent(sub: string): void {
    if (!this.shareCtx) {
      return;
    }
    this.cancelFileEdit();
    this.shareCtx = { share: this.shareCtx.share, sub };
    this.loading = true;
    this.error = undefined;
    const requestId = ++this.contentRequestId;
    this.resourceShareService
      .listContent(this.shareCtx.share.id, sub)
      .subscribe({
        next: (items) => {
          if (requestId !== this.contentRequestId) return;
          this.entries = this.buildEntries(items);
          this.totalElements = items.length;
          this.loading = false;
        },
        error: (err) => {
          if (requestId !== this.contentRequestId) return;
          this.loading = false;
          // 404 = the owner removed the folder (or revoked). Don't leave the
          // previous rows on screen with an active share context; go back to
          // the (now refreshed) shared list so the stale item disappears.
          if ((err as { status?: number })?.status === 404) {
            this.toast.info(
              'No longer available',
              'The owner removed or stopped sharing this item.',
            );
            this.enterSharedRoot();
            return;
          }
          this.error = 'Error loading shared folder';
        },
      });
  }

  private openSharedFile(entry: CloudEntry, previewTab?: Window | null): void {
    if (this.isTextEditable(entry.name)) {
      this.editFile(this.toFileRef(entry.path, entry.name));
      return;
    }
    this.cancelFileEdit();
    if (entry.name.toLowerCase().endsWith('.pdf') && this.shareCtx) {
      const shareId = this.shareCtx.share.id;
      this.openPdf(
        entry.path,
        () => this.resourceShareService.viewFile(shareId, entry.path),
        previewTab,
        shareId,
      );
      return;
    }
    // Other binary files use the download endpoint and its separate permission.
    if (!this.canDownloadHere) {
      this.toast.info(
        'View only',
        `${this.shareCtx?.share.ownerUsername ?? 'The owner'} shared this without download access, so "${entry.name}" cannot be opened here.`,
      );
      return;
    }
    this.downloadFile(this.toFileRef(entry.path, entry.name), true);
  }

  /** Leaves the shared area and returns to the user's own root. */
  exitSharedMode(): void {
    this.inSharedRoot = false;
    this.shareCtx = null;
    this.receivedShares = [];
    this.loadRootFolder();
  }

  /**
   * Loads who-has-access data: own shares grouped by path + the member list that
   * feeds both the avatar stack and the share dialog. Failures stay silent on
   * purpose — this is decoration around the file list, and an error banner over a
   * working cloud view would be misleading. The share dialog reports for itself.
   */
  private loadSharingMeta(): void {
    this.loadMembers().subscribe({ error: () => undefined });
    this.resourceShareService.listOwned().subscribe({
      next: (shares) => {
        this.sharesByPath.clear();
        shares
          .filter((s) => !s.revoked)
          .forEach((s) => {
            const list = this.sharesByPath.get(s.relativePath) ?? [];
            list.push(s);
            this.sharesByPath.set(s.relativePath, list);
          });
      },
      error: () => undefined,
    });
  }

  /**
   * Fetches the member list and derives both uses from it: the avatar lookup and
   * the recipient options of the share dialog. One source, so opening the dialog
   * does not request the same list a second time.
   */
  private loadMembers(): Observable<UserDto[]> {
    return this.userService.getAllUsers().pipe(
      tap((users) => {
        this.shareCandidates = users;
        this.avatarByUsername.clear();
        users.forEach((u) =>
          this.avatarByUsername.set(
            u.username,
            this.userService.getProfilePictureUrl(u.profilePicture),
          ),
        );
      }),
    );
  }

  /** Active shares (recipients) of an own folder, for the avatar stack. */
  recipientsFor(entry: CloudEntry): ResourceShareDto[] {
    if (this.sharedMode || entry.kind !== 'folder') {
      return [];
    }
    return this.sharesByPath.get(entry.path) ?? [];
  }

  avatarUrl(username: string): string | null {
    return this.avatarByUsername.get(username) ?? null;
  }

  /** Comma-separated recipients of an own folder, for the access tooltip. */
  accessNames(entry: CloudEntry): string {
    return this.recipientsFor(entry)
      .map((s) => s.recipientUsername)
      .join(', ');
  }

  initialOf(username: string): string {
    return (username || '?').charAt(0).toUpperCase();
  }

  /** Owner of a share row shown in the "Shared with me" list. */
  private shareOf(entry: CloudEntry): ResourceShareDto | undefined {
    if (!this.inSharedRoot) {
      return undefined;
    }
    const id = entry.path.slice(this.SHARE_ENTRY_PREFIX.length);
    return this.receivedShares.find((s) => s.id === id);
  }

  ownerOf(entry: CloudEntry): string | null {
    return this.shareOf(entry)?.ownerUsername ?? null;
  }

  /** Recipient removes a share given to them (leaves it). */
  confirmLeaveShare(entry: CloudEntry): void {
    const share = this.shareOf(entry);
    if (!share) {
      return;
    }
    this.confirmationService.confirm({
      header: 'Remove shared item',
      message: `"${share.displayName}" will disappear from your Shared with me. ${share.ownerUsername}'s files are not deleted, and they can share it again later.`,
      icon: 'pi pi-exclamation-triangle',
      acceptLabel: 'Remove',
      rejectLabel: 'Cancel',
      acceptButtonStyleClass: 'p-button-danger p-button-sm',
      rejectButtonStyleClass: 'p-button-text p-button-sm',
      accept: () => {
        this.resourceShareService.leave(share.id).subscribe({
          next: () => {
            this.enterSharedRoot();
            this.toast.success(
              'Removed',
              `"${share.displayName}" is no longer shared with you.`,
            );
          },
          error: () =>
            this.toast.error('Could not remove', 'Please try again.'),
        });
      },
    });
  }

  /** Breadcrumb trail while in the shared area. */
  get sharedBreadcrumbItems(): MenuItem[] {
    const items: MenuItem[] = [
      { label: 'My Cloud', command: () => this.exitSharedMode() },
      { label: 'Shared with me', command: () => this.enterSharedRoot() },
    ];
    if (this.shareCtx) {
      const share = this.shareCtx.share;
      items.push({
        label: share.displayName,
        command: () => this.loadShareContent(''),
      });
      const parts = this.shareCtx.sub ? this.shareCtx.sub.split('/') : [];
      parts.forEach((label, index) => {
        const sub = parts.slice(0, index + 1).join('/');
        items.push({ label, command: () => this.loadShareContent(sub) });
      });
    }
    return items;
  }

  openShareWithMemberDialog(path: string, name: string) {
    this.selectedEntryForMemberShare = { path, name };
    this.shareRecipientUsername = '';
    this.shareAllowDownload = true;
    this.shareAllowEdit = false;
    this.showShareWithMemberDialog = true;

    // Already loaded with the rest of the sharing metadata; only fetch when that
    // did not get through, so the dialog is not held up by a redundant request.
    if (this.shareCandidates.length) {
      return;
    }
    this.loadMembers().subscribe({
      error: () =>
        this.toast.error(
          'Could not load members',
          'The member list is unavailable.',
        ),
    });
  }

  submitShareWithMember() {
    if (!this.selectedEntryForMemberShare || !this.shareRecipientUsername) {
      return;
    }
    // VIEW is implied by every share; the other two are opt-in.
    const permissions: SharePermission[] = ['VIEW'];
    if (this.shareAllowDownload) {
      permissions.push('DOWNLOAD');
    }
    if (this.shareAllowEdit) {
      permissions.push('EDIT');
    }

    const { path, name } = this.selectedEntryForMemberShare;
    const recipient = this.shareRecipientUsername;
    this.creatingMemberShare = true;

    this.resourceShareService
      .create(path, recipient, permissions)
      .pipe(finalize(() => (this.creatingMemberShare = false)))
      .subscribe({
        next: () => {
          this.showShareWithMemberDialog = false;
          this.loadSharingMeta();
          this.toast.success(
            'Shared',
            `"${name}" is now available to ${recipient}.`,
          );
        },
        error: (err: unknown) => {
          const status = (err as { status?: number })?.status;
          this.toast.error(
            'Share failed',
            status === 404
              ? 'That member does not exist.'
              : this.getErrorMessage(err) || 'Could not share this item.',
          );
        },
      });
  }

  ngOnDestroy(): void {
    this.storageQuotaSubscription?.unsubscribe();
    this.cancelFileEdit();
    // Invalidate in-flight callbacks and drop any pending poll timer.
    this.scanRunId++;
    this.stopScanPolling();
  }

  private stopScanPolling(): void {
    if (this.scanPollHandle) {
      clearTimeout(this.scanPollHandle);
      this.scanPollHandle = undefined;
    }
    this.scanJobId = undefined;
  }

  private isTerminalScan(status: string): boolean {
    return status === 'COMPLETED' || status === 'FAILED';
  }

  scanCurrentFolder(): void {
    const folder = this.currentFolder;
    this.scanFolderLabel =
      folder && folder.path !== this.rootPath
        ? this.getNameFromPath(folder.path)
        : 'your Cloud folder';

    this.stopScanPolling();
    const runId = ++this.scanRunId;
    this.showScanDialog = true;
    this.scanJob = undefined;
    this.scanError = undefined;
    this.scanRateLimitedPolls = 0;
    this.scanning = true;

    const relativePath = this.getRelativePath(folder?.path || this.rootPath);
    this.cloudService.startFolderScan(relativePath).subscribe({
      next: (job) => {
        // A closed dialog or a newer scan supersedes this start.
        if (runId !== this.scanRunId) return;
        this.scanJob = job;
        this.scanJobId = job.jobId;
        if (this.isTerminalScan(job.status)) {
          this.scanning = false;
        } else {
          this.pollScanJob(runId);
        }
      },
      error: (err) => {
        if (runId !== this.scanRunId) return;
        this.scanning = false;
        this.scanError = this.scanStartErrorMessage(err);
      },
    });
  }

  private pollScanJob(runId: number, delayMs = this.scanPollIntervalMs): void {
    this.scanPollHandle = setTimeout(() => {
      if (runId !== this.scanRunId) return;
      const jobId = this.scanJobId;
      if (!jobId) return;
      this.cloudService.getScanJob(jobId).subscribe({
        next: (job) => {
          if (runId !== this.scanRunId) return;
          this.scanRateLimitedPolls = 0;
          this.scanJob = job;
          if (this.isTerminalScan(job.status)) {
            this.scanning = false;
          } else {
            this.pollScanJob(runId);
          }
        },
        error: (err) => {
          if (runId !== this.scanRunId) return;
          const status = (err as { status?: number })?.status;
          if (status === 429 && this.canRetryRateLimitedPoll()) {
            // The scan is untouched by our polling being throttled: wait longer
            // and ask again rather than reporting a failure that didn't happen.
            this.pollScanJob(runId, this.scanRateLimitBackoffMs);
            return;
          }
          this.scanning = false;
          this.scanError = this.scanPollErrorMessage(err);
        },
      });
    }, delayMs);
  }

  private canRetryRateLimitedPoll(): boolean {
    this.scanRateLimitedPolls++;
    return this.scanRateLimitedPolls <= this.maxRateLimitedPolls;
  }

  onScanDialogHide(): void {
    // Fired by the dialog on any close (footer button, header X, or ESC);
    // invalidate the run so polling stops and late responses are ignored.
    this.scanRunId++;
    this.stopScanPolling();
    this.scanning = false;
  }

  private scanStartErrorMessage(err: unknown): string {
    const status = (err as { status?: number })?.status;
    if (status === 429) {
      return 'Too many scans were started recently. Please wait a moment and try again.';
    }
    if (status === 400) {
      return this.getErrorMessage(err);
    }
    return 'Could not start the scan. Please try again.';
  }

  private scanPollErrorMessage(err: unknown): string {
    const status = (err as { status?: number })?.status;
    if (status === 404) {
      return 'This scan is no longer available. Start a new scan to see results.';
    }
    if (status === 429) {
      // Only reached once the backoff above is exhausted; the scan itself may
      // well still be running, so don't tell the user it failed.
      return 'The server is busy, so we stopped checking on this scan. It may still be running — reopen the scan in a moment.';
    }
    return 'Lost track of the scan. Please try again.';
  }

  get scanInfectedFindings(): FileScanResultDto[] {
    return (this.scanJob?.findings ?? []).filter(
      (f) => f.verdict === 'INFECTED',
    );
  }

  get scanErroredFindings(): FileScanResultDto[] {
    return (this.scanJob?.findings ?? []).filter((f) => f.verdict === 'ERROR');
  }

  /**
   * True when a completed scan could not actually scan anything — every file
   * came back with an error verdict. This is how the backend surfaces a
   * disabled or unreachable scanner (each file yields an ERROR result), so the
   * UI can show a clear "unavailable" message instead of a wall of errors.
   */
  get scanScannerUnavailable(): boolean {
    const job = this.scanJob;
    if (!job || job.status !== 'COMPLETED' || job.filesScanned <= 0) {
      return false;
    }
    return (
      job.infectedCount === 0 &&
      this.scanErroredFindings.length === job.filesScanned
    );
  }

  get scanUnavailableMessage(): string {
    const disabled = this.scanErroredFindings.some((f) =>
      (f.detail ?? '').toLowerCase().includes('disabled'),
    );
    return disabled
      ? 'Virus scanning is turned off on the server, so nothing was scanned.'
      : 'The virus scanner is currently unavailable, so nothing was scanned. Please try again later.';
  }

  get scanNoThreats(): boolean {
    const job = this.scanJob;
    return (
      !!job &&
      job.status === 'COMPLETED' &&
      job.infectedCount === 0 &&
      !this.scanScannerUnavailable
    );
  }

  navigateToFolder(folderPath?: string) {
    this.cancelFileEdit();
    const targetPath = folderPath || this.rootPath;
    const page =
      !this.searchActive && targetPath === this.currentFolder?.path
        ? this.contentPage
        : 0;
    this.selectedEntries = [];
    this.searchActive = false;
    this.searchQuery = '';
    this.searching = false;
    this.loading = true;
    this.contentFirst = page * this.pageSize;
    // Invalidate any in-flight search/content request so a stale response
    // can't overwrite the entries while navigation is in progress.
    const requestId = ++this.contentRequestId;
    const relativePath = this.getRelativePath(targetPath);
    this.cloudService.getFolderByPath(relativePath, false).subscribe({
      next: (folder) => {
        if (requestId !== this.contentRequestId) return;
        this.currentFolder = folder;
        this.updateBreadcrumbs(folder.path);
        this.loadFolderContent(relativePath, page);
      },
      error: () => {
        if (requestId !== this.contentRequestId) return;
        this.error = 'Error navigating to folder';
        this.toast.error('Navigation failed', 'Could not open this folder.');
        this.loading = false;
      },
    });
  }

  navigateToRoot() {
    if (this.sharedMode) {
      this.exitSharedMode();
      return;
    }
    this.navigateToFolder(this.rootPath);
  }

  updateBreadcrumbs(currentPath: string) {
    this.breadcrumbs = [];
    const relativePath = currentPath
      .replace(this.rootPath, '')
      .replace(/^[\\/]/, '');
    if (!relativePath) return;

    const parts = relativePath.split(/[\\/]/);
    let accumulatedPath = this.rootPath;

    parts.forEach((part) => {
      accumulatedPath = accumulatedPath + '/' + part;
      this.breadcrumbs.push({ name: part, path: accumulatedPath });
    });
  }

  getRelativePath(fullPath: string): string {
    const normalizedPath = (fullPath || '').replace(/\\/g, '/').trim();
    const normalizedRoot = (this.rootPath || '').replace(/\\/g, '/').trim();

    if (!normalizedPath || normalizedPath === '/' || normalizedPath === '.') {
      return '/';
    }

    if (
      normalizedPath === normalizedRoot ||
      (normalizedRoot === '.' && normalizedPath === '.')
    ) {
      return '/';
    }

    const rootPrefix =
      normalizedRoot && normalizedRoot !== '.' && normalizedRoot !== '/'
        ? `${normalizedRoot}/`
        : '';

    let relative = normalizedPath;
    if (rootPrefix && relative.startsWith(rootPrefix)) {
      relative = relative.substring(rootPrefix.length);
    }

    relative = relative.replace(/^\/+/, '');
    return relative || '/';
  }

  toggleMenu(event: Event, menu: Menu) {
    menu.toggle(event);
  }

  openFileUploadDialog() {
    this.fileUploadInput?.nativeElement.click();
  }

  openCreateFolderDialog() {
    this.newFolderName = '';
    this.showCreateFolderDialog = true;
  }

  createNewFolder() {
    const folderName = this.newFolderName.trim();
    if (!folderName) return;
    if (this.shareCtx) {
      const ctx = this.shareCtx;
      this.resourceShareService
        .createFolder(ctx.share.id, ctx.sub, folderName)
        .subscribe({
          next: () => {
            this.showCreateFolderDialog = false;
            this.loadShareContent(ctx.sub);
            this.toast.success(
              'Folder created',
              `"${folderName}" was created.`,
            );
          },
          error: (err) =>
            this.toast.error('Create failed', this.getErrorMessage(err)),
        });
      return;
    }
    const currentPath = this.getRelativePath(this.currentFolder?.path || '/');
    this.cloudService.createFolder(currentPath, folderName).subscribe({
      next: () => {
        this.showCreateFolderDialog = false;
        this.navigateToFolder(this.currentFolder?.path);
        this.toast.success('Folder created', `"${folderName}" was created.`);
      },
      error: (err) =>
        this.toast.error('Create failed', this.getErrorMessage(err)),
    });
  }

  createNewFile() {
    this.cancelFileEdit();
    this.editingFile = null;
    this.newFileName = '';
    this.fileContent = '';
    this.originalFileName = '';
    this.originalFileContent = '';
    this.outline = [];
    this.saveStatus = 'saved';
    this.editorMode = 'edit';
    this.previewHtml = '';
    this.showFileEditor = true;
  }

  private isTextEditable(fileName: string): boolean {
    const ext = fileName.split('.').pop()?.toLowerCase();
    const textExt = [
      'txt',
      'md',
      'json',
      'xml',
      'log',
      'csv',
      'ts',
      'js',
      'scss',
      'css',
      'html',
      'yml',
      'yaml',
      'java',
      'py',
      'sql',
    ];
    return !!ext && textExt.includes(ext);
  }

  onEditAction(path: string, name: string) {
    this.editFile(this.toFileRef(path, name));
  }

  editFile(file: FileDto) {
    if (!this.isTextEditable(file.name)) {
      this.cancelFileEdit();
      this.openRenameFileDialog(file);
      return;
    }

    const shareId = this.shareCtx?.share.id;
    const openingKey = this.fileOpeningKey(file.path, shareId);
    if (
      this.openingFilePaths.has(openingKey) ||
      this.isSavingFile ||
      this.isEditorDirty
    )
      return;

    this.cancelFileEdit();
    this.openingFilePaths.add(openingKey);
    // Shared text reads use VIEW permission and a path relative to the share.
    const content$ = shareId
      ? this.resourceShareService
          .viewFile(shareId, file.path)
          .pipe(mergeMap((blob) => from(blob.text())))
      : this.cloudService.getFileContent(this.getRelativePath(file.path));

    this.pendingEdit = content$
      .pipe(
        take(1),
        finalize(() => this.openingFilePaths.delete(openingKey)),
      )
      .subscribe({
        next: (content) => {
          if (
            this.shareCtx?.share.id !== shareId ||
            this.isEditorDirty ||
            this.isSavingFile
          )
            return;
          this.editingFile = file;
          this.newFileName = file.name;
          this.originalFileName = file.name;
          this.fileContent = content;
          this.originalFileContent = content;
          this.saveStatus = 'saved';
          this.editorMode = 'edit';
          this.updatePreview();
          this.updateOutline();
          this.showFileEditor = true;
        },
        error: (err) =>
          this.toast.error('Could not open file', this.getErrorMessage(err)),
      });
  }

  private cancelFileEdit(): void {
    this.pendingEdit?.unsubscribe();
    this.pendingEdit = undefined;
  }

  async saveFile() {
    const nameToSave = this.newFileName.trim();
    if (!nameToSave || this.isSavingFile) return;
    this.isSavingFile = true;
    this.saveStatus = 'saving';
    const contentToSave = this.fileContent;

    // Captured up front: closeFileEditor() clears editingFile before the toast runs.
    const isEdit = !!this.editingFile;

    // Inside a share: save through the share API (EDIT-gated). Saving an existing
    // file keeps its name — the name field is disabled to match. Existing files go
    // through the edit endpoint (If-Match: *), because the upload endpoint now
    // rejects a name that is already taken.
    if (this.shareCtx) {
      const ctx = this.shareCtx;
      const savedName = this.editingFile ? this.editingFile.name : nameToSave;
      try {
        const fileBlob = new Blob([contentToSave], { type: 'text/plain' });
        const file = new File([fileBlob], savedName);
        const request$ = this.editingFile
          ? this.resourceShareService.editFile(
              ctx.share.id,
              this.editingFile.path,
              file,
              '*',
            )
          : this.resourceShareService.upload(ctx.share.id, ctx.sub, file);
        await firstValueFrom(request$);
        this.originalFileContent = contentToSave;
        this.originalFileName = savedName;
        if (
          this.fileContent === contentToSave &&
          (isEdit || this.newFileName.trim() === savedName)
        ) {
          this.closeFileEditor();
        } else {
          this.editingFile ??= this.toFileRef(
            this.joinRelativePath(ctx.sub, savedName),
            savedName,
          );
          this.saveStatus = 'unsaved';
        }
        if (ctx.share.resourceType === 'FILE') {
          // A single-file share has no folder content endpoint to refresh.
          this.enterSharedRoot();
        } else {
          this.loadShareContent(ctx.sub);
        }
        this.toast.success(
          isEdit ? 'File updated' : 'File created',
          `"${savedName}" was saved.`,
        );
      } catch (err: unknown) {
        this.saveStatus = 'error';
        this.showStorageWriteError('Save failed', err, true);
      } finally {
        this.isSavingFile = false;
      }
      return;
    }

    try {
      if (this.editingFile && nameToSave !== this.editingFile.name) {
        const relativeSource = this.getRelativePath(this.editingFile.path);
        const relativeTargetDir = this.getParentRelativePath(
          this.editingFile.path,
        );
        const relativeTarget = this.joinRelativePath(
          relativeTargetDir,
          nameToSave,
        );
        await firstValueFrom(
          this.cloudService.renameOrMoveFile(relativeSource, relativeTarget),
        );
        const lastSlash = this.editingFile.path.lastIndexOf('/');
        this.editingFile = {
          ...this.editingFile,
          path: this.editingFile.path.slice(0, lastSlash + 1) + nameToSave,
          name: nameToSave,
        };
        this.originalFileName = nameToSave;
      }

      const currentPath = this.getRelativePath(this.currentFolder?.path || '/');
      const fileBlob = new Blob([contentToSave], { type: 'text/plain' });
      const file = new File([fileBlob], nameToSave);
      await firstValueFrom(
        this.cloudService.uploadFile(
          currentPath,
          file,
          isEdit ? '*' : undefined,
        ),
      );

      this.originalFileContent = contentToSave;
      this.originalFileName = nameToSave;

      this.navigateToFolder(this.currentFolder?.path);
      this.refreshStorageQuota();
      if (
        this.fileContent === contentToSave &&
        this.newFileName.trim() === nameToSave
      ) {
        this.closeFileEditor();
      } else {
        this.editingFile ??= this.toFileRef(
          this.joinRelativePath(
            this.currentFolder?.path || this.rootPath,
            nameToSave,
          ),
          nameToSave,
        );
        this.saveStatus = 'unsaved';
      }
      this.toast.success(
        isEdit ? 'File updated' : 'File created',
        `"${nameToSave}" was saved.`,
      );
    } catch (err: unknown) {
      this.saveStatus = 'error';
      this.showStorageWriteError('Save failed', err);
    } finally {
      this.isSavingFile = false;
    }
  }

  uploadFile(folderPath: string, file: File) {
    if (this.shareCtx) {
      const ctx = this.shareCtx;
      this.resourceShareService.upload(ctx.share.id, ctx.sub, file).subscribe({
        next: () => {
          this.loadShareContent(ctx.sub);
          this.toast.success(
            'Upload complete',
            `"${file.name}" uploaded successfully.`,
          );
        },
        error: (err) => this.showStorageWriteError('Upload failed', err, true),
      });
      return;
    }
    this.cloudService.uploadFile(folderPath, file).subscribe({
      next: () => {
        this.navigateToFolder(this.currentFolder?.path);
        this.refreshStorageQuota();
        this.closeFileEditor();
        this.toast.success(
          'Upload complete',
          `"${file.name}" uploaded successfully.`,
        );
      },
      error: (err) => this.showStorageWriteError('Upload failed', err),
    });
  }

  onFileSelected(event: Event) {
    const input = event.target as HTMLInputElement;
    const files = input?.files;

    if (!files || files.length === 0) return;

    const currentPath = this.getRelativePath(this.currentFolder?.path || '/');

    for (const file of Array.from(files)) {
      this.uploadFile(currentPath, file);
    }

    input.value = '';
  }
  onExternalDragOver(event: DragEvent) {
    if (this.loading) {
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'none';
      return;
    }
    if (this.draggedPath) return;

    const isFileDrag =
      !!event.dataTransfer &&
      Array.from(event.dataTransfer.types).includes('Files');

    if (!isFileDrag) {
      return;
    }

    event.preventDefault();
    this.isExternalDrag = true;
    event.dataTransfer!.dropEffect = 'copy';
  }
  onExternalDragLeave(event: DragEvent) {
    const currentTarget = event.currentTarget as HTMLElement;
    const relatedTarget = event.relatedTarget as Node | null;

    if (!relatedTarget || !currentTarget.contains(relatedTarget)) {
      this.isExternalDrag = false;
    }
  }

  onExternalDrop(event: DragEvent) {
    event.preventDefault();
    this.isExternalDrag = false;
    if (this.loading) return;

    if (this.draggedPath) {
      return;
    }

    const files = event.dataTransfer?.files;

    if (!files || files.length === 0) {
      return;
    }

    const currentPath = this.getRelativePath(this.currentFolder?.path || '/');

    for (const file of Array.from(files)) {
      this.uploadFile(currentPath, file);
    }
  }

  confirmDeleteFolder(folderPath: string) {
    this.confirmationService.confirm({
      header: 'Delete Folder',
      message: 'Do you really want to delete this folder?',
      icon: 'pi pi-exclamation-triangle',
      acceptButtonStyleClass: 'p-button-danger p-button-sm',
      rejectButtonStyleClass: 'p-button-text p-button-sm',
      accept: () => this.deleteFolder(folderPath),
    });
  }

  deleteFolder(folderPath: string) {
    if (this.shareCtx) {
      this.deleteInShare(folderPath);
      return;
    }
    const relativePath = this.getRelativePath(folderPath);
    this.cloudService.deleteFolder(relativePath).subscribe({
      next: () => {
        this.navigateToFolder(this.currentFolder?.path);
        this.refreshStorageQuota();
        this.toast.success(
          'Folder deleted',
          `"${this.getNameFromPath(folderPath)}" removed.`,
        );
      },
      error: (err) =>
        this.toast.error('Delete failed', this.getErrorMessage(err)),
    });
  }
  /** Deletes an entry inside the current share (path is share-root relative). */
  private deleteInShare(path: string) {
    const ctx = this.shareCtx;
    if (!ctx) return;
    this.resourceShareService.deleteEntry(ctx.share.id, path).subscribe({
      next: () => {
        this.loadShareContent(ctx.sub);
        this.toast.success(
          'Deleted',
          `"${this.getNameFromPath(path)}" removed.`,
        );
      },
      error: (err) =>
        this.toast.error('Delete failed', this.getErrorMessage(err)),
    });
  }

  confirmDeleteFile(filePath: string) {
    const fileName = this.getNameFromPath(filePath);
    this.confirmationService.confirm({
      header: 'Delete File',
      message: `Do you really want to delete "${fileName}"?`,
      icon: 'pi pi-exclamation-triangle',
      acceptButtonStyleClass: 'p-button-danger p-button-sm',
      rejectButtonStyleClass: 'p-button-text p-button-sm',
      accept: () => this.deleteFile(filePath),
    });
  }

  deleteFile(filePath: string) {
    if (this.shareCtx) {
      this.deleteInShare(filePath);
      return;
    }
    const relativePath = this.getRelativePath(filePath);
    this.cloudService.deleteFile(relativePath).subscribe({
      next: () => {
        this.navigateToFolder(this.currentFolder?.path);
        this.refreshStorageQuota();
        this.toast.success(
          'File deleted',
          `"${this.getNameFromPath(filePath)}" removed.`,
        );
      },
      error: (err) =>
        this.toast.error('Delete failed', this.getErrorMessage(err)),
    });
  }

  openRenameFolderDialog(folderPath: string, folderName: string) {
    this.selectedFolderPathForRename = folderPath;
    this.selectedFolderNameForRename = folderName;
    this.renameFolderName = folderName;
    this.showRenameFolderDialog = true;
  }

  renameFolder() {
    const folderPath = this.selectedFolderPathForRename;
    const folderName = this.selectedFolderNameForRename;
    const newName = this.renameFolderName.trim();
    if (!folderPath || !folderName || !newName || newName === folderName)
      return;

    if (this.shareCtx) {
      const ctx = this.shareCtx;
      this.resourceShareService
        .rename(ctx.share.id, folderPath, newName)
        .subscribe({
          next: () => {
            this.showRenameFolderDialog = false;
            this.selectedFolderPathForRename = null;
            this.selectedFolderNameForRename = null;
            this.loadShareContent(ctx.sub);
            this.toast.success('Folder renamed', `Now named "${newName}".`);
          },
          error: (err) =>
            this.toast.error('Rename failed', this.getErrorMessage(err)),
        });
      return;
    }

    const relativeSource = this.getRelativePath(folderPath);
    const relativeTargetDir = this.getParentRelativePath(folderPath);
    const relativeTarget = this.joinRelativePath(relativeTargetDir, newName);

    this.cloudService
      .renameOrMoveFolder(relativeSource, relativeTarget)
      .subscribe({
        next: () => {
          this.showRenameFolderDialog = false;
          this.selectedFolderPathForRename = null;
          this.selectedFolderNameForRename = null;
          this.navigateToFolder(this.currentFolder?.path);
          this.toast.success('Folder renamed', `Now named "${newName}".`);
        },
        error: (err) =>
          this.toast.error('Rename failed', this.getErrorMessage(err)),
      });
  }

  openRenameFileDialog(file: FileDto) {
    this.selectedFileForRename = file;
    this.renameFileName = file.name;
    this.showRenameFileDialog = true;
  }

  renameFile() {
    const file = this.selectedFileForRename;
    const newName = this.renameFileName.trim();
    if (!file || !newName || newName === file.name) return;

    if (this.shareCtx) {
      const ctx = this.shareCtx;
      this.resourceShareService
        .rename(ctx.share.id, file.path, newName)
        .subscribe({
          next: () => {
            this.showRenameFileDialog = false;
            this.selectedFileForRename = null;
            this.loadShareContent(ctx.sub);
            this.toast.success('File renamed', `Now named "${newName}".`);
          },
          error: (err) =>
            this.toast.error('Rename failed', this.getErrorMessage(err)),
        });
      return;
    }

    const relativeSource = this.getRelativePath(file.path);
    const relativeTargetDir = this.getParentRelativePath(file.path);
    const relativeTarget = this.joinRelativePath(relativeTargetDir, newName);

    this.cloudService
      .renameOrMoveFile(relativeSource, relativeTarget)
      .subscribe({
        next: () => {
          this.showRenameFileDialog = false;
          this.selectedFileForRename = null;
          this.navigateToFolder(this.currentFolder?.path);
          this.toast.success('File renamed', `Now named "${newName}".`);
        },
        error: (err) =>
          this.toast.error('Rename failed', this.getErrorMessage(err)),
      });
  }

  /**
   * Hands a downloaded blob to the browser. The anchor has to be in the document
   * for Firefox to act on the click, and the object URL has to outlive it:
   * revoking in the same tick cuts larger downloads off, which for a folder
   * archive means a truncated, unreadable ZIP.
   */
  private saveBlob(blob: Blob, fileName: string): void {
    const url = window.URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = fileName;
    anchor.rel = 'noopener';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => window.URL.revokeObjectURL(url), 60_000);
  }

  downloadFile(file: FileDto, opening = false) {
    const pathKey = file.path;
    const openingKey = this.fileOpeningKey(file.path, this.shareCtx?.share.id);
    if (opening) {
      if (this.openingFilePaths.has(openingKey)) return;
      this.openingFilePaths.add(openingKey);
    }
    this.downloadingPaths.add(pathKey);
    const blob$ = this.shareCtx
      ? this.resourceShareService.downloadFile(
          this.shareCtx.share.id,
          file.path,
        )
      : this.cloudService.getFileBlob(this.getRelativePath(file.path));
    blob$
      .pipe(
        finalize(() => {
          this.downloadingPaths.delete(pathKey);
          if (opening) this.openingFilePaths.delete(openingKey);
        }),
      )
      .subscribe({
        next: (blob) => {
          this.saveBlob(blob, file.name);
          this.toast.info('Download started', `"${file.name}" is downloading.`);
        },
        error: (err) =>
          this.toast.error('Download failed', this.getErrorMessage(err)),
      });
  }

  isDownloading(path: string): boolean {
    return this.downloadingPaths.has(path);
  }

  isOpeningFile(path: string): boolean {
    const key =
      this.inSharedRoot && path.startsWith(this.SHARE_ENTRY_PREFIX)
        ? this.fileOpeningKey('', path.slice(this.SHARE_ENTRY_PREFIX.length))
        : this.fileOpeningKey(path, this.shareCtx?.share.id);
    return this.openingFilePaths.has(key);
  }

  private fileOpeningKey(path: string, shareId?: string): string {
    return shareId
      ? `share:${shareId}:${path}`
      : `own:${this.getRelativePath(path)}`;
  }

  private toFileRef(path: string, name: string): FileDto {
    return { path, name, size: 0, mimeType: '' };
  }

  downloadFileByPath(path: string, name: string) {
    this.downloadFile(this.toFileRef(path, name));
  }

  /**
   * Downloads a folder as a ZIP. Inside a share the archive has to come from the
   * share API: the path is relative to the shared folder, and the owner's
   * storage is not the recipient's to read from.
   */
  downloadFolder(folderPath: string, folderName: string) {
    const pathKey = folderPath;
    const ctx = this.shareCtx;
    const archive$ = ctx
      ? this.resourceShareService.downloadFolder(ctx.share.id, folderPath)
      : this.cloudService.getFolderArchive(this.getRelativePath(folderPath));
    this.downloadingPaths.add(pathKey);

    archive$
      .pipe(
        finalize(() => {
          this.downloadingPaths.delete(pathKey);
        }),
      )
      .subscribe({
        next: (blob) => {
          const zipName = folderName ? `${folderName}.zip` : 'archive.zip';
          this.saveBlob(blob, zipName);
          this.toast.info('Download started', `"${zipName}" is downloading.`);
        },
        error: (err) => {
          this.parseBlobError(err).subscribe((msg) => {
            this.toast.error('Download failed', msg);
          });
        },
      });
  }

  downloadCurrentFolder() {
    if (this.currentFolder) {
      const folderName =
        this.currentFolder.path === this.rootPath
          ? 'cloud-root'
          : this.getNameFromPath(this.currentFolder.path);
      this.downloadFolder(this.currentFolder.path, folderName);
    }
  }

  private parseBlobError(err: unknown): Observable<string> {
    const candidate = err as { error?: unknown };
    if (candidate && candidate.error instanceof Blob) {
      const reader = new FileReader();
      return new Observable<string>((observer) => {
        reader.onload = () => {
          try {
            const parsed = JSON.parse(reader.result as string);
            observer.next(
              parsed.message || 'Request failed. Please try again.',
            );
          } catch {
            observer.next('Request failed. Please try again.');
          }
          observer.complete();
        };
        reader.onerror = () => {
          observer.next('Request failed. Please try again.');
          observer.complete();
        };
        reader.readAsText(candidate.error as Blob);
      });
    }
    return of(this.getErrorMessage(err));
  }

  previewFileByPath(path: string, name: string) {
    this.previewFile(this.toFileRef(path, name));
  }

  updateOutline() {
    const lines = (this.fileContent || '').split('\n');
    const list: { text: string; level: number }[] = [];
    lines.forEach((line) => {
      const match = line.match(/^(#{1,6})\s+(.+)$/);
      if (match) {
        list.push({
          level: match[1].length,
          text: match[2].trim(),
        });
      }
    });
    this.outline = list;
  }

  scrollToHeading(index: number) {
    const container = document.querySelector('.markdown-preview');
    if (!container) return;
    const headings = container.querySelectorAll('h1, h2, h3, h4, h5, h6');
    if (headings && headings[index]) {
      headings[index].scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  resolveWikilink(targetName: string): FileDto | null {
    const normTarget = targetName.trim().toLowerCase().replace(/\.md$/, '');
    const matchedEntry = this.entries.find(
      (e) =>
        e.kind === 'file' &&
        (e.name.toLowerCase() === normTarget + '.md' ||
          e.name.toLowerCase() === normTarget),
    );
    if (matchedEntry) {
      return this.toFileRef(matchedEntry.path, matchedEntry.name);
    }
    return null;
  }

  handlePreviewClick(event: MouseEvent) {
    const target = event.target as HTMLElement;
    if (target && target.classList.contains('wikilink')) {
      event.preventDefault();
      const targetName = target.getAttribute('data-target');
      if (targetName) {
        const fileRef = this.resolveWikilink(targetName);
        if (fileRef) {
          this.editFile(fileRef);
        } else {
          this.toast.error(
            'File not found',
            `Could not find a Markdown file named "${targetName}" in the current folder.`,
          );
        }
      }
    }
  }

  toggleOutline(): void {
    this.outlineCollapsed = !this.outlineCollapsed;
  }

  setSplitPercent(value: number): void {
    this.splitPercent = Math.min(
      this.maxSplitPercent,
      Math.max(this.minSplitPercent, Math.round(value)),
    );
  }

  onSplitPointerDown(event: PointerEvent): void {
    this.draggingSplit = true;
    (event.target as HTMLElement | null)?.setPointerCapture?.(event.pointerId);
    event.preventDefault();
  }

  onSplitPointerMove(event: PointerEvent, container: HTMLElement): void {
    if (!this.draggingSplit) return;
    const rect = container.getBoundingClientRect();
    if (rect.width <= 0) return;
    this.setSplitPercent(((event.clientX - rect.left) / rect.width) * 100);
  }

  onSplitPointerUp(): void {
    this.draggingSplit = false;
  }

  onSplitKeydown(event: KeyboardEvent): void {
    if (event.key === 'ArrowLeft') {
      this.setSplitPercent(this.splitPercent - 5);
    } else if (event.key === 'ArrowRight') {
      this.setSplitPercent(this.splitPercent + 5);
    } else {
      return;
    }
    event.preventDefault();
  }

  onContentChange() {
    if (!this.isSavingFile) {
      this.saveStatus = this.isEditorDirty ? 'unsaved' : 'saved';
    }
    if (this.isMarkdownFile(this.newFileName)) {
      this.updateOutline();
      this.updatePreview();
    }
  }

  closeFileEditor() {
    this.cancelFileEdit();
    this.showFileEditor = false;
    this.confirmDiscardFileEditor = false;
    this.pendingEditorLeave?.(true);
    this.pendingEditorLeave = undefined;
    this.editingFile = null;
    this.newFileName = '';
    this.fileContent = '';
    this.originalFileName = '';
    this.originalFileContent = '';
    this.outline = [];
    this.saveStatus = 'saved';
    this.editorMode = 'edit';
    this.previewHtml = '';
  }

  canDeactivate(): Promise<boolean> | boolean {
    if (this.isSavingFile) return false;
    if (this.isEditorDirty) {
      this.confirmDiscardFileEditor = true;
      return new Promise<boolean>((resolve) => {
        this.pendingEditorLeave?.(false);
        this.pendingEditorLeave = resolve;
      });
    }
    return true;
  }

  /** True while the editor is open with edits that have not been saved. */
  get isEditorDirty(): boolean {
    return this.showFileEditor && this.hasUnsavedEditorChanges();
  }

  private hasUnsavedEditorChanges(): boolean {
    return (
      this.fileContent !== this.originalFileContent ||
      this.newFileName !== this.originalFileName
    );
  }

  /**
   * Close the editor, but if there are unsaved edits ask first. Used by the
   * Cancel button and by the dialog's dismiss paths so no exit silently drops
   * changes.
   */
  requestCloseFileEditor(): void {
    if (this.isSavingFile) return;
    if (!this.hasUnsavedEditorChanges()) {
      this.closeFileEditor();
      return;
    }
    this.confirmDiscardFileEditor = true;
  }

  keepEditingFile(): void {
    this.confirmDiscardFileEditor = false;
    this.pendingEditorLeave?.(false);
    this.pendingEditorLeave = undefined;
  }

  discardFileEditorChanges(): void {
    if (this.isSavingFile) return;
    this.closeFileEditor();
  }

  /**
   * The dialog was dismissed (the header close button, Esc, or a mask click),
   * which the two-way visible binding has already flipped off. Reverse it and
   * route through the same guard so a dismiss can't bypass the prompt.
   */
  onFileEditorHide(): void {
    if (this.isSavingFile) {
      this.showFileEditor = true;
      return;
    }
    if (!this.hasUnsavedEditorChanges()) {
      this.closeFileEditor();
      return;
    }
    this.showFileEditor = true;
    this.requestCloseFileEditor();
  }

  /** Native guard for a full-page leave (reload, tab close, external navigation). */
  @HostListener('window:beforeunload', ['$event'])
  warnBeforeUnload(event: BeforeUnloadEvent): void {
    if (this.isEditorDirty || this.isSavingFile) {
      event.preventDefault();
      event.returnValue = '';
    }
  }

  openCreateShareDialog(filePath: string, fileName: string, isFolder = false) {
    this.selectedFileForShare = { path: filePath, name: fileName };
    this.selectedShareIsFolder = isFolder;
    this.shareExpiryMinutes = 1440;
    this.sharePassword = '';
    this.updateGuestSharePermissions(['VIEW', 'DOWNLOAD']);
    this.showCreateShareDialog = true;
  }

  submitCreateShareLink() {
    if (
      !this.selectedFileForShare ||
      (this.selectedShareIsFolder && !this.guestSharePermissions.length)
    )
      return;

    this.creatingShareLink = true;
    const { path, name } = this.selectedFileForShare;
    const expiryMinutes = Number(this.shareExpiryMinutes);
    const neverExpires = expiryMinutes === 0;

    this.cloudService
      .createSecureSendLink(
        path,
        neverExpires ? null : expiryMinutes,
        this.sharePassword,
        undefined,
        this.selectedShareIsFolder ? this.guestSharePermissions : undefined,
      )
      .pipe(finalize(() => (this.creatingShareLink = false)))
      .subscribe({
        next: (link) => {
          this.createdShareUrl = link.shareUrl || '';
          this.showCreateShareDialog = false;
          this.showGeneratedLinkDialog = true;
          this.toast.success(
            'Share link created',
            `Link for "${name}" created successfully.`,
          );
        },
        error: (err: unknown) => {
          const status = (err as { status?: number })?.status;
          if (status === 429) {
            this.toast.error(
              'Rate limit reached',
              'Too many share links created. Please wait before trying again.',
            );
          } else {
            this.toast.error(
              'Share failed',
              this.getErrorMessage(err) || 'Could not create share link.',
            );
          }
        },
      });
  }

  copyShareUrlToClipboard() {
    if (!this.createdShareUrl) return;
    navigator.clipboard.writeText(this.createdShareUrl).then(
      () => {
        this.toast.success('Copied!', 'Share link copied to clipboard.');
      },
      () => {
        this.toast.error('Copy failed', 'Please manually copy the URL.');
      },
    );
  }

  isMarkdownFile(fileName: string): boolean {
    if (!fileName) return false;
    const ext = fileName.split('.').pop()?.toLowerCase();
    return ext === 'md' || ext === 'markdown';
  }

  private escapeHtml(str: string): string {
    return str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  updatePreview() {
    if (!this.isMarkdownFile(this.newFileName)) return;
    let rawMarkdown = this.fileContent || '';

    // Convert [[wikilink]] to clickable links with escaped target and label
    rawMarkdown = rawMarkdown.replace(/\[\[([^\]]+)\]\]/g, (_, match) => {
      const parts = match.split('|');
      const target = parts[0].trim();
      const label = (parts[1] || target).trim();
      const escapedTarget = this.escapeHtml(target);
      const escapedLabel = this.escapeHtml(label);
      return `<a class="wikilink cursor-pointer text-primary hover:underline" data-target="${escapedTarget}">${escapedLabel}</a>`;
    });

    try {
      // marked runs synchronously here, so the result is always a string.
      const dirtyHtml = marked.parse(rawMarkdown, { async: false });
      // DOMPurify strips any XSS payload; allow data-target attributes
      const cleanHtml = DOMPurify.sanitize(dirtyHtml, {
        ADD_ATTR: ['data-target'],
      });
      this.previewHtml = this.sanitizer.bypassSecurityTrustHtml(cleanHtml);
    } catch (e) {
      console.error('Error rendering markdown', e);
      this.previewHtml = '';
    }
  }

  setEditorMode(mode: 'edit' | 'preview' | 'split') {
    this.editorMode = mode;
    if (mode === 'preview' || mode === 'split') {
      this.updatePreview();
    }
  }

  onFileNameChange() {
    if (this.isMarkdownFile(this.newFileName)) {
      this.updatePreview();
    } else {
      this.editorMode = 'edit';
    }
  }

  getParentRelativePath(fullPath: string): string {
    const relative = this.getRelativePath(fullPath);
    if (!relative || relative === '/') return '/';
    const lastSlash = relative.lastIndexOf('/');
    if (lastSlash <= 0) return '/';
    return relative.substring(0, lastSlash);
  }

  private joinRelativePath(parentPath: string, name: string): string {
    if (!parentPath || parentPath === '/') return name;
    return `${parentPath}/${name}`;
  }

  formatFileSize(bytes: number): string {
    return formatFileSize(bytes);
  }

  onDragStart(event: DragEvent, path: string, isFolder: boolean) {
    this.draggedPath = path;
    this.draggedIsFolder = isFolder;
    if (event.dataTransfer) {
      event.dataTransfer.setData('text/plain', path);
      event.dataTransfer.effectAllowed = 'move';
    }
  }

  isInvalidMove(
    sourcePath: string,
    targetPath: string,
    isFolder: boolean,
  ): boolean {
    const relativeSource = this.getRelativePath(sourcePath);
    const relativeTarget = this.getRelativePath(targetPath);

    // Cannot move to the exact same path
    if (relativeSource === relativeTarget) {
      return true;
    }

    // Cannot move a folder into its own subfolder
    if (isFolder) {
      if (relativeTarget.startsWith(relativeSource + '/')) {
        return true;
      }
    }

    // Cannot move an item to its current parent folder (it's already there)
    const currentParent = this.getParentRelativePath(sourcePath);
    if (currentParent === relativeTarget) {
      return true;
    }

    return false;
  }

  onDragOver(event: DragEvent, path: string, isFolder: boolean) {
    if (!this.draggedPath) return;

    if (
      isFolder &&
      !this.isInvalidMove(this.draggedPath, path, this.draggedIsFolder)
    ) {
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
      this.draggedOverPath = path;
    }
  }

  onDragLeave() {
    this.draggedOverPath = null;
  }

  onDragEnd() {
    this.draggedPath = null;
    this.draggedOverPath = null;
  }

  async onDrop(event: DragEvent, targetFolderPath?: string | null) {
    event.preventDefault();
    this.draggedOverPath = null;
    if (this.loading) return;
    if (!this.draggedPath) return;

    const targetPath = targetFolderPath || this.currentFolder?.path;
    if (!targetPath) return;

    if (
      this.isInvalidMove(this.draggedPath, targetPath, this.draggedIsFolder)
    ) {
      if (
        this.draggedIsFolder &&
        (this.getRelativePath(targetPath) ===
          this.getRelativePath(this.draggedPath) ||
          this.getRelativePath(targetPath).startsWith(
            this.getRelativePath(this.draggedPath) + '/',
          ))
      ) {
        this.toast.error(
          'Invalid move',
          'Cannot move a folder into itself or its own subfolder.',
        );
      }
      this.draggedPath = null;
      return;
    }

    const relativeSource = this.getRelativePath(this.draggedPath);
    const relativeTarget = this.getRelativePath(targetPath);

    try {
      if (this.draggedIsFolder) {
        await firstValueFrom(
          this.cloudService.renameOrMoveFolder(
            relativeSource,
            this.joinRelativePath(
              relativeTarget,
              this.getNameFromPath(this.draggedPath),
            ),
          ),
        );
      } else {
        await firstValueFrom(
          this.cloudService.renameOrMoveFile(
            relativeSource,
            this.joinRelativePath(
              relativeTarget,
              this.getNameFromPath(this.draggedPath),
            ),
          ),
        );
      }
      this.reloadCurrentFolder();
      this.toast.success('Item moved', 'Move completed successfully.');
    } catch (err: unknown) {
      this.toast.error('Move failed', this.getErrorMessage(err));
    } finally {
      this.draggedPath = null;
    }
  }

  onBreadcrumbDragOver(event: DragEvent, path?: string) {
    if (!this.draggedPath || !path) return;

    if (!this.isInvalidMove(this.draggedPath, path, this.draggedIsFolder)) {
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
      this.draggedOverPath = path;
    }
  }

  async onBreadcrumbDrop(event: DragEvent, targetPath?: string) {
    event.preventDefault();
    this.draggedOverPath = null;
    if (this.loading) return;
    if (!this.draggedPath || !targetPath) return;

    if (
      this.isInvalidMove(this.draggedPath, targetPath, this.draggedIsFolder)
    ) {
      this.draggedPath = null;
      return;
    }

    const relativeSource = this.getRelativePath(this.draggedPath);
    const relativeTarget = this.getRelativePath(targetPath);

    try {
      if (this.draggedIsFolder) {
        await firstValueFrom(
          this.cloudService.renameOrMoveFolder(
            relativeSource,
            this.joinRelativePath(
              relativeTarget,
              this.getNameFromPath(this.draggedPath),
            ),
          ),
        );
      } else {
        await firstValueFrom(
          this.cloudService.renameOrMoveFile(
            relativeSource,
            this.joinRelativePath(
              relativeTarget,
              this.getNameFromPath(this.draggedPath),
            ),
          ),
        );
      }
      this.reloadCurrentFolder();
      this.toast.success('Item moved', 'Move completed successfully.');
    } catch (err: unknown) {
      this.toast.error('Move failed', this.getErrorMessage(err));
    } finally {
      this.draggedPath = null;
    }
  }

  getNameFromPath(path: string): string {
    const normalized = path.replace(/\\/g, '/');
    const parts = normalized.split('/');
    return parts[parts.length - 1];
  }

  reloadCurrentFolder() {
    if (this.currentFolder) {
      this.navigateToFolder(this.currentFolder.path);
      this.refreshStorageQuota();
    } else {
      this.loadRootFolder();
    }
  }

  openMoveDialog(entries: CloudEntry[]): void {
    // A running move still reads its items; don't swap them out underneath it.
    if (this.moving) return;
    const movable = entries.filter(
      (entry) => entry.path !== this.SHARED_ROOT_TOKEN,
    );
    // Items inside a selected folder travel with it (e.g. `Docs` and
    // `Docs/a.txt` picked together in search results), so drop them here.
    const folderPaths = movable
      .filter((entry) => entry.kind === 'folder')
      .map((entry) => this.getRelativePath(entry.path));
    this.moveItems = movable
      .filter((entry) => {
        const relative = this.getRelativePath(entry.path);
        return !folderPaths.some(
          (folder) => folder !== '/' && relative.startsWith(folder + '/'),
        );
      })
      .map((entry) => ({
        path: entry.path,
        name: entry.name,
        kind: entry.kind,
      }));
    if (!this.moveItems.length) return;
    this.showMoveDialog = true;
  }

  /**
   * Moves the picked items one at a time with the same calls as drag and drop.
   * Names already in the target are skipped up front; every other failure is
   * collected so one error doesn't stop the remaining moves.
   */
  async onMoveConfirmed({
    targetPath,
    existingNames,
  }: MoveConfirmedEvent): Promise<void> {
    if (this.moving) return;
    this.moving = true;
    const items = [...this.moveItems];

    const relativeTarget = this.getRelativePath(targetPath);
    const targetName =
      relativeTarget === '/' ? 'My files' : this.getNameFromPath(targetPath);
    const takenNames = new Set(existingNames);
    const problems: string[] = [];
    let movedCount = 0;

    for (const item of items) {
      const name = this.getNameFromPath(item.path);
      const isFolder = item.kind === 'folder';

      if (this.isInvalidMove(item.path, targetPath, isFolder)) {
        problems.push(`"${name}" can't be moved to ${targetName}.`);
        continue;
      }
      if (takenNames.has(name)) {
        problems.push(`"${name}" already exists in ${targetName}.`);
        continue;
      }
      takenNames.add(name);

      const relativeSource = this.getRelativePath(item.path);
      const destination = this.joinRelativePath(relativeTarget, name);
      try {
        await firstValueFrom(
          isFolder
            ? this.cloudService.renameOrMoveFolder(relativeSource, destination)
            : this.cloudService.renameOrMoveFile(relativeSource, destination),
        );
        movedCount++;
      } catch (err: unknown) {
        problems.push(`"${name}": ${this.getErrorMessage(err)}`);
      }
    }

    this.moving = false;
    this.showMoveDialog = false;
    this.selectedEntries = [];
    if (movedCount > 0) {
      this.reloadCurrentFolder();
    }

    const total = items.length;
    if (!problems.length) {
      this.toast.success(
        total === 1 ? 'Item moved' : 'Items moved',
        total === 1
          ? `Moved "${this.getNameFromPath(items[0].path)}" to ${targetName}.`
          : `Moved ${total} items to ${targetName}.`,
      );
    } else if (movedCount > 0) {
      this.toast.warn(
        'Some items were not moved',
        `Moved ${movedCount} of ${total} to ${targetName}. ${problems.join(' ')}`,
      );
    } else {
      this.toast.error('Move failed', problems.join(' '));
    }
  }

  private readonly renewablePreviewExt = new Set([
    'mp4',
    'webm',
    'mov',
    'ogg',
    'ogv',
    'mp3',
    'wav',
    'flac',
    'm4a',
    'aac',
  ]);

  previewFile(file: FileDto, previewTab?: Window | null) {
    const openingKey = this.fileOpeningKey(file.path);
    if (this.openingFilePaths.has(openingKey)) return;
    const ext = file.name.split('.').pop()?.toLowerCase();
    const textExt = ['txt', 'md', 'json', 'xml', 'log'];

    if (ext === 'pdf') {
      this.cancelFileEdit();
      this.openPdf(
        file.path,
        () => this.cloudService.getFileView(this.getRelativePath(file.path)),
        previewTab,
      );
    } else if (ext && tabPreviewExtensions.has(ext)) {
      this.cancelFileEdit();
      // window.open is called synchronously, inside the click handler's call
      // stack, and only pointed at a real URL once the token arrives. Opening
      // it after the async response instead would land outside the original
      // user gesture and get blocked as a popup by some browsers.
      const tab =
        previewTab === undefined ? window.open('', '_blank') : previewTab;
      if (!tab) {
        this.toast.error(
          'Preview blocked',
          'Allow popups to open this file preview.',
        );
        return;
      }
      this.openingFilePaths.add(openingKey);
      const relativePath = this.getRelativePath(file.path);
      this.cloudService
        .createMediaPreview(relativePath, this.renewablePreviewExt.has(ext))
        .pipe(
          tap(({ url, previewId, expiresIn }) => {
            if (tab.closed) return;
            tab.location.href = url;
            if (previewId) this.keepMediaPreviewOpen(tab, previewId, expiresIn);
          }),
          take(1),
          finalize(() => this.openingFilePaths.delete(openingKey)),
        )
        .subscribe({
          error: (err) => {
            if (tab.closed) return;
            tab.close();
            this.toast.error('Preview failed', this.getErrorMessage(err));
          },
        });
    } else if (ext && textExt.includes(ext)) {
      this.editFile(file);
    } else {
      this.cancelFileEdit();
      this.downloadFile(file, true);
    }
  }

  private openPdf(
    path: string,
    viewFile: () => Observable<Blob>,
    previewTab?: Window | null,
    shareId?: string,
  ): void {
    const openingKey = this.fileOpeningKey(path, shareId);
    if (this.openingFilePaths.has(openingKey)) return;
    const tab =
      previewTab === undefined ? window.open('', '_blank') : previewTab;
    if (!tab) {
      this.toast.error(
        'Preview blocked',
        'Allow popups to open this file preview.',
      );
      return;
    }
    this.openingFilePaths.add(openingKey);
    const preview: Observable<Blob | CloudMediaPreview> = shareId
      ? viewFile()
      : this.cloudService
          .createMediaPreview(this.getRelativePath(path), true)
          .pipe(
            switchMap((media) =>
              from(this.checkPdfStream(media.url)).pipe(map(() => media)),
            ),
            catchError(() => (tab.closed ? EMPTY : viewFile())),
          );
    preview
      .pipe(
        take(1),
        tap((result) => {
          if (tab.closed) return;
          if (!(result instanceof Blob)) {
            tab.location.href = result.url;
            if (result.previewId)
              this.keepMediaPreviewOpen(
                tab,
                result.previewId,
                result.expiresIn,
              );
            return;
          }
          const blob = result;
          if (blob.type !== 'application/pdf')
            throw new Error('The response is not a PDF.');
          const url = URL.createObjectURL(blob);
          tab.location.href = url;
          const cleanup = window.setInterval(() => {
            if (!tab.closed) return;
            URL.revokeObjectURL(url);
            window.clearInterval(cleanup);
          }, 30_000);
        }),
        finalize(() => this.openingFilePaths.delete(openingKey)),
      )
      .subscribe({
        error: (error) => {
          if (tab.closed) return;
          tab.close();
          this.toast.error('Preview failed', this.getErrorMessage(error));
        },
      });
  }

  private async checkPdfStream(url: string): Promise<void> {
    const response = await fetch(url, {
      headers: { Range: 'bytes=0-4' },
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(5_000),
    });
    const mediaType = response.headers.get('Content-Type')?.split(';')[0];
    await response.body?.cancel();
    if (response.status !== 206 || mediaType !== 'application/pdf') {
      throw new Error('The PDF stream is unavailable.');
    }
  }

  private keepMediaPreviewOpen(
    tab: Window,
    id: string,
    expiresIn: number,
  ): void {
    const interval = Math.max(250, (expiresIn * 1000) / 3);
    timer(interval, interval)
      .pipe(
        takeWhile(() => !tab.closed),
        exhaustMap(() =>
          this.cloudService
            .renewMediaPreview(id)
            .pipe(
              catchError((error) =>
                [401, 403, 404].includes(error.status)
                  ? throwError(() => error)
                  : EMPTY,
              ),
            ),
        ),
      )
      .subscribe({
        error: () => {
          if (!tab.closed)
            this.toast.error(
              'Preview session ended',
              'Reopen the preview to continue.',
            );
        },
      });
  }

  openChecksumDialog(file: { path: string; name: string }): void {
    if (!file) return;
    const requestId = ++this.checksumRequestId;
    this.selectedFileForChecksum = { name: file.name, path: file.path };
    this.showChecksumDialog = true;
    this.checksumLoading = true;
    this.checksumError = undefined;
    this.checksumResult = undefined;
    this.expectedHash = '';
    this.copiedHashState = false;

    const relativePath = this.getRelativePath(file.path);
    this.cloudService.getFileChecksum(relativePath).subscribe({
      next: (result) => {
        if (requestId !== this.checksumRequestId || !this.showChecksumDialog)
          return;
        this.checksumResult = result;
        this.checksumLoading = false;
      },
      error: (err) => {
        if (requestId !== this.checksumRequestId || !this.showChecksumDialog)
          return;
        this.checksumLoading = false;
        const msg = this.getErrorMessage(err);
        this.checksumError = msg;
        this.toast.error('Checksum Calculation Failed', msg);
      },
    });
  }

  onChecksumDialogHide(): void {
    this.checksumRequestId++;
    this.showChecksumDialog = false;
    this.checksumLoading = false;
    this.checksumError = undefined;
    this.checksumResult = undefined;
    this.selectedFileForChecksum = null;
    this.expectedHash = '';
    this.copiedHashState = false;
  }

  copyChecksumToClipboard(): void {
    if (!this.checksumResult?.checksum) return;
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      navigator.clipboard
        .writeText(this.checksumResult.checksum)
        .then(() => {
          this.copiedHashState = true;
          this.toast.success(
            'Checksum Copied',
            'SHA-256 checksum copied to clipboard.',
          );
          setTimeout(() => {
            this.copiedHashState = false;
          }, 2000);
        })
        .catch(() => {
          this.toast.error(
            'Copy Failed',
            'Failed to copy checksum to clipboard.',
          );
        });
    } else {
      this.toast.error('Copy Failed', 'Clipboard API not supported.');
    }
  }

  get hashMatchStatus(): 'empty' | 'match' | 'mismatch' {
    if (!this.expectedHash || !this.expectedHash.trim()) return 'empty';
    if (!this.checksumResult?.checksum) return 'empty';
    const expected = this.expectedHash.trim().toLowerCase();
    const computed = this.checksumResult.checksum.trim().toLowerCase();
    return expected === computed ? 'match' : 'mismatch';
  }
}
