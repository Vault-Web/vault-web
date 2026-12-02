import { CommonModule } from '@angular/common';
import { Component, OnDestroy, OnInit, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { Observable, Subject, takeUntil } from 'rxjs';
import {
  Project,
  ProjectResource,
  ProjectRole,
  ProjectService,
} from '../../services/project.service';
import {
  CloudResourceLocation,
  usesCloudPreviewTab,
} from '../cloud/cloud.component';
import { GroupService } from '../../services/group.service';
import { GroupDto } from '../../models/dtos/GroupDto';
import { PrivateChatDialogComponent } from '../private-chat-dialog/private-chat-dialog.component';
import { AuthService } from '../../services/auth.service';

@Component({
  selector: 'app-projects',
  standalone: true,
  imports: [CommonModule, FormsModule, PrivateChatDialogComponent],
  templateUrl: './projects.component.html',
  styleUrl: './projects.component.scss',
})
export class ProjectsComponent implements OnInit, OnDestroy {
  readonly auth = inject(AuthService);
  private readonly service = inject(ProjectService);
  private readonly router = inject(Router);
  private readonly groups = inject(GroupService);
  private readonly destroy$ = new Subject<void>();
  private generation = 0;
  projects: Project[] = [];
  selected: Project | null = null;
  loading = false;
  loadingList = false;
  listError = '';
  creating = false;
  editing = false;
  groupOptions: GroupDto[] | null = null;
  loadingGroups = false;
  groupError = false;
  busy = false;
  error = '';
  name = '';
  description = '';
  discussionId: number | null = null;
  clearDiscussion = false;
  memberName = '';
  memberRole: ProjectRole = 'MEMBER';
  path = '';
  folder = false;
  confirmingDelete = false;
  discussion: GroupDto | null = null;

  ngOnInit() {
    this.load();
  }
  ngOnDestroy() {
    this.generation++;
    this.destroy$.next();
    this.destroy$.complete();
  }
  get manages() {
    return this.selected?.role === 'OWNER' || this.selected?.role === 'ADMIN';
  }
  get editable() {
    return this.manages && !this.selected?.archived;
  }

  load() {
    this.loadingList = true;
    this.listError = '';
    this.service
      .list()
      .pipe(takeUntil(this.destroy$))
      .subscribe({
        next: (list) => {
          this.projects = list;
          this.loadingList = false;
        },
        error: () => {
          this.loadingList = false;
          this.listError = 'Projects could not be loaded. Please retry.';
        },
      });
  }
  select(id: number) {
    const generation = ++this.generation;
    this.selected = null;
    this.loading = true;
    this.error = '';
    this.confirmingDelete = false;
    this.discussion = null;
    this.creating = false;
    this.editing = false;
    this.path = '';
    this.folder = false;
    this.memberName = '';
    this.memberRole = 'MEMBER';
    this.service
      .get(id)
      .pipe(takeUntil(this.destroy$))
      .subscribe({
        next: (project) => {
          if (generation !== this.generation) return;
          this.selected = project;
          this.name = project.name;
          this.description = project.description;
          this.discussionId = project.discussionGroupId;
          this.clearDiscussion = false;
          this.loading = false;
        },
        error: () => {
          if (generation !== this.generation) return;
          this.loading = false;
          this.error = 'Project is unavailable or you no longer have access.';
        },
      });
  }
  newProject() {
    this.closeDetails();
    this.creating = true;
    this.loadGroups();
  }
  closeDetails() {
    this.generation++;
    this.creating = false;
    this.editing = false;
    this.loading = false;
    this.selected = null;
    this.name = '';
    this.description = '';
    this.discussionId = null;
    this.clearDiscussion = false;
    this.error = '';
    this.discussion = null;
    this.confirmingDelete = false;
  }
  get hasCurrentGroup() {
    return this.groupOptions?.some(
      ({ id }) => id === this.selected?.discussionGroupId,
    );
  }
  cancelEdit() {
    if (!this.selected) {
      this.closeDetails();
      return;
    }
    const { name, description, discussionGroupId } = this.selected;
    this.name = name;
    this.description = description;
    this.discussionId = discussionGroupId;
    this.clearDiscussion = false;
    this.editing = false;
    this.error = '';
  }
  editProject() {
    this.editing = true;
    this.loadGroups();
  }
  loadGroups() {
    if (this.loadingGroups) return;
    this.loadingGroups = true;
    this.groupError = false;
    this.groups
      .getUserGroups(true)
      .pipe(takeUntil(this.destroy$))
      .subscribe({
        next: (groups) => {
          this.groupOptions = groups;
          this.loadingGroups = false;
        },
        error: () => {
          this.groupError = true;
          this.loadingGroups = false;
        },
      });
  }
  save() {
    if (this.busy || !this.name.trim()) return;
    if (this.selected) {
      this.mutate(
        this.service.update(this.selected.id, {
          name: this.name,
          description: this.description,
          discussionGroupId: this.clearDiscussion
            ? undefined
            : this.discussionId || undefined,
          clearDiscussion: this.clearDiscussion,
        }),
      );
    } else {
      this.busy = true;
      this.service
        .create(this.name, this.description, this.discussionId)
        .pipe(takeUntil(this.destroy$))
        .subscribe({
          next: ({ id }) => {
            this.busy = false;
            this.load();
            this.select(id);
          },
          error: (error) => this.failure(error),
        });
    }
  }
  archive() {
    if (this.selected)
      this.mutate(
        this.service.update(this.selected.id, {
          archived: !this.selected.archived,
        }),
      );
  }
  addMember() {
    if (this.selected && this.memberName.trim())
      this.mutate(
        this.service.member(
          this.selected.id,
          this.memberName.trim(),
          this.memberRole,
        ),
      );
  }
  removeMember(userId: number) {
    if (this.selected)
      this.mutate(this.service.removeMember(this.selected.id, userId));
  }
  leave() {
    if (this.selected) this.mutate(this.service.leave(this.selected.id), true);
  }
  delete() {
    if (this.selected && this.confirmingDelete)
      this.mutate(this.service.delete(this.selected.id), true);
  }
  link() {
    if (this.selected && this.path.trim())
      this.mutate(
        this.service.link(this.selected.id, this.path.trim(), this.folder),
      );
  }
  unlink(id: number) {
    if (this.selected) this.mutate(this.service.unlink(this.selected.id, id));
  }
  openDiscussion() {
    const id = this.selected?.discussionGroupId;
    const generation = this.generation;
    if (id)
      this.groups
        .getGroupDetails(id)
        .pipe(takeUntil(this.destroy$))
        .subscribe({
          next: (group) => {
            if (generation === this.generation) this.discussion = group;
          },
          error: () => {
            if (generation === this.generation)
              this.error =
                'Discussion is unavailable. Group membership is required.';
          },
        });
  }
  openResource(resource: ProjectResource) {
    if (!resource.available || !resource.path) return;
    const previewTab =
      !resource.folder && usesCloudPreviewTab(resource.path, !!resource.shareId)
        ? window.open('', '_blank')
        : undefined;
    const info: CloudResourceLocation = {
      kind: 'cloud-resource',
      path: resource.path,
      folder: resource.folder === true,
      shareId: resource.shareId,
      previewTab,
    };
    void this.router.navigate(['/cloud'], { info }).then(
      (navigated) => {
        if (!navigated) previewTab?.close();
      },
      () => previewTab?.close(),
    );
  }
  private mutate(request: Observable<void>, reset = false) {
    if (this.busy || !this.selected) return;
    const id = this.selected.id;
    this.busy = true;
    this.error = '';
    request.pipe(takeUntil(this.destroy$)).subscribe({
      next: () => {
        this.busy = false;
        this.load();
        if (reset) this.closeDetails();
        else this.select(id);
      },
      error: (error) => this.failure(error),
    });
  }
  private failure(error: { status?: number; error?: { message?: string } }) {
    this.busy = false;
    this.error =
      error.status === 409
        ? error.error?.message || 'Project changed. Refresh before retrying.'
        : 'Could not save. Check permissions and inputs, then retry. Existing data is preserved.';
  }
}
