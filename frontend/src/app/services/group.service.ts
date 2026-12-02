import { HttpClient, HttpContext } from '@angular/common/http';
import { Injectable } from '@angular/core';
import { Observable } from 'rxjs';
import { environment } from '../../environments/environment';
import { GroupDto } from '../models/dtos/GroupDto';
import { SKIP_GLOBAL_ERROR_PAGE } from '../core/interceptors/token.interceptor';
@Injectable({
  providedIn: 'root',
})
export class GroupService {
  private apiUrl = `${environment.mainApiUrl}/groups`;

  constructor(private http: HttpClient) {}

  getUserGroups(allowLocalRecovery = false): Observable<GroupDto[]> {
    return this.http.get<GroupDto[]>(`${this.apiUrl}/my-groups`, {
      context: new HttpContext().set(
        SKIP_GLOBAL_ERROR_PAGE,
        allowLocalRecovery,
      ),
    });
  }

  getGroupDetails(groupId: number): Observable<GroupDto> {
    return this.http.get<GroupDto>(`${this.apiUrl}/${groupId}`);
  }

  addMember(groupId: number, userId: number): Observable<GroupDto> {
    return this.http.post<GroupDto>(
      `${this.apiUrl}/${groupId}/members/${userId}`,
      {},
    );
  }

  removeMember(groupId: number, userId: number): Observable<GroupDto> {
    return this.http.delete<GroupDto>(
      `${this.apiUrl}/${groupId}/members/${userId}`,
    );
  }

  leaveGroup(groupId: number): Observable<void> {
    return this.http.delete<void>(`${this.apiUrl}/${groupId}/leave`);
  }
}
