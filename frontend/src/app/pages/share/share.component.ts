import { CommonModule } from '@angular/common';
import { HttpErrorResponse, HttpEventType } from '@angular/common/http';
import { Component, OnDestroy, OnInit, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import { ActivatedRoute } from '@angular/router';
import { MenuItem } from 'primeng/api';
import { Menu, MenuModule } from 'primeng/menu';
import { ButtonModule } from 'primeng/button';
import { DialogModule } from 'primeng/dialog';
import { InputTextModule } from 'primeng/inputtext';
import { TableModule } from 'primeng/table';
import { TooltipModule } from 'primeng/tooltip';
import { finalize, from, Observable, of, Subscription, switchMap } from 'rxjs';
import { FolderContentItemDto } from '../../models/dtos/FolderContentItemDto';
import {
  effectiveGuestPermissions,
  GuestPermission,
  GuestShareMode,
  PublicShareDto,
} from '../../models/dtos/SecureSendLinkDto';
import { PublicShareService } from '../../services/public-share.service';
import { formatFileSize } from '../../core/utils/file-size.util';

/** Largest file a guest may add; the backend enforces the same limit. */
export const GUEST_UPLOAD_LIMIT_BYTES = 25 * 1024 * 1024;

/** Without download rights only what the server will show inline can be previewed. */
const VIEW_ONLY_TEXT_EXTENSIONS = ['txt', 'md'];
const GUEST_EDITOR_LIMIT_BYTES = 1024 * 1024;

/** One file a guest has picked or dropped, and how far its upload has come. */
export interface GuestUpload {
  id: number;
  file: File;
  folderPath?: string;
  status: 'queued' | 'uploading' | 'done' | 'failed';
  /** 0–100 while uploading. */
  progress: number;
  error?: string;
}

type GuestMutationType = 'create' | 'edit' | 'rename' | 'replace' | 'trash';

interface GuestMutation {
  type: GuestMutationType;
  path: string;
  entry?: FolderContentItemDto;
}

/** A short statement of what the recipient may do with the link. */
export interface SharePermission {
  icon: string;
  label: string;
}

/** How a previewed file is rendered; anything else is offered as a download. */
type PreviewKind = 'image' | 'text' | 'pdf';

/** How long a download's object URL is kept alive after the click. */
const OBJECT_URL_LIFETIME_MS = 60_000;
const PREVIEW_LOAD_ERROR =
  'The preview could not be loaded. You can download the file instead.';

/** Kept in step with what the cloud view previews and opens in its editor. */
const IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'gif', 'bmp', 'webp', 'avif'];
const TEXT_EXTENSIONS = [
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
  'yml',
  'yaml',
  'java',
  'py',
  'sql',
];

interface Preview {
  name: string;
  path: string;
  kind: PreviewKind;
  /** Object URL of an image. A blob: URL passes Angular's URL sanitizer as it is. */
  imageUrl?: string;
  /** The same object URL, trusted for the frame a PDF is rendered in. */
  pdfUrl?: SafeResourceUrl;
  /** Decoded content, for text previews. */
  text?: string;
}

/**
 * Landing page a share link points at. Recipients have no account, so this page never talks to an
 * authenticated endpoint and never redirects to the login screen.
 *
 * A file link previews or downloads the file. A folder link opens a browser instead: the
 * recipient walks the tree, previews or downloads individual files, and can take the current folder as
 * a ZIP. The password, where there is one, is held in memory and sent with every request — an
 * anonymous recipient has no session to keep it in.
 */
@Component({
  selector: 'app-share',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    ButtonModule,
    DialogModule,
    InputTextModule,
    MenuModule,
    TableModule,
    TooltipModule,
  ],
  templateUrl: './share.component.html',
  styleUrl: './share.component.scss',
})
export class ShareComponent implements OnInit, OnDestroy {
  private readonly route = inject(ActivatedRoute);
  private readonly publicShareService = inject(PublicShareService);
  private readonly sanitizer = inject(DomSanitizer);

  share: PublicShareDto | null = null;
  loading = true;
  unavailable = false;
  downloading = false;
  password = '';
  passwordError = '';
  downloadError = '';

  readonly uploadLimitBytes = GUEST_UPLOAD_LIMIT_BYTES;
  uploads: GuestUpload[] = [];
  dragActive = false;
  private uploadSequence = 0;
  private uploadRun?: Subscription;
  private destroyed = false;
  /** Set once the guest has been let in, so the open is logged only once. */
  private openRecorded = false;

  get mode(): GuestShareMode {
    return this.share?.mode ?? 'READ_ONLY';
  }

  private get rights(): GuestPermission[] {
    return effectiveGuestPermissions(this.share ?? {});
  }

  private get simpleReadShare(): boolean {
    return this.rights.length === 2 && this.canView && this.canDownload;
  }

  get canView(): boolean {
    return this.rights.includes('VIEW');
  }

  get canDownload(): boolean {
    return this.rights.includes('DOWNLOAD');
  }

  get canUpload(): boolean {
    return this.rights.includes('UPLOAD');
  }

  get canCreateFolder(): boolean {
    return this.rights.includes('CREATE_FOLDER');
  }

  get canRename(): boolean {
    return this.rights.includes('RENAME');
  }

  get canReplace(): boolean {
    return this.rights.includes('REPLACE');
  }

  get canTrash(): boolean {
    return this.rights.includes('DELETE');
  }

  /** A drop-only link: the guest sees an upload card and nothing of the folder. */
  get isUploadOnly(): boolean {
    return this.isFolder && !this.canView;
  }

  get uploading(): boolean {
    return this.uploads.some((upload) => upload.status === 'uploading');
  }

  get completedUploads(): number {
    return this.uploads.filter((upload) => upload.status === 'done').length;
  }

  get permissions(): SharePermission[] {
    if (!this.share) return [];
    const list: SharePermission[] = [];
    if (!this.isFolder && this.canPreviewFile)
      list.push({ icon: 'pi-eye', label: 'Preview file' });
    if (this.isFolder && this.canView)
      list.push({ icon: 'pi-eye', label: 'Browse and preview' });
    if (this.canDownload) list.push({ icon: 'pi-download', label: 'Download' });
    if (this.canUpload) list.push({ icon: 'pi-upload', label: 'Add files' });
    if (this.canCreateFolder)
      list.push({ icon: 'pi-folder-plus', label: 'Create folders' });
    if (this.canRename) list.push({ icon: 'pi-pencil', label: 'Rename items' });
    if (this.canReplace)
      list.push({ icon: 'pi-file-edit', label: 'Edit or replace files' });
    if (this.canTrash)
      list.push({ icon: 'pi-trash', label: 'Move items to Trash' });
    return list;
  }

  entryActions: MenuItem[] = [];
  activeEntryPath: string | null = null;

  hasEntryActions(entry: FolderContentItemDto): boolean {
    return (
      this.canRename ||
      this.canTrash ||
      (!entry.directory && (this.canDownload || this.canReplace))
    );
  }

  openEntryActions(
    event: Event,
    menu: Menu,
    entry: FolderContentItemDto,
  ): void {
    if (menu.visible) {
      menu.toggle(event);
      return;
    }
    this.entryActions = this.getEntryActions(entry);
    this.activeEntryPath = entry.path;
    if (this.entryActions.length) menu.toggle(event);
  }

  getEntryActions(entry: FolderContentItemDto): MenuItem[] {
    const actions: MenuItem[] = [];
    if (this.canEditEntry(entry)) {
      actions.push({
        label: 'Edit text',
        icon: 'pi pi-file-edit',
        command: () => this.beginMutation('edit', entry),
      });
    }
    if (!entry.directory && this.canDownload) {
      actions.push({
        label: 'Download',
        icon: 'pi pi-download',
        disabled: !!this.downloadingPath,
        command: () => this.downloadEntry(entry),
      });
    }
    if (this.canRename) {
      actions.push({
        label: 'Rename',
        icon: 'pi pi-pencil',
        command: () => this.beginMutation('rename', entry),
      });
    }
    if (!entry.directory && this.canReplace) {
      actions.push({
        label: 'Replace file',
        icon: 'pi pi-sync',
        command: () => this.beginMutation('replace', entry),
      });
    }
    if (this.canTrash) {
      actions.push({
        label: 'Move to Trash',
        icon: 'pi pi-trash',
        styleClass: 'guest-trash-action',
        command: () => this.beginMutation('trash', entry),
      });
    }
    return actions;
  }

  canEditEntry(entry?: FolderContentItemDto): boolean {
    return Boolean(
      entry &&
      !entry.directory &&
      entry.size <= GUEST_EDITOR_LIMIT_BYTES &&
      this.canView &&
      this.canReplace &&
      this.previewKind(entry.name) === 'text',
    );
  }

  get previewEditableEntry(): FolderContentItemDto | undefined {
    const entry = this.entries.find(({ path }) => path === this.preview?.path);
    return this.canEditEntry(entry) ? entry : undefined;
  }

  editPreview(entry: FolderContentItemDto): void {
    this.closePreview();
    this.beginMutation('edit', entry);
  }

  /** Folder link state. `opened` means a listing was accepted, password and all. */
  opened = false;
  browsing = false;
  entries: FolderContentItemDto[] = [];
  path = '';
  downloadingPath: string | null = null;
  archiving = false;

  showPreview = false;
  preview: Preview | null = null;
  imageZoom: 'fit' | 100 | 200 = 'fit';
  imageSize: { width: number; height: number } | null = null;
  previewLoading = false;
  previewError = '';
  private previewObjectUrl: string | null = null;
  private previewRequest?: Subscription;

  /** Counts listings so a late response can tell it has been overtaken. */
  private listingId = 0;
  private token = '';

  ngOnInit(): void {
    this.token = this.route.snapshot.paramMap.get('token') ?? '';
    if (!this.token) {
      this.loading = false;
      this.unavailable = true;
      return;
    }

    this.publicShareService
      .describe(this.token)
      .pipe(finalize(() => (this.loading = false)))
      .subscribe({
        next: (share) => {
          this.share = share;
          // An unprotected folder needs no interaction before it can be shown.
          // A file request keeps its landing card, which explains what it is.
          if (this.isFolder && !share.passwordProtected && this.canView) {
            this.unlockFolder();
          }
        },
        error: () => (this.unavailable = true),
      });
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    this.closePreview();
    this.uploadRun?.unsubscribe();
  }

  get isFolder(): boolean {
    return this.share?.resourceType === 'FOLDER';
  }

  /** Trail of the current position inside the shared folder, its root first. */
  get breadcrumbs(): { label: string; path: string }[] {
    const parts = this.path ? this.path.split('/') : [];
    return [
      { label: this.share?.fileName ?? 'Shared folder', path: '' },
      ...parts.map((label, index) => ({
        label,
        path: parts.slice(0, index + 1).join('/'),
      })),
    ];
  }

  /** Opens the folder link, or a folder inside it. Doubles as the password check. */
  openFolder(path: string): void {
    // Clicking through folders faster than the server answers must not let an
    // earlier, slower listing overwrite the folder now on screen.
    const requestId = ++this.listingId;
    this.browsing = true;
    this.downloadError = '';
    this.publicShareService
      .content(this.token, path, this.passwordOrUndefined)
      .pipe(
        finalize(() => {
          if (requestId === this.listingId) this.browsing = false;
        }),
      )
      .subscribe({
        next: (entries) => {
          if (requestId !== this.listingId) {
            return;
          }
          this.entries = entries;
          this.path = path;
          this.opened = true;
          this.passwordError = '';
          this.recordOpen();
        },
        error: (error: HttpErrorResponse) => {
          if (requestId === this.listingId) {
            this.handleBrowseError(error);
          }
        },
      });
  }

  onEntryOpen(entry: FolderContentItemDto): void {
    if (entry.directory) {
      this.openFolder(entry.path);
      return;
    }
    const kind = this.previewKind(entry.name);
    if (kind) {
      this.openPreview(entry.name, entry.path, kind);
      return;
    }
    if (this.canDownload) {
      this.downloadEntry(entry);
    } else {
      this.downloadError =
        'This file type cannot be shown in the browser, and the owner has not allowed downloads.';
    }
  }

  /** Whether a row can be acted on at all: opened, previewed or downloaded. */
  canOpenEntry(entry: FolderContentItemDto): boolean {
    return (
      entry.directory || this.canDownload || !!this.previewKind(entry.name)
    );
  }

  downloadEntry(entry: FolderContentItemDto): void {
    if (this.downloadingPath) {
      return;
    }
    if (!this.needsPasswordHeader) {
      this.streamFromBrowser(entry.path, entry.name, false);
      return;
    }
    this.downloadingPath = entry.path;
    this.downloadError = '';
    this.publicShareService
      .download(this.token, this.passwordOrUndefined, entry.path)
      .pipe(finalize(() => (this.downloadingPath = null)))
      .subscribe({
        next: (response) => this.saveBlob(response.body, entry.name),
        error: (error: HttpErrorResponse) => this.handleDownloadError(error),
      });
  }

  /** Downloads the folder currently being viewed, with everything below it. */
  downloadCurrentFolder(): void {
    if (this.archiving) {
      return;
    }
    const name = `${this.breadcrumbs[this.breadcrumbs.length - 1].label}.zip`;
    if (!this.needsPasswordHeader) {
      this.streamFromBrowser(this.path, name, true);
      return;
    }
    this.archiving = true;
    this.downloadError = '';
    this.publicShareService
      .downloadFolder(this.token, this.path, this.passwordOrUndefined)
      .pipe(finalize(() => (this.archiving = false)))
      .subscribe({
        next: (response) => this.saveBlob(response.body, name),
        error: (error: HttpErrorResponse) => this.handleDownloadError(error),
      });
  }

  get canPreviewFile(): boolean {
    return (
      !!this.share && !this.isFolder && !!this.previewKind(this.share.fileName)
    );
  }

  submitSharePassword(): void {
    if (this.isFolder) {
      this.unlockFolder();
    } else if (this.canPreviewFile) {
      this.previewSharedFile();
    } else {
      this.download();
    }
  }

  get previewPdfUrl(): string | null {
    return this.preview?.pdfUrl ? this.previewObjectUrl : null;
  }

  previewSharedFile(): void {
    if (!this.share || this.isFolder || !this.hasRequiredPassword()) return;
    const kind = this.previewKind(this.share.fileName);
    if (kind) this.openPreview(this.share.fileName, '', kind);
  }

  private openPreview(name: string, path: string, kind: PreviewKind): void {
    this.previewRequest?.unsubscribe();
    this.releasePreviewUrl();
    this.passwordError = '';
    this.downloadError = '';
    this.previewError = '';
    this.previewLoading = true;
    this.imageZoom = 'fit';
    this.imageSize = null;
    this.preview = { name, path, kind };
    this.showPreview = true;
    this.previewRequest = this.publicShareService
      .view(this.token, path, this.passwordOrUndefined)
      .pipe(
        switchMap((blob) => (kind === 'text' ? from(blob.text()) : of(blob))),
        finalize(() => (this.previewLoading = false)),
      )
      .subscribe({
        next: (content) => this.renderPreview(content, { name, path, kind }),
        error: (error: HttpErrorResponse) => {
          if (error.status === 401 || error.status === 404) {
            this.closePreview();
            this.handleBrowseError(error);
          } else if (error.status === 403) {
            this.previewError =
              'The owner only allows previews of images, PDFs and plain text for this link.';
          } else {
            this.previewError = PREVIEW_LOAD_ERROR;
          }
        },
      });
  }

  onPreviewImageError(imageUrl: string): void {
    if (imageUrl !== this.previewObjectUrl) return;
    this.releasePreviewUrl();
    this.previewError = PREVIEW_LOAD_ERROR;
  }

  onPreviewImageLoad(image: HTMLImageElement): void {
    if (image.src !== this.previewObjectUrl) return;
    this.imageSize = { width: image.naturalWidth, height: image.naturalHeight };
  }

  get previewImageWidth(): number | null {
    return this.imageZoom === 'fit' || !this.imageSize
      ? null
      : (this.imageSize.width * this.imageZoom) / 100;
  }

  closePreview(): void {
    this.previewRequest?.unsubscribe();
    this.previewRequest = undefined;
    this.releasePreviewUrl();
    this.preview = null;
    this.showPreview = false;
    this.previewError = '';
  }

  /** Downloads what is currently being previewed, straight from the preview. */
  downloadPreviewed(): void {
    if (!this.isFolder) {
      this.download();
      return;
    }
    const previewed = this.entries.find(
      (entry) => entry.path === this.preview?.path,
    );
    if (previewed) {
      this.downloadEntry(previewed);
    }
  }

  download(): void {
    if (this.downloading || !this.hasRequiredPassword()) return;
    if (!this.needsPasswordHeader) {
      this.streamFromBrowser('', this.share?.fileName ?? 'download', false);
      return;
    }

    this.downloading = true;
    this.passwordError = '';
    this.downloadError = '';

    this.publicShareService
      .download(this.token, this.passwordOrUndefined)
      .pipe(finalize(() => (this.downloading = false)))
      .subscribe({
        next: (response) => this.saveBlob(response.body, this.share?.fileName),
        error: (error: HttpErrorResponse) => this.handleDownloadError(error),
      });
  }

  /** Opens a folder after a guest explicitly continues past the link landing page. */
  unlockFolder(): void {
    if (this.browsing || !this.hasRequiredPassword()) return;
    if (this.simpleReadShare) {
      this.openFolder('');
      return;
    }

    this.browsing = true;
    this.downloadError = '';
    this.publicShareService
      .open(this.token, this.passwordOrUndefined)
      .pipe(finalize(() => (this.browsing = false)))
      .subscribe({
        next: () => {
          this.openRecorded = true;
          this.passwordError = '';
          if (this.canView) this.openFolder('');
          else this.opened = true;
        },
        error: (error: HttpErrorResponse) => this.handleBrowseError(error),
      });
  }

  mutation: GuestMutation | null = null;
  mutationName = '';
  replacementFile: File | null = null;
  replacementRevision = '';
  mutationLoading = false;
  mutationError = '';
  mutationMessage = '';
  editText = '';
  editOriginal = '';
  confirmDiscard = false;
  private editBom = '';
  private editLineEnding = '\n';
  readonly mutationLabels = {
    create: 'Create folder',
    edit: 'Edit text',
    rename: 'Rename item',
    replace: 'Replace file',
    trash: 'Move to Trash',
  };

  beginMutation(type: GuestMutationType, entry?: FolderContentItemDto): void {
    const allowed = {
      create: this.canCreateFolder,
      edit: this.canEditEntry(entry),
      rename: this.canRename,
      replace: this.canReplace && !entry?.directory,
      trash: this.canTrash,
    };
    if (!allowed[type] || !this.hasRequiredPassword()) return;

    const action = { type, path: entry?.path ?? this.path, entry };
    this.mutation = action;
    this.mutationName = type === 'rename' ? (entry?.name ?? '') : '';
    this.replacementFile = null;
    this.replacementRevision = '';
    this.mutationError = '';
    this.mutationMessage = '';
    this.confirmDiscard = false;
    this.editText = '';
    this.editOriginal = '';
    if (type === 'edit') {
      this.loadEditor(action);
      return;
    }
    if (type !== 'replace') return;

    this.mutationLoading = true;
    this.publicShareService
      .revision(this.token, action.path, this.passwordOrUndefined)
      .subscribe({
        next: (response) => {
          if (this.mutation !== action) return;
          this.mutationLoading = false;
          this.replacementRevision = response.headers.get('ETag') ?? '';
          if (!this.replacementRevision)
            this.mutationError = 'Could not load the current file revision.';
        },
        error: () => {
          if (this.mutation !== action) return;
          this.mutationLoading = false;
          this.mutationError = 'Could not load the current file revision.';
        },
      });
  }

  private loadEditor(action: GuestMutation): void {
    this.mutationLoading = true;
    this.publicShareService
      .editSnapshot(this.token, action.path, this.passwordOrUndefined)
      .pipe(
        switchMap(async ({ body, headers }) => {
          const revision = headers.get('ETag');
          if (!body || !revision || body.size > GUEST_EDITOR_LIMIT_BYTES) {
            throw new Error('Editor snapshot unavailable');
          }
          const text = new TextDecoder('utf-8', {
            fatal: true,
            ignoreBOM: true,
          }).decode(await body.arrayBuffer());
          if (text.includes('\0')) throw new Error('Binary content');
          return { text, revision };
        }),
        finalize(() => {
          if (this.mutation === action) this.mutationLoading = false;
        }),
      )
      .subscribe({
        next: ({ text, revision }) => {
          if (this.mutation !== action) return;
          this.editBom = text.startsWith('\uFEFF') ? '\uFEFF' : '';
          this.editLineEnding =
            /\r\n/.test(text) && !/(?<!\r)\n|\r(?!\n)/.test(text)
              ? '\r\n'
              : '\n';
          this.editText = text
            .slice(this.editBom.length)
            .replace(/\r\n?/g, '\n');
          this.editOriginal = this.editText;
          this.replacementRevision = revision;
        },
        error: (error: unknown) => {
          if (this.mutation !== action) return;
          this.mutationError =
            error instanceof HttpErrorResponse && error.status === 403
              ? 'This link no longer allows access to this file.'
              : 'Could not open this file for editing. The editor supports UTF-8 text up to 1 MiB.';
        },
      });
  }

  get editDirty(): boolean {
    return (
      this.mutation?.type === 'edit' && this.editText !== this.editOriginal
    );
  }

  private get editedContent(): string {
    return this.editBom + this.editText.replace(/\n/g, this.editLineEnding);
  }

  get editTooLarge(): boolean {
    return (
      this.editDirty &&
      new Blob([this.editedContent]).size > GUEST_EDITOR_LIMIT_BYTES
    );
  }

  setReplacementFile(input: HTMLInputElement): void {
    this.replacementFile = input.files?.item(0) ?? null;
    this.mutationError = this.replacementFile
      ? (this.validateUpload(this.replacementFile) ?? '')
      : '';
  }

  get canSubmitMutation(): boolean {
    if (!this.mutation || this.mutationLoading) return false;
    switch (this.mutation.type) {
      case 'create':
      case 'rename':
        return Boolean(this.mutationName.trim());
      case 'edit':
        return Boolean(
          this.replacementRevision && this.editDirty && !this.editTooLarge,
        );
      case 'replace':
        return Boolean(
          this.replacementRevision &&
          this.replacementFile &&
          !this.validateUpload(this.replacementFile),
        );
      case 'trash':
        return true;
    }
  }

  closeMutation(): void {
    if (this.mutationLoading) return;
    if (this.editDirty && !this.confirmDiscard) {
      this.confirmDiscard = true;
      return;
    }
    this.mutation = null;
  }

  submitMutation(): void {
    const action = this.mutation;
    if (!action || !this.canSubmitMutation) return;
    const { type, path } = action;
    const password = this.passwordOrUndefined;
    const name = this.mutationName.trim();
    let request: Observable<void>;
    switch (type) {
      case 'create':
        request = this.publicShareService.createFolder(
          this.token,
          path,
          name,
          password,
        );
        break;
      case 'rename':
        request = this.publicShareService.renameEntry(
          this.token,
          path,
          name,
          password,
        );
        break;
      case 'edit':
      case 'replace': {
        const file =
          type === 'edit' && action.entry
            ? new File([this.editedContent], action.entry.name, {
                type: 'text/plain;charset=utf-8',
              })
            : this.replacementFile;
        if (!file) return;
        request = this.publicShareService.replaceFile(
          this.token,
          path,
          this.replacementRevision,
          file,
          password,
        );
        break;
      }
      case 'trash':
        request = this.publicShareService.trashEntry(
          this.token,
          path,
          password,
        );
        break;
    }
    this.mutationLoading = true;
    this.mutationError = '';
    request.pipe(finalize(() => (this.mutationLoading = false))).subscribe({
      next: () => {
        this.mutation = null;
        this.openFolder(this.path);
        this.mutationMessage = {
          create: 'Folder created.',
          edit: 'File saved.',
          rename: 'Item renamed.',
          replace: 'File replaced.',
          trash: 'Item moved to the owner’s Trash.',
        }[type];
      },
      error: (error: HttpErrorResponse) => {
        if (
          type === 'edit' &&
          [401, 403, 404, 409, 412].includes(error.status)
        ) {
          this.replacementRevision = '';
          this.mutationError =
            error.status === 409 || error.status === 412
              ? 'Someone changed this file. Copy your draft before reopening the file.'
              : 'This file can no longer be saved. You can still copy your draft.';
        } else if (error.status === 401 || error.status === 404) {
          this.mutation = null;
          this.handleBrowseError(error);
        } else if (error.status === 409 || error.status === 412) {
          if (type === 'replace') this.replacementRevision = '';
          this.mutationError =
            'The item changed or the name is already in use. Refresh and try again.';
        } else if (error.status === 403) {
          this.mutationError = 'This link no longer allows that action.';
        } else {
          this.mutationError =
            'The change could not be saved. Check the name or file size and try again.';
        }
      },
    });
  }

  onFilesPicked(input: HTMLInputElement): void {
    if (input.files?.length) this.queueUploads(Array.from(input.files));
    // Clearing lets the guest pick the same file again after a failure.
    input.value = '';
  }

  onDragOver(event: DragEvent): void {
    if (!this.canUpload || !event.dataTransfer?.types.includes('Files')) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
    this.dragActive = true;
  }

  onDragLeave(event: DragEvent): void {
    const zone = event.currentTarget as HTMLElement | null;
    const next = event.relatedTarget as Node | null;
    if (!zone || !next || !zone.contains(next)) this.dragActive = false;
  }

  onDrop(event: DragEvent): void {
    event.preventDefault();
    this.dragActive = false;
    const files = Array.from(event.dataTransfer?.files ?? []);
    if (files.length) this.queueUploads(files);
  }

  /**
   * Adds files to the list and sends them one after another. The backend takes one
   * file per request, and sending them in turn keeps the rate limit and the owner's
   * quota check predictable.
   */
  queueUploads(files: File[]): void {
    if (!this.canUpload || !this.hasRequiredPassword()) return;
    for (const file of files) {
      const error = this.validateUpload(file);
      this.uploads = [
        {
          id: ++this.uploadSequence,
          file,
          folderPath: this.canView ? this.path : '',
          status: error ? 'failed' : 'queued',
          progress: 0,
          error,
        },
        ...this.uploads,
      ];
    }
    this.startUploads();
  }

  retryUpload(upload: GuestUpload): void {
    if (upload.status !== 'failed' || this.validateUpload(upload.file)) return;
    this.patchUpload(upload.id, {
      status: 'queued',
      progress: 0,
      error: undefined,
    });
    this.startUploads();
  }

  dismissUpload(upload: GuestUpload): void {
    if (upload.status === 'uploading') return;
    this.uploads = this.uploads.filter((item) => item.id !== upload.id);
  }

  clearFinishedUploads(): void {
    this.uploads = this.uploads.filter(
      (upload) => upload.status === 'queued' || upload.status === 'uploading',
    );
  }

  private startUploads(): void {
    if (this.destroyed || (this.uploadRun && !this.uploadRun.closed)) return;
    const next = [...this.uploads]
      .reverse()
      .find((upload) => upload.status === 'queued');
    if (!next) return;

    const targetPath = next.folderPath ?? '';
    let addedFile = false;
    this.patchUpload(next.id, { status: 'uploading', progress: 0 });
    this.uploadRun = this.publicShareService
      .upload(
        this.token,
        next.file,
        this.passwordOrUndefined,
        ...(targetPath ? ([targetPath] as const) : ([] as const)),
      )
      .pipe(
        finalize(() => {
          this.uploadRun = undefined;
          if (
            addedFile &&
            !this.destroyed &&
            this.canView &&
            this.path === targetPath &&
            this.opened
          ) {
            this.openFolder(targetPath);
          }
          // Carry on with whatever is still waiting, unless the link was lost.
          if (this.share) this.startUploads();
        }),
      )
      .subscribe({
        next: (event) => {
          if (event.type === HttpEventType.UploadProgress && event.total) {
            this.patchUpload(next.id, {
              progress: Math.round((100 * event.loaded) / event.total),
            });
          } else if (event.type === HttpEventType.Response) {
            addedFile = true;
            this.patchUpload(next.id, { status: 'done', progress: 100 });
          }
        },
        error: (error: HttpErrorResponse) => {
          this.patchUpload(next.id, {
            status: 'failed',
            error: this.uploadErrorMessage(error),
          });
          if (error.status === 401 || error.status === 404) {
            this.uploads = this.uploads.map((upload) =>
              upload.status === 'queued'
                ? { ...upload, status: 'failed', error: 'Not sent.' }
                : upload,
            );
            this.handleBrowseError(error);
          }
        },
      });
  }

  private validateUpload(file: File): string | undefined {
    if (!file.size) return 'This file is empty.';
    if (file.size > GUEST_UPLOAD_LIMIT_BYTES) {
      return `Larger than ${formatFileSize(GUEST_UPLOAD_LIMIT_BYTES)}.`;
    }
    return undefined;
  }

  private uploadErrorMessage(error: HttpErrorResponse): string {
    switch (error.status) {
      case 401:
        return 'The password is no longer valid.';
      case 403:
        return 'Uploads are no longer allowed for this link.';
      case 404:
        return 'This link is no longer available.';
      case 409:
        return 'A file with this name already exists.';
      case 413:
        return `Larger than ${formatFileSize(GUEST_UPLOAD_LIMIT_BYTES)}.`;
      case 429:
        return 'Too many uploads. Please wait a moment and retry.';
      default:
        return 'Upload failed. The folder may be full, or the name is not allowed.';
    }
  }

  private patchUpload(id: number, patch: Partial<GuestUpload>): void {
    this.uploads = this.uploads.map((upload) =>
      upload.id === id ? { ...upload, ...patch } : upload,
    );
  }

  /** Logs the guest's arrival for the owner's activity list, once per visit. */
  private recordOpen(): void {
    if (this.openRecorded) return;
    this.openRecorded = true;
    this.publicShareService
      .open(this.token, this.passwordOrUndefined)
      .subscribe({ error: () => (this.openRecorded = false) });
  }

  formatSize(bytes: number): string {
    return formatFileSize(bytes);
  }

  /** The same two icons the cloud table uses, so a row reads the same everywhere. */
  iconFor(entry: FolderContentItemDto): string {
    return entry.directory ? 'pi-folder' : 'pi-file';
  }

  private get passwordOrUndefined(): string | undefined {
    return this.password.trim() || undefined;
  }

  private hasRequiredPassword(): boolean {
    if (!this.needsPasswordHeader || this.password.trim()) return true;
    this.passwordError = 'Please enter the password for this link.';
    return false;
  }

  /**
   * What a file can be shown as in place, or null when it can only be downloaded.
   * The extension lists are the ones the cloud view previews and edits by, so a
   * file that opens there opens here too.
   */
  private previewKind(name: string): PreviewKind | null {
    const ext = name.split('.').pop()?.toLowerCase() ?? '';
    if (IMAGE_EXTENSIONS.includes(ext)) {
      return 'image';
    }
    if (ext === 'pdf') {
      return 'pdf';
    }
    const textExtensions = this.canDownload
      ? TEXT_EXTENSIONS
      : VIEW_ONLY_TEXT_EXTENSIONS;
    return textExtensions.includes(ext) ? 'text' : null;
  }

  private renderPreview(content: Blob | string, preview: Preview): void {
    if (typeof content === 'string') {
      this.preview = { ...preview, text: content };
      return;
    }
    if (preview.kind === 'pdf' && content.type !== 'application/pdf') {
      this.previewError =
        'This file cannot be shown as a PDF. You can download it instead.';
      return;
    }
    this.previewObjectUrl = URL.createObjectURL(content);
    this.preview =
      preview.kind === 'image'
        ? { ...preview, imageUrl: this.previewObjectUrl }
        : {
            ...preview,
            pdfUrl: this.sanitizer.bypassSecurityTrustResourceUrl(
              this.previewObjectUrl,
            ),
          };
  }

  private releasePreviewUrl(): void {
    if (this.previewObjectUrl) {
      URL.revokeObjectURL(this.previewObjectUrl);
      this.previewObjectUrl = null;
    }
  }

  /** True while the link needs its password sent along, which only XHR can do. */
  private get needsPasswordHeader(): boolean {
    return !!this.share?.passwordProtected;
  }

  /**
   * Hands the download to the browser. It streams straight to disk, shows its own
   * progress and survives any size — a folder ZIP runs to hundreds of megabytes,
   * and pulling that through XHR into an in-memory blob is what made large
   * archives arrive empty.
   */
  private streamFromBrowser(path: string, fileName: string, folder: boolean) {
    this.downloadError = '';
    this.triggerDownload(
      this.publicShareService.downloadUrl(this.token, path, folder),
      fileName,
    );
  }

  private saveBlob(body: Blob | null, fileName?: string): void {
    if (!body) {
      this.downloadError = 'The download came back empty. Please try again.';
      return;
    }
    const url = URL.createObjectURL(body);
    this.triggerDownload(url, fileName ?? this.share?.fileName ?? 'download');
    // Revoking in the same tick cuts the download off before the browser has read
    // the blob, which is what larger files ran into. Release it once it can only
    // be finished or abandoned.
    setTimeout(() => URL.revokeObjectURL(url), OBJECT_URL_LIFETIME_MS);
  }

  private triggerDownload(url: string, fileName: string): void {
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = fileName;
    anchor.rel = 'noopener';
    // Firefox only acts on a click if the anchor is actually in the document.
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  }

  private handleBrowseError(error: HttpErrorResponse): void {
    if (error.status === 401) {
      this.passwordError = this.password.trim()
        ? 'That password is not correct.'
        : 'This link is password protected.';
      // Back to the gate rather than leaving a half-open folder on screen.
      this.opened = false;
      this.entries = [];
      return;
    }
    if (error.status === 404) {
      this.unavailable = true;
      this.share = null;
      return;
    }
    this.downloadError = 'The folder could not be opened. Please try again.';
  }

  private handleDownloadError(error: HttpErrorResponse): void {
    if (error.status === 401 || error.status === 404) {
      this.closePreview();
      this.handleBrowseError(error);
      return;
    }
    this.downloadError = 'The download failed. Please try again later.';
  }
}
