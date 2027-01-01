import { Component, OnInit, OnDestroy } from '@angular/core';
import { UserService } from '../../services/user.service';
import { UserDto } from '../../models/dtos/UserDto';
import { CommonModule } from '@angular/common';
import { PrivateChatDialogComponent } from '../private-chat-dialog/private-chat-dialog.component';
import { PrivateChatService } from '../../services/private-chat.service';
import { PrivateChatDto } from '../../models/dtos/PrivateChatDto';
import { AuthService } from '../../services/auth.service';
import { ActivatedRoute, Router } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { forkJoin, combineLatest, Subscription } from 'rxjs';
import { ButtonModule } from 'primeng/button';
import { DialogModule } from 'primeng/dialog';
import { InputTextModule } from 'primeng/inputtext';
import { UiToastService } from '../../core/services/ui-toast.service';
import { GroupService } from '../../services/group.service';
import { GroupDto } from '../../models/dtos/GroupDto';

@Component({
  selector: 'app-home',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    PrivateChatDialogComponent,
    ButtonModule,
    DialogModule,
    InputTextModule,
  ],
  templateUrl: './home.component.html',
  styleUrls: ['./home.component.scss'],
})
export class HomeComponent implements OnInit, OnDestroy {
  private readonly USER_EXPANSION_SESSION_KEY = 'home:isAllUsersExpanded';

  users: UserDto[] = [];
  privateChats: PrivateChatDto[] = [];
  userGroups: GroupDto[] = [];

  filteredUsers: UserDto[] = [];
  filteredPrivateChats: PrivateChatDto[] = [];
  filteredUserGroups: GroupDto[] = [];

  isLoading = true;
  error: string | null = null;

  selectedUsername: string | null = null;
  privateChatId: number | null = null;
  selectedGroupName: string | null = null;
  selectedGroupId: number | null = null;

  searchText = '';
  isAllUsersExpanded = false;

  // Edit/Clear chats properties
  isEditMode = false;
  selectedChatIds: Set<number> = new Set();
  showClearConfirmDialog = false;
  isProcessing = false;

  // Create Group Properties
  showGroupDialog = false;
  newGroupName = '';
  groupDescription = '';

  currentUsername: string | null = null;
  private requestedPrivateChatId: number | null = null;
  private requestedGroupId: number | null = null;
  private requestedGroupName: string | null = null;
  private routeSub?: Subscription;

  constructor(
    private userService: UserService,
    private privateChatService: PrivateChatService,
    private authService: AuthService,
    private router: Router,
    private route: ActivatedRoute,
    private toast: UiToastService,
    private groupService: GroupService,
  ) {}

  ngOnInit(): void {
    this.currentUsername = this.authService.getUsername();
    this.routeSub = combineLatest([
      this.route.data,
      this.route.paramMap,
      this.route.queryParamMap,
    ]).subscribe(([data, params, queryParams]) => {
      const legacyPrivateId = this.parsePositiveInt(
        queryParams.get('privateChatId'),
      );
      if (legacyPrivateId !== null) {
        void this.router.navigate(['/chats/private', legacyPrivateId], {
          replaceUrl: true,
        });
        return;
      }
      const legacyGroupId = this.parsePositiveInt(queryParams.get('groupId'));
      if (legacyGroupId !== null) {
        void this.router.navigate(['/chats/group', legacyGroupId], {
          replaceUrl: true,
        });
        return;
      }
      const chatType = data['chatType'] as 'private' | 'group' | undefined;
      if (!chatType) {
        this.requestedPrivateChatId = null;
        this.requestedGroupId = null;
        this.requestedGroupName = null;
        this.clearActiveChatState();
        return;
      }
      const parsedId = this.parsePositiveInt(params.get('id'));
      if (parsedId === null) {
        this.toast.error('Chat unavailable', 'Invalid conversation link.');
        this.clearActiveChatState();
        void this.router.navigate(['/'], { replaceUrl: true });
        return;
      }
      this.requestedPrivateChatId = chatType === 'private' ? parsedId : null;
      this.requestedGroupId = chatType === 'group' ? parsedId : null;
      this.requestedGroupName = null;
      this.applyRequestedChat();
    });

    if (!this.currentUsername) {
      this.router.navigate(['/login']);
      this.error = 'User not logged in.';
      this.isLoading = false;
      return;
    }
    this.loadData();
    const saved = sessionStorage.getItem(this.USER_EXPANSION_SESSION_KEY);
    this.isAllUsersExpanded = saved === 'true'; //default false
  }
  ngOnDestroy(): void {
    this.routeSub?.unsubscribe();
  }

  private loadData() {
    this.isLoading = true;
    this.error = null;
    forkJoin({
      users: this.userService.getAllUsers(),
      chats: this.privateChatService.getUserPrivateChats(),
      groups: this.groupService.getUserGroups(),
    }).subscribe({
      next: ({ users, chats, groups }) => {
        this.users = users || [];
        this.privateChats = chats || [];
        this.userGroups = groups || [];
        this.filteredUsers = this.filterUsers(this.searchText, this.users);
        this.filteredPrivateChats = this.filterPrivateChats(
          this.searchText,
          this.privateChats,
        );
        this.filteredUserGroups = this.filterGroups(
          this.searchText,
          this.userGroups,
        );
        this.isLoading = false;
        this.applyRequestedChat();
      },
      error: (err: unknown) => {
        this.error = 'Failed to Load data.';
        if (!this.isHttpStatusZero(err)) {
          this.toast.error(
            'Load failed',
            'Could not load chats, users, and groups.',
          );
        }
        this.isLoading = false;
      },
    });
  }

  openChat(username: string): void {
    if (!this.currentUsername) return;

    this.privateChatService.getOrCreatePrivateChat(username).subscribe({
      next: (chat: PrivateChatDto) => {
        if (!this.privateChats.some((c) => c.id === chat.id)) {
          this.privateChats = [chat, ...this.privateChats];
          this.filteredPrivateChats = this.filterPrivateChats(
            this.searchText,
            this.privateChats,
          );
        }
        void this.router.navigate(['/chats/private', chat.id]);
      },
      error: () => {
        console.error('Failed to get or create private chat');
        this.toast.error(
          'Chat unavailable',
          'Could not open this chat right now.',
        );
      },
    });
  }

  closeChat(): void {
    this.clearActiveChatState();
    void this.router.navigate(['/']);
  }

  toggleEditMode() {
    this.isEditMode = !this.isEditMode;
    if (!this.isEditMode) {
      this.selectedChatIds.clear();
    }
  }

  toggleChatSelection(chatId: number) {
    if (this.selectedChatIds.has(chatId)) {
      this.selectedChatIds.delete(chatId);
    } else {
      this.selectedChatIds.add(chatId);
    }
  }

  isChatSelected(chatId: number): boolean {
    return this.selectedChatIds.has(chatId);
  }

  get hasSelectedChats(): boolean {
    return this.selectedChatIds.size > 0;
  }

  openPrivateChat(chat: PrivateChatDto) {
    if (this.isEditMode) return; //Don't open chat in edit mode
    if (!this.currentUsername) return;
    void this.router.navigate(['/chats/private', chat.id]);
  }

  openGroupChat(group: GroupDto) {
    if (this.isEditMode) return;
    void this.router.navigate(['/chats/group', group.id]);
  }

  onGroupChatKeydown(event: KeyboardEvent, group: GroupDto) {
    if (event.key !== 'Enter' && event.key !== ' ') {
      return;
    }
    event.preventDefault();
    this.openGroupChat(group);
  }

  private parsePositiveInt(raw: string | null): number | null {
    if (!raw || !/^\d+$/.test(raw)) {
      return null;
    }
    const parsed = Number(raw);
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
  }
  private clearActiveChatState(): void {
    this.selectedUsername = null;
    this.privateChatId = null;
    this.selectedGroupId = null;
    this.selectedGroupName = null;
  }
  private activatePrivateChat(chat: PrivateChatDto): void {
    if (!this.currentUsername) return;
    const otherUserName =
      chat.username1 === this.currentUsername ? chat.username2 : chat.username1;
    this.selectedGroupId = null;
    this.selectedGroupName = null;
    this.selectedUsername = otherUserName;
    this.privateChatId = chat.id;
  }
  private activateGroupChat(group: GroupDto): void {
    this.selectedUsername = null;
    this.privateChatId = null;
    this.selectedGroupName = group.name;
    this.selectedGroupId = group.id;
  }
  private applyRequestedChat(): void {
    if (this.isLoading || this.error) {
      return;
    }
    if (this.requestedPrivateChatId !== null) {
      const chatToOpen = this.privateChats.find(
        (chat) => chat.id === this.requestedPrivateChatId,
      );
      if (!chatToOpen) {
        this.toast.error(
          'Chat unavailable',
          'This conversation could not be found or you do not have access.',
        );
        this.requestedPrivateChatId = null;
        this.clearActiveChatState();
        void this.router.navigate(['/'], { replaceUrl: true });
        return;
      }
      this.activatePrivateChat(chatToOpen);
      return;
    }
    if (this.requestedGroupId !== null) {
      const groupToOpen = this.userGroups.find(
        (g) => g.id === this.requestedGroupId,
      );
      if (!groupToOpen) {
        this.toast.error(
          'Chat unavailable',
          'This group could not be found or you do not have access.',
        );
        this.requestedGroupId = null;
        this.clearActiveChatState();
        void this.router.navigate(['/'], { replaceUrl: true });
        return;
      }
      this.activateGroupChat(groupToOpen);
    }
  }
  getOtherUsername(chat: PrivateChatDto): string {
    if (!this.currentUsername) return '';

    return chat.username1 === this.currentUsername
      ? chat.username2
      : chat.username1;
  }

  openClearConfirmDialog() {
    if (this.hasSelectedChats) {
      this.showClearConfirmDialog = true;
    }
  }

  cancelDialog() {
    if (this.isProcessing) {
      return;
    }
    this.showClearConfirmDialog = false;
    this.showGroupDialog = false;
    this.newGroupName = '';
    this.groupDescription = '';
  }

  confirmClearChats() {
    this.isProcessing = true;
    const chatIds = Array.from(this.selectedChatIds);
    this.privateChatService.clearMultiplePrivateChats(chatIds).subscribe({
      next: (_response) => {
        this.showClearConfirmDialog = false;
        this.selectedChatIds.clear();
        this.isProcessing = false;
        this.isEditMode = false;
        this.toast.success('Chats cleared', 'Selected chats were removed.');
        //Reload data to reflect changes
        this.loadData();
      },
      error: (err) => {
        console.error('Failed to clear chats ', err);
        this.error = 'Failed to clear chats. Please try again.';
        this.isProcessing = false;
        this.toast.error('Clear failed', 'Could not clear selected chats.');
      },
    });
  }

  openCreateGroupDialog() {
    if (this.hasSelectedChats) {
      this.showGroupDialog = true;
      this.newGroupName = '';
    }
  }

  confirmCreateGroup() {
    if (!this.newGroupName.trim()) {
      return;
    }
    const groupName = this.newGroupName.trim();
    this.isProcessing = true;
    const chatIds = Array.from(this.selectedChatIds);
    this.privateChatService
      .createGroupFromChats(chatIds, this.newGroupName, this.groupDescription)
      .subscribe({
        next: () => {
          this.showGroupDialog = false;
          this.isProcessing = false;
          this.isEditMode = false;
          this.newGroupName = '';
          this.groupDescription = '';
          this.selectedChatIds.clear();
          this.toast.success(
            'Group created',
            `"${groupName}" created successfully.`,
          );
          this.loadData();
        },
        error: (_err) => {
          this.error = 'Failed to create group. Please Try again.';
          this.isProcessing = false;
          this.toast.error(
            'Create group failed',
            'Please try again in a moment.',
          );
        },
      });
  }

  onSearchChange() {
    this.filteredUsers = this.filterUsers(this.searchText, this.users);
    this.filteredPrivateChats = this.filterPrivateChats(
      this.searchText,
      this.privateChats,
    );
    this.filteredUserGroups = this.filterGroups(
      this.searchText,
      this.userGroups,
    );
  }

  private filterUsers(searchText: string, users: UserDto[]) {
    if (!searchText.trim()) return [...users];
    const term = searchText.trim();
    return users.filter((user) => this.matchUserName(user.username, term));
  }

  private filterPrivateChats(
    searchText: string,
    privateChats: PrivateChatDto[],
  ) {
    if (!searchText.trim()) return [...privateChats];
    const term = searchText.trim();
    return privateChats.filter((chat) =>
      this.matchUserName(this.getOtherUsername(chat), term),
    );
  }

  private filterGroups(searchText: string, groups: GroupDto[]) {
    if (!searchText.trim()) return [...groups];
    const term = searchText.trim().toLowerCase();
    return groups.filter((group) => group.name.toLowerCase().includes(term));
  }

  private matchUserName(userName: string, term: string): boolean {
    return userName.toLowerCase().includes(term.toLowerCase());
  }

  toggleUserExpansion() {
    this.isAllUsersExpanded = !this.isAllUsersExpanded;
    sessionStorage.setItem(
      this.USER_EXPANSION_SESSION_KEY,
      String(this.isAllUsersExpanded),
    );
  }

  displayUsername(username: string): string {
    return username === this.currentUsername ? `${username} (You)` : username;
  }

  getOtherUser(chat: PrivateChatDto): UserDto | undefined {
    const otherUserName = this.getOtherUsername(chat);
    return this.getUserByUsername(otherUserName);
  }

  getUserByUsername(username: string): UserDto | undefined {
    return this.users.find((u) => u.username === username);
  }

  getCurrentUser(): UserDto | undefined {
    if (!this.currentUsername) return undefined;
    return this.getUserByUsername(this.currentUsername);
  }

  getProfilePictureUrl(user: UserDto | undefined): string | null {
    if (!user || !user.profilePicture) return null;
    return this.userService.getProfilePictureUrl(user.profilePicture);
  }

  private isHttpStatusZero(err: unknown): boolean {
    const candidate = err as { status?: number };
    return candidate?.status === 0;
  }
  get activeChatKey(): string | null {
    if (this.selectedUsername && this.privateChatId) {
      return `private:${this.privateChatId}`;
    }
    if (this.selectedGroupName && this.selectedGroupId) {
      return `group:${this.selectedGroupId}`;
    }
    return null;
  }
}
