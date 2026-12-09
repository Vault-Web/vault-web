import { Injectable } from '@angular/core';
import {
  HttpClient,
  HttpContext,
  HttpHeaders,
  HttpParams,
} from '@angular/common/http';
import { Observable, map } from 'rxjs';
import { FolderDto } from '../models/dtos/FolderDto';
import { FolderContentItemDto } from '../models/dtos/FolderContentItemDto';
import { PageResponseDto } from '../models/dtos/PageResponseDto';
import { TrashEntryDto } from '../models/dtos/TrashEntryDto';
import { SearchResultDto } from '../models/dtos/SearchResultDto';
import { ScanJobDto } from '../models/dtos/ScanJobDto';
import { FileChecksumDto } from '../models/dtos/FileChecksumDto';
import {
  SecureSendLinkDto,
  CreateSecureSendRequestDto,
  GuestShareEvent,
  GuestPermission,
  GuestShareMode,
} from '../models/dtos/SecureSendLinkDto';
import { environment } from '../../environments/environment';
import {
  REQUIRE_ACTIVE_SESSION,
  SKIP_GLOBAL_ERROR_PAGE,
} from '../core/interceptors/token.interceptor';

interface RawSecureSendResponse {
  permissions?: GuestPermission[];
  mode?: GuestShareMode;
  resourceType?: SecureSendLinkDto['resourceType'];
  requiresNewLink?: boolean;
  id?: string;
  linkId?: string;
  token?: string;
  shareToken?: string;
  filePath?: string;
  path?: string;
  fileName?: string;
  name?: string;
  url?: string;
  shareUrl?: string;
  expiresAt?: string;
  passwordProtected?: boolean;
  hasPassword?: boolean;
  protected?: boolean;
  revoked?: boolean;
  isRevoked?: boolean;
  revokedAt?: string | null;
  createdAt?: string;
  lastAccessedAt?: string | null;
}

export interface CloudMediaPreview {
  url: string;
  previewId?: string;
  expiresIn: number;
}

export interface CloudStorageQuota {
  usedBytes: number;
  quotaBytes: number | null;
}

@Injectable({
  providedIn: 'root',
})
export class CloudService {
  public apiUrl = environment.cloudServiceApiUrl;

  constructor(private http: HttpClient) {}

  private normalizePath(path?: string): string {
    if (!path || path.trim() === '' || path === '/') return '/';
    return path;
  }

  getRootFolder(includeChildCounts = false): Observable<FolderDto> {
    const params = new HttpParams().set(
      'includeChildCounts',
      String(includeChildCounts),
    );
    return this.http.get<FolderDto>(`${this.apiUrl}/folders`, { params });
  }

  getStorageQuota(): Observable<CloudStorageQuota> {
    return this.http.get<CloudStorageQuota>(`${this.apiUrl}/folders/quota`, {
      context: new HttpContext()
        .set(REQUIRE_ACTIVE_SESSION, true)
        .set(SKIP_GLOBAL_ERROR_PAGE, true),
    });
  }

  getFolderByPath(
    relativePath?: string,
    includeChildCounts = false,
    preserveErrorInPage = false,
  ): Observable<FolderDto> {
    const path = this.normalizePath(relativePath);
    const params = new HttpParams()
      .set('path', path)
      .set('includeChildCounts', String(includeChildCounts));
    return this.http.get<FolderDto>(`${this.apiUrl}/folders/path`, {
      params,
      context: new HttpContext().set(
        SKIP_GLOBAL_ERROR_PAGE,
        preserveErrorInPage,
      ),
    });
  }

  getFolderContent(
    relativePath?: string,
    page = 0,
    size = 50,
    sort?: string,
    includeDirectorySizes = true,
  ): Observable<PageResponseDto<FolderContentItemDto>> {
    const path = this.normalizePath(relativePath);
    let params = new HttpParams()
      .set('path', path)
      .set('page', String(page))
      .set('size', String(size))
      .set('includeDirectorySizes', String(includeDirectorySizes));
    if (sort) {
      params = params.set('sort', sort);
    }
    return this.http.get<PageResponseDto<FolderContentItemDto>>(
      `${this.apiUrl}/folders/content`,
      { params },
    );
  }

  getFolderSize(relativePath?: string): Observable<number> {
    const params = new HttpParams().set(
      'path',
      this.normalizePath(relativePath),
    );
    return this.http.get<number>(`${this.apiUrl}/folders/size`, { params });
  }

  searchInFolder(
    folderPath: string,
    query: string,
    maxResults = 20,
  ): Observable<SearchResultDto[]> {
    const params = new HttpParams()
      .set('folderPath', this.normalizePath(folderPath))
      .set('query', query)
      .set('maxResults', String(maxResults));
    return this.http.get<SearchResultDto[]>(`${this.apiUrl}/folders/search`, {
      params,
    });
  }

  getFileContent(relativePath: string): Observable<string> {
    const path = this.normalizePath(relativePath);
    return this.http.get(`${this.apiUrl}/files/content`, {
      params: new HttpParams().set('path', path),
      responseType: 'text',
    });
  }

  uploadFile(
    folderPath: string,
    file: File,
    ifMatch?: string,
    preserveErrorInPage = false,
  ): Observable<FolderDto> {
    const formData = new FormData();
    formData.append('file', file);
    const path = this.normalizePath(folderPath);
    const params = new HttpParams().set('folderPath', path);
    const headers = ifMatch
      ? new HttpHeaders({ 'If-Match': ifMatch })
      : undefined;

    return this.http.post<FolderDto>(`${this.apiUrl}/files/upload`, formData, {
      params,
      headers,
      context: new HttpContext().set(
        SKIP_GLOBAL_ERROR_PAGE,
        preserveErrorInPage,
      ),
    });
  }

  deleteFile(filePath: string): Observable<FolderDto> {
    const path = this.normalizePath(filePath);
    const params = new HttpParams().set('filePath', path);
    return this.http.delete<FolderDto>(`${this.apiUrl}/files`, { params });
  }

  renameOrMoveFile(filePath: string, newPath: string): Observable<FolderDto> {
    const params = new HttpParams()
      .set('filePath', this.normalizePath(filePath))
      .set('newPath', this.normalizePath(newPath));
    return this.http.patch<FolderDto>(`${this.apiUrl}/files/move`, null, {
      params,
    });
  }

  getFileBlob(relativePath: string): Observable<Blob> {
    const path = this.normalizePath(relativePath);
    return this.http.get(`${this.apiUrl}/files/download`, {
      params: new HttpParams().set('path', path),
      responseType: 'blob',
    });
  }

  createFolder(parentPath: string, name: string): Observable<FolderDto> {
    const params = new HttpParams()
      .set('parentPath', this.normalizePath(parentPath))
      .set('name', name);
    return this.http.post<FolderDto>(`${this.apiUrl}/folders`, null, {
      params,
    });
  }

  deleteFolder(folderPath: string): Observable<FolderDto> {
    const params = new HttpParams().set(
      'folderPath',
      this.normalizePath(folderPath),
    );
    return this.http.delete<FolderDto>(`${this.apiUrl}/folders`, { params });
  }

  renameOrMoveFolder(
    folderPath: string,
    newPath: string,
  ): Observable<FolderDto> {
    const params = new HttpParams()
      .set('folderPath', this.normalizePath(folderPath))
      .set('newPath', this.normalizePath(newPath));
    return this.http.patch<FolderDto>(`${this.apiUrl}/folders`, null, {
      params,
    });
  }

  getFolderArchive(relativePath: string): Observable<Blob> {
    const path = this.normalizePath(relativePath);
    return this.http.get(`${this.apiUrl}/folders/download`, {
      params: new HttpParams().set('path', path),
      responseType: 'blob',
    });
  }

  getFileView(path: string) {
    return this.http.get(`${this.apiUrl}/files/view`, {
      params: { path },
      responseType: 'blob',
      context: new HttpContext().set(SKIP_GLOBAL_ERROR_PAGE, true),
    });
  }

  /**
   * Ask Vault Web for a single-file URL that supports native browser range requests.
   * Backends predating renewable previews return the legacy token.
   */
  createMediaPreview(
    relativePath: string,
    renewable: boolean,
  ): Observable<CloudMediaPreview> {
    const path = this.normalizePath(relativePath);
    return this.http
      .post<{
        token?: string;
        previewId?: string;
        expiresIn: number;
      }>(
        `${environment.mainApiUrl}/media/token`,
        { path, renewable },
        {
          context: new HttpContext().set(SKIP_GLOBAL_ERROR_PAGE, true),
        },
      )
      .pipe(
        map(({ previewId, token, expiresIn }) => {
          const base = `${environment.mainApiUrl}/media/stream`;
          if (previewId) {
            return {
              url: `${base}/preview/${encodeURIComponent(previewId)}`,
              previewId,
              expiresIn,
            };
          }
          if (token)
            return { url: `${base}/${encodeURIComponent(token)}`, expiresIn };
          throw new Error('The media service did not return a preview URL.');
        }),
      );
  }

  renewMediaPreview(id: string): Observable<void> {
    return this.http.post<void>(
      `${environment.mainApiUrl}/auth/refresh/media`,
      { id },
      {
        withCredentials: true,
        context: new HttpContext()
          .set(SKIP_GLOBAL_ERROR_PAGE, true)
          .set(REQUIRE_ACTIVE_SESSION, true),
      },
    );
  }

  listTrash(): Observable<TrashEntryDto[]> {
    return this.http.get<TrashEntryDto[]>(`${this.apiUrl}/files/trash`);
  }

  restoreTrashEntry(id: string): Observable<void> {
    return this.http.post<void>(
      `${this.apiUrl}/files/trash/${encodeURIComponent(id)}/restore`,
      null,
    );
  }

  purgeTrashEntry(id: string): Observable<void> {
    return this.http.delete<void>(
      `${this.apiUrl}/files/trash/${encodeURIComponent(id)}`,
    );
  }

  startFolderScan(relativePath?: string): Observable<ScanJobDto> {
    // The backend treats a blank path as "scan the whole root", so the folder
    // root ('/') is sent as an empty value rather than a literal slash.
    const path =
      !relativePath || relativePath === '/' ? '' : relativePath.trim();
    const params = new HttpParams().set('path', path);
    return this.http.post<ScanJobDto>(`${this.apiUrl}/files/scan`, null, {
      params,
    });
  }

  getScanJob(jobId: string): Observable<ScanJobDto> {
    return this.http.get<ScanJobDto>(
      `${this.apiUrl}/files/scan/${encodeURIComponent(jobId)}`,
    );
  }

  getFileChecksum(filePath: string): Observable<FileChecksumDto> {
    const normPath = this.normalizePath(filePath);
    const params = new HttpParams().set('path', normPath);
    return this.http
      .get<unknown>(`${this.apiUrl}/files/checksum`, { params })
      .pipe(
        map((res) => {
          const raw = res as
            | {
                checksum?: string;
                hash?: string;
                sha256?: string;
                value?: string;
                algorithm?: string;
              }
            | string;
          const checksum =
            typeof raw === 'string'
              ? raw
              : raw?.checksum || raw?.hash || raw?.sha256 || raw?.value || '';
          const algorithm =
            (typeof raw === 'object' && raw?.algorithm) || 'SHA-256';
          return {
            filePath: normPath,
            checksum,
            algorithm,
          };
        }),
      );
  }

  createSecureSendLink(
    filePath: string,
    expiryMinutes: number | null = 1440,
    password?: string,
    mode?: GuestShareMode,
    permissions?: GuestPermission[],
  ): Observable<SecureSendLinkDto> {
    const normPath = this.normalizePath(filePath);
    const expiresAt =
      expiryMinutes == null
        ? null
        : new Date(Date.now() + expiryMinutes * 60_000).toISOString();
    const payload: CreateSecureSendRequestDto = {
      filePath: normPath,
      expiresAt,
      mode,
      permissions,
      password: password && password.trim() ? password.trim() : undefined,
    };

    return this.http
      .post<RawSecureSendResponse>(`${this.apiUrl}/secure-sends`, payload)
      .pipe(map((res) => this.mapSecureSendLink(res, normPath, password)));
  }

  listSecureSendLinks(): Observable<SecureSendLinkDto[]> {
    return this.http
      .get<RawSecureSendResponse[]>(`${this.apiUrl}/secure-sends`)
      .pipe(
        map((resList) =>
          Array.isArray(resList)
            ? resList.map((item) =>
                this.mapSecureSendLink(item, '', undefined, false),
              )
            : [],
        ),
      );
  }

  updateGuestSharePermissions(
    id: string,
    permissions: GuestPermission[],
  ): Observable<void> {
    return this.http.patch<void>(
      `${this.apiUrl}/secure-sends/${encodeURIComponent(id)}/permissions`,
      { permissions },
      {
        context: new HttpContext().set(SKIP_GLOBAL_ERROR_PAGE, true),
      },
    );
  }

  getGuestShareActivity(id: string): Observable<GuestShareEvent[]> {
    return this.http.get<GuestShareEvent[]>(
      `${this.apiUrl}/secure-sends/${encodeURIComponent(id)}/activity`,
      {
        context: new HttpContext().set(SKIP_GLOBAL_ERROR_PAGE, true),
      },
    );
  }

  revokeSecureSendLink(id: string): Observable<void> {
    const encodedId = encodeURIComponent(id);
    return this.http.delete<void>(`${this.apiUrl}/secure-sends/${encodedId}`);
  }

  reactivateSecureSendLink(id: string): Observable<void> {
    const encodedId = encodeURIComponent(id);
    return this.http.post<void>(
      `${this.apiUrl}/secure-sends/${encodedId}/reactivate`,
      {},
      { context: new HttpContext().set(SKIP_GLOBAL_ERROR_PAGE, true) },
    );
  }

  deleteSecureSendLink(id: string): Observable<void> {
    const encodedId = encodeURIComponent(id);
    return this.http.delete<void>(
      `${this.apiUrl}/secure-sends/${encodedId}/permanent`,
    );
  }

  private mapSecureSendLink(
    res: RawSecureSendResponse,
    defaultPath = '',
    password?: string,
    includeUrl = true,
  ): SecureSendLinkDto {
    const rawPath = res?.filePath || res?.path || defaultPath;
    const fileName =
      res?.fileName ||
      res?.name ||
      (rawPath ? rawPath.substring(rawPath.lastIndexOf('/') + 1) : 'File');
    const id = res?.id || res?.linkId || res?.token || '';
    const token = includeUrl ? res?.token || res?.shareToken || id : undefined;

    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    const shareUrl = includeUrl
      ? res?.url || res?.shareUrl || (token ? `${origin}/share/${token}` : '')
      : undefined;

    return {
      id,
      filePath: rawPath,
      fileName,
      resourceType: res?.resourceType,
      mode: res?.mode,
      permissions: res?.permissions,
      shareUrl,
      token,
      expiresAt: res?.expiresAt ?? null,
      hasPassword: Boolean(
        res?.passwordProtected ??
        res?.hasPassword ??
        res?.protected ??
        !!password,
      ),
      isRevoked: Boolean(res?.revoked ?? res?.isRevoked ?? false),
      requiresNewLink: res?.requiresNewLink === true,
      revokedAt: res?.revokedAt || null,
      createdAt: res?.createdAt || '',
      lastAccessedAt: res?.lastAccessedAt ?? null,
    };
  }
}
