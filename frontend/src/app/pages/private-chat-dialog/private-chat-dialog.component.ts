import { CommonModule } from '@angular/common';
import {
  Component,
  ElementRef,
  EventEmitter,
  Inject,
  Input,
  LOCALE_ID,
  OnInit,
  Output,
  ViewChild,
  QueryList,
  ViewChildren,
  AfterViewChecked,
  OnDestroy,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ChatMessageDto } from '../../models/dtos/ChatMessageDto';
import { ChatMessageDeletedDto } from '../../models/dtos/ChatMessageDeletedDto';
import { ChatErrorDto } from '../../models/dtos/ChatErrorDto';
import { TypingIndicatorDto } from '../../models/dtos/TypingIndicatorDto';
import { WebSocketService } from '../../services/web-socket.service';
import { PrivateChatService } from '../../services/private-chat.service';
import { firstValueFrom, Subscription, timeout } from 'rxjs';
import { E2eeService } from '../../services/e2ee.service';
import { DeviceDto } from '../../models/dtos/DeviceDto';
import { UiToastService } from '../../core/services/ui-toast.service';
import { GroupChatService } from '../../services/group-chat.service';
import { GroupService } from '../../services/group.service';
import { UserService } from '../../services/user.service';
import { GroupDto } from '../../models/dtos/GroupDto';
import { UserDto } from '../../models/dtos/UserDto';
import { ChatMessageReactionDto } from '../../models/dtos/ChatMessageReactionDto';
import { CHAT_STICKERS, ChatSticker, findChatSticker } from './chat-reactions';

import { EmojiPickerComponent } from './emoji-picker/emoji-picker.component';
import { DomSanitizer, SafeHtml } from '@angular/platform-browser';
import { renderChatMarkdown } from './chat-markdown';
import { dayLabel, isSameLocalDay } from './chat-day-separator';
import { ChatMessageEditedDto } from '../../models/dtos/ChatMessageEditedDto';

interface EncryptedMessageBodyV1 {
  v: 1;
  text: string;
  clientTimestamp?: string;
}

interface EncryptedTextMessageBodyV2 {
  v: 2;
  kind: 'text';
  text: string;
  clientTimestamp?: string;
}

interface EncryptedStickerMessageBodyV2 {
  v: 2;
  kind: 'sticker';
  stickerId: string;
  alt?: string;
  clientTimestamp?: string;
}

type ParsedDecryptedMessageBody = {
  kind: 'text' | 'sticker';
  text: string | null;
  stickerId: string | null;
  stickerLabel: string | null;
  clientTimestamp: string | null;
};

export interface ReactionGroupView {
  emoji: string;
  users: string[];
  userKeys: Record<string, string[]>;
  reactedByCurrentUser: boolean;
}

interface ChatMessageView {
  id?: number;
  kind: 'text' | 'sticker';
  content: string;
  stickerId?: string;
  stickerSrc?: string;
  stickerLabel?: string;
  senderUsername?: string;
  privateChatId?: number;
  groupId?: number | null;
  timestamp: string;
  clientMessageId?: string;
  deleted?: boolean;
  editedAt?: string;
  edited?: boolean;
  editDeadline?: string;
  editAllowed?: boolean;
  reactionGroups?: ReactionGroupView[];
}

type LiveChatEvent =
  | {
      kind: 'message';
      message: ChatMessageDto;
      decrypted?: Promise<ChatMessageView | null>;
    }
  | { kind: 'delete'; event: ChatMessageDeletedDto }
  | {
      kind: 'reaction';
      event: ChatMessageReactionDto;
      emoji?: Promise<string | null>;
    }
  | {
      kind: 'edit';
      event: ChatMessageEditedDto;
      decrypted?: Promise<string | null>;
    };

interface PendingEdit {
  requestId: string;
  messageId?: number;
  clientMessageId?: string;
  text: string;
  payload?: string;
}

interface PendingReaction {
  event: ChatMessageReactionDto;
  emoji: string | null;
}

@Component({
  selector: 'app-private-chat-dialog',
  standalone: true,
  imports: [CommonModule, FormsModule, EmojiPickerComponent],
  templateUrl: './private-chat-dialog.component.html',
  styleUrls: ['./private-chat-dialog.component.scss'],
})
export class PrivateChatDialogComponent
  implements OnInit, OnDestroy, AfterViewChecked
{
  @Input() username!: string;
  @Input() currentUsername!: string | null;
  @Input() privateChatId: number | null = null;
  @Input() groupId: number | null = null;
  @Input() groupName: string | null = null;
  @Input() otherUserPicUrl: string | null = null;
  @Input() currentUserPicUrl: string | null = null;
  @Output() closeChat = new EventEmitter<void>();

  messages: ChatMessageView[] = [];
  /** Rendered messages, keyed by their text; see formatMessage. */
  private readonly formattedMessages = new Map<string, SafeHtml>();
  newMessage = '';
  private devices: DeviceDto[] = [];
  private lastDevicesRefreshAt = 0;
  private readonly devicesCacheTtlMs = 15000;

  readonly quickReactions = ['👍', '❤️', '😂', '😮', '😢', '🙏'];
  activeReactionMessageKey: string | null = null;
  isReactionFullPickerOpen = false;
  private reactionSub?: Subscription;
  private reconnectSub?: Subscription;
  private loadMessagesSub?: Subscription;
  private loadGeneration = 0;
  private isLoadingHistory = false;

  get showInitialHistorySkeleton(): boolean {
    return this.isLoadingHistory && this.messages.length === 0;
  }
  private readonly pendingLiveEvents: LiveChatEvent[] = [];
  private pendingReactionEvents: PendingReaction[] = [];
  private processingLiveEvents = false;
  private destroyed = false;
  private reactionTriggerEl: HTMLElement | null = null;
  private readonly inFlightReactions = new Set<string>();

  @ViewChild('messageContainer') messageContainer!: ElementRef<HTMLDivElement>;
  @ViewChild('messageInput') messageInput?: ElementRef<HTMLInputElement>;
  @ViewChild('searchInput') searchInput?: ElementRef<HTMLInputElement>;
  @ViewChildren('messageBubble') messageBubbles!: QueryList<
    ElementRef<HTMLDivElement>
  >;
  private messageSub?: Subscription;
  private deletedMessageSub?: Subscription;
  private editedMessageSub?: Subscription;
  editingMessageKey: string | null = null;
  editingText = '';
  isSavingEdit = false;
  editErrorMessage = '';
  private pendingEdit: PendingEdit | null = null;
  private editTimeoutTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly editAckTimeoutMs = 10000;
  private readonly maxEditLength = 4000;
  private typingIndicatorSub?: Subscription;
  private chatErrorSub?: Subscription;

  private shouldScroll = false;
  isSearchOpen = false;
  searchQuery = '';
  matchedMessageIndexes: number[] = [];
  private matchedMessageIndexSet = new Set<number>();
  activeMatchPosition = -1;
  readonly stickers = CHAT_STICKERS;
  isEmojiPickerOpen = false;
  isStickerPickerOpen = false;
  private isTyping = false;
  private typingIdleTimer: ReturnType<typeof setTimeout> | null = null;
  private typingStaleSweepTimer: ReturnType<typeof setInterval> | null = null;
  private readonly typingIdleTimeoutMs = 5000;
  private readonly typingStaleTimeoutMs = 8000;
  private readonly typingUsers = new Map<string, number>();

  // Group Management properties
  showGroupDetails = false;
  groupDetails: GroupDto | null = null;
  allUsers: UserDto[] = [];
  usersToInvite: UserDto[] = [];
  currentUserRole: 'ADMIN' | 'USER' = 'USER';
  isGroupAdmin = false;

  constructor(
    private wsService: WebSocketService,
    private chatService: PrivateChatService,
    private groupChatService: GroupChatService,
    private e2eeService: E2eeService,
    private toast: UiToastService,
    private groupService: GroupService,
    private userService: UserService,
    private sanitizer: DomSanitizer,
    @Inject(LOCALE_ID) private locale: string,
  ) {}

  ngOnInit(): void {
    if (this.groupId) {
      this.loadGroupDetails();
    }
    this.loadMessages();
    this.messageSub = this.subscribeToActiveMessages();
    this.deletedMessageSub = this.subscribeToActiveDeletedMessages();
    this.editedMessageSub = this.subscribeToActiveEditedMessages();
    this.chatErrorSub = this.wsService
      .subscribeToChatErrors()
      .subscribe((event) => this.handleChatError(event));

    this.typingIndicatorSub = this.wsService
      .subscribeToTypingIndicators()
      .subscribe((event) => this.handleTypingIndicator(event));
    this.typingStaleSweepTimer = setInterval(
      () => this.removeStaleTypingUsers(),
      2000,
    );
    this.reactionSub = this.subscribeToActiveReactions();
    this.reconnectSub = this.wsService
      .onReconnect?.()
      .subscribe(() => this.loadMessages());
    void this.initializeE2ee();
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    ++this.loadGeneration;
    this.pendingLiveEvents.length = 0;
    this.pendingReactionEvents = [];
    this.stopTyping();
    this.messageSub?.unsubscribe();
    this.deletedMessageSub?.unsubscribe();
    this.editedMessageSub?.unsubscribe();
    this.chatErrorSub?.unsubscribe();
    this.typingIndicatorSub?.unsubscribe();
    this.clearTypingTimers();
    this.reactionSub?.unsubscribe();
    this.reconnectSub?.unsubscribe();
    this.loadMessagesSub?.unsubscribe();
    this.cancelEditing();
  }
  private subscribeToActiveEditedMessages(): Subscription {
    if (this.isGroupChat && this.groupId) {
      return this.wsService
        .subscribeToGroupEditedMessages(this.groupId)
        .subscribe((event) => {
          if (event.groupId === this.groupId) {
            this.enqueueLiveEvent({ kind: 'edit', event });
          }
        });
    }
    return this.wsService
      .subscribeToPrivateEditedMessages()
      .subscribe((event) => {
        if (event.privateChatId === this.privateChatId) {
          this.enqueueLiveEvent({ kind: 'edit', event });
        }
      });
  }

  private async decryptEditedText(e2eePayload: string): Promise<string | null> {
    if (!e2eePayload) {
      return null;
    }
    try {
      const decrypted = await this.e2eeService.decryptPayload(e2eePayload);
      const parsed = this.parseDecryptedMessageBody(decrypted);
      return parsed.text || null;
    } catch (err) {
      console.error('Failed to decrypt edited message', err);
      return null;
    }
  }

  private applyEditedMessage(event: ChatMessageEditedDto, text: string): void {
    const target = this.messages.find(
      (msg) =>
        (Boolean(event.clientMessageId) &&
          msg.clientMessageId === event.clientMessageId) ||
        (event.messageId != null && msg.id === event.messageId),
    );
    if (!target || target.deleted || target.kind !== 'text') {
      return;
    }
    if (target.editedAt && event.editedAt) {
      const currentEditedMs = Date.parse(target.editedAt);
      const incomingEditedMs = Date.parse(event.editedAt);
      if (
        !Number.isNaN(currentEditedMs) &&
        !Number.isNaN(incomingEditedMs) &&
        incomingEditedMs < currentEditedMs
      ) {
        return;
      }
    }
    target.content = text;
    target.editedAt = event.editedAt ?? new Date().toISOString();
    target.edited = true;
    this.applySearch();
  }

  private subscribeToActiveReactions(): Subscription {
    if (this.isGroupChat && this.groupId) {
      return this.wsService
        .subscribeToGroupReactions(this.groupId)
        .subscribe((event) => {
          if (event.groupId === this.groupId) {
            void this.handleReactionEvent(event);
          }
        });
    }

    return this.wsService.subscribeToPrivateReactions().subscribe((event) => {
      if (event.privateChatId === this.privateChatId) {
        void this.handleReactionEvent(event);
      }
    });
  }

  get chatTitle(): string {
    return this.isGroupChat ? this.username : `Chat with ${this.username}`;
  }

  private get isGroupChat(): boolean {
    return !!this.groupId;
  }

  private get activeConversationId(): number | undefined {
    return (this.isGroupChat ? this.groupId : this.privateChatId) ?? undefined;
  }

  private loadMessages(): void {
    const conversationId = this.activeConversationId;
    if (!conversationId) {
      this.toast.error('Chat unavailable', 'Could not identify this chat.');
      return;
    }

    const messages$ = this.isGroupChat
      ? this.groupChatService.getMessages(conversationId)
      : this.chatService.getMessages(conversationId);

    this.loadMessagesSub?.unsubscribe();
    const generation = ++this.loadGeneration;
    this.isLoadingHistory = true;
    this.loadMessagesSub = messages$.subscribe({
      next: (msgs) => {
        this.decryptMessages(msgs, generation);
        this.shouldScroll = true;
      },
      error: () => {
        if (generation !== this.loadGeneration) {
          return;
        }
        this.finishHistoryRefresh();
        console.error('Error loading messages for chat');
        this.toast.error('Chat load failed', 'Could not load messages.');
      },
    });
  }

  private subscribeToActiveMessages(): Subscription {
    if (this.isGroupChat && this.groupId) {
      return this.wsService
        .subscribeToGroupMessages(this.groupId)
        .subscribe((event) => {
          if (event.groupId === this.groupId) {
            this.decryptAndAppendMessage(event);
          }
        });
    }

    return this.wsService.subscribeToPrivateMessages().subscribe((event) => {
      if (event.privateChatId === this.privateChatId) {
        this.decryptAndAppendMessage(event);
      }
    });
  }

  private subscribeToActiveDeletedMessages(): Subscription {
    if (this.isGroupChat && this.groupId) {
      return this.wsService
        .subscribeToDeletedGroupMessages(this.groupId)
        .subscribe((event) => this.handleDeletedMessage(event));
    }

    return this.wsService
      .subscribeToDeletedPrivateMessages()
      .subscribe((event) => this.handleDeletedMessage(event));
  }

  ngAfterViewChecked(): void {
    if (this.shouldScroll) {
      this.scrollToBottom();
      this.shouldScroll = false;
    }
  }

  scrollToBottom(): void {
    try {
      this.messageContainer.nativeElement.scrollTop =
        this.messageContainer.nativeElement.scrollHeight;
    } catch (err) {
      console.error('Scroll to bottom failed:', err);
    }
  }

  sendMessage(): void {
    if (!this.newMessage.trim()) return;

    this.stopTyping();
    void this.sendEncryptedTextMessage(this.newMessage);
  }

  deleteMessage(message: ChatMessageView): void {
    if (
      message.senderUsername !== this.currentUsername ||
      !message.clientMessageId ||
      message.deleted
    ) {
      return;
    }

    if (!confirm('Delete this message?')) {
      return;
    }

    const sent = this.wsService.sendDeleteMessage(message.clientMessageId);

    if (!sent) {
      this.toast.error(
        'Message not deleted',
        'Connection unavailable. Please try again.',
      );
    }
  }

  onClose(): void {
    this.stopTyping();
    this.closeChat.emit();
  }

  onComposerInput(value: string): void {
    if (!value.trim()) {
      this.stopTyping();
      return;
    }

    if (!this.isTyping) {
      this.isTyping = true;
      this.sendTypingEvent('typing_start');
    }

    this.resetTypingIdleTimer();
  }

  get typingIndicatorLabel(): string {
    const names = Array.from(this.typingUsers.keys());

    if (names.length === 0) {
      return '';
    }

    if (names.length === 1) {
      return `${names[0]} is typing...`;
    }

    if (names.length === 2) {
      return `${names[0]} and ${names[1]} are typing...`;
    }

    return 'Several people are typing...';
  }

  private async initializeE2ee(): Promise<void> {
    try {
      await this.e2eeService.ensureDeviceRegistered();
      await this.refreshDevices();
    } catch {
      console.error('Failed to initialize end-to-end encryption');
      this.toast.warn(
        'Encryption setup issue',
        'Some messages may not be available until retry.',
      );
    }
  }

  private decryptMessages(
    messages: ChatMessageDto[],
    generation = this.loadGeneration,
  ): void {
    Promise.all(
      messages.map(async (msg, index) => {
        try {
          return await this.toViewMessage(msg);
        } catch (err) {
          console.error(
            'Failed to decrypt message',
            {
              conversationId: this.activeConversationId,
              messageIndex: index,
            },
            err,
          );
          return null;
        }
      }),
    )
      .then((viewMessages) => {
        if (generation !== this.loadGeneration) {
          return;
        }
        const successfulMessages = viewMessages.filter(
          (msg): msg is ChatMessageView => msg !== null,
        );
        if (successfulMessages.length !== viewMessages.length) {
          console.warn('Some messages failed to decrypt', {
            conversationId: this.activeConversationId,
            totalMessages: viewMessages.length,
            decryptedMessages: successfulMessages.length,
          });
        }
        this.formattedMessages.clear();
        this.messages = successfulMessages;
        this.replayPendingReactions();
        this.finishHistoryRefresh();
        this.applySearch();
        this.shouldScroll = true;
      })
      .catch((err) => {
        if (generation !== this.loadGeneration) {
          return;
        }
        this.finishHistoryRefresh();
        console.error(
          'Failed to decrypt one or more messages',
          this.activeConversationId,
          err,
        );
      });
  }

  private handleChatError(event: ChatErrorDto): void {
    if (
      this.pendingEdit &&
      event.editRequestId === this.pendingEdit.requestId
    ) {
      this.failEdit(
        this.pendingEdit,
        event.error || 'Could not update message.',
      );
    }
    this.toast.error('Action failed', event.error || 'Something went wrong.');
  }

  private handleDeletedMessage(event: ChatMessageDeletedDto): void {
    this.enqueueLiveEvent({ kind: 'delete', event });
  }

  private applyDeletedMessage(event: ChatMessageDeletedDto): void {
    this.messages = this.messages.map((message) =>
      message.clientMessageId === event.clientMessageId
        ? {
            ...message,
            deleted: true,
            content: 'Message deleted',
            stickerId: undefined,
            stickerSrc: undefined,
            stickerLabel: undefined,
          }
        : message,
    );

    this.applySearch();
  }

  private decryptAndAppendMessage(message: ChatMessageDto): void {
    this.enqueueLiveEvent({ kind: 'message', message });
  }

  private finishHistoryRefresh(): void {
    this.isLoadingHistory = false;
    void this.drainLiveEvents();
  }

  private enqueueLiveEvent(event: LiveChatEvent): void {
    if (this.destroyed) {
      return;
    }
    this.pendingLiveEvents.push(event);
    void this.drainLiveEvents();
  }

  private async drainLiveEvents(): Promise<void> {
    if (this.processingLiveEvents || this.isLoadingHistory || this.destroyed) {
      return;
    }

    this.processingLiveEvents = true;
    try {
      // Keep the head event queued across awaits. A refresh may begin while
      // decryption is in progress, so apply it only to the installed history.
      while (
        !this.isLoadingHistory &&
        !this.destroyed &&
        this.pendingLiveEvents.length > 0
      ) {
        const liveEvent = this.pendingLiveEvents[0];
        try {
          switch (liveEvent.kind) {
            case 'message': {
              if (this.isDuplicateMessage(liveEvent.message)) {
                break;
              }
              const message = await (liveEvent.decrypted ??= this.toViewMessage(
                liveEvent.message,
              ));
              if (this.isLoadingHistory || this.destroyed) {
                return;
              }
              if (message && !this.isDuplicateMessage(liveEvent.message)) {
                this.appendMessage(message);
              }
              break;
            }
            case 'delete':
              this.applyDeletedMessage(liveEvent.event);
              break;
            case 'reaction': {
              const emoji =
                liveEvent.event.action === 'ADD'
                  ? await (liveEvent.emoji ??= this.decryptReactionEmoji(
                      liveEvent.event.e2eePayload,
                    ))
                  : null;
              if (this.isLoadingHistory || this.destroyed) {
                return;
              }
              this.processReactionEvent(liveEvent.event, emoji);
              break;
            }
            case 'edit': {
              const acknowledged = this.matchEditAcknowledgement(
                liveEvent.event,
              );
              const text =
                acknowledged?.text ??
                (await (liveEvent.decrypted ??= this.decryptEditedText(
                  liveEvent.event.e2eePayload,
                )));
              if (this.isLoadingHistory || this.destroyed) {
                return;
              }
              if (text) {
                this.applyEditedMessage(liveEvent.event, text);
              }
              if (acknowledged && this.pendingEdit === acknowledged) {
                this.cancelEditing();
              }
              break;
            }
          }
        } catch (err) {
          console.error(
            'Failed to process live chat event',
            liveEvent.kind,
            err,
          );
        }
        this.pendingLiveEvents.shift();
      }
    } finally {
      this.processingLiveEvents = false;
    }
  }

  private appendMessage(message: ChatMessageView): void {
    this.messages.push(message);
    this.replayPendingReactions();

    if (message.senderUsername !== this.currentUsername) {
      this.typingUsers.delete(message.senderUsername ?? '');
    }

    this.applySearch();
    this.shouldScroll = !this.searchQuery.trim();
  }

  private async toViewMessage(
    message: ChatMessageDto,
  ): Promise<ChatMessageView | null> {
    let content = message.content ?? null;
    let timestamp = message.timestamp;
    let kind: ChatMessageView['kind'] = 'text';
    let stickerId: string | undefined;
    let stickerSrc: string | undefined;
    let stickerLabel: string | undefined;

    if (message.e2eePayload) {
      const decrypted = await this.e2eeService.decryptPayload(
        message.e2eePayload,
      );
      const parsed = this.parseDecryptedMessageBody(decrypted);
      content = parsed.text;
      kind = parsed.kind;

      if (parsed.clientTimestamp) {
        timestamp = parsed.clientTimestamp;
      }

      if (parsed.kind === 'sticker' && parsed.stickerId) {
        const sticker = findChatSticker(parsed.stickerId);
        stickerId = parsed.stickerId;
        stickerSrc = sticker?.src;
        stickerLabel = parsed.stickerLabel ?? sticker?.label ?? 'Sticker';
      }
    }

    if (!content) {
      content = message.e2eePayload
        ? 'Unable to decrypt message'
        : 'Encrypted message';
    }
    const reactionGroups = await this.decryptReactions(message.reactions ?? []);

    return {
      id: message.id,
      kind: stickerSrc ? kind : 'text',
      content,
      stickerId,
      stickerSrc,
      stickerLabel,
      senderUsername: message.senderUsername,
      privateChatId: message.privateChatId || undefined,
      groupId: message.groupId || undefined,
      timestamp,
      clientMessageId: message.clientMessageId,
      reactionGroups,
      editedAt: message.editedAt,
      edited: message.edited ?? Boolean(message.editedAt),
      editDeadline: message.editDeadline,
      editAllowed: message.editAllowed,
    };
  }

  insertEmoji(emoji: string): void {
    const input = this.messageInput?.nativeElement;

    if (!input) {
      this.newMessage += emoji;
      return;
    }

    const start = input.selectionStart ?? this.newMessage.length;
    const end = input.selectionEnd ?? start;

    this.newMessage =
      this.newMessage.slice(0, start) + emoji + this.newMessage.slice(end);

    this.closeReactionPickers();

    setTimeout(() => {
      input.focus();
      const cursorPosition = start + emoji.length;
      input.setSelectionRange(cursorPosition, cursorPosition);
    }, 0);
  }

  sendSticker(sticker: ChatSticker): void {
    this.closeReactionPickers();
    void this.sendEncryptedStickerMessage(sticker);
  }

  toggleEmojiPicker(): void {
    this.isEmojiPickerOpen = !this.isEmojiPickerOpen;
    this.isStickerPickerOpen = false;
  }

  toggleStickerPicker(): void {
    this.isStickerPickerOpen = !this.isStickerPickerOpen;
    this.isEmojiPickerOpen = false;
  }

  closeReactionPickers(): void {
    this.isEmojiPickerOpen = false;
    this.isStickerPickerOpen = false;
  }

  private async sendEncryptedTextMessage(plaintext: string): Promise<void> {
    await this.sendEncryptedChatBody({
      kind: 'text',
      text: plaintext,
    });
  }

  private async decryptReactions(
    reactions: ChatMessageReactionDto[],
  ): Promise<ReactionGroupView[]> {
    let groups: ReactionGroupView[] = [];
    for (const reaction of reactions) {
      if (!reaction.reactionKey || !reaction.senderUsername) {
        continue;
      }
      const emoji = await this.decryptReactionEmoji(reaction.e2eePayload);
      if (!emoji) {
        continue;
      }
      groups = this.applyReactionAddition(
        groups,
        emoji,
        reaction.senderUsername,
        reaction.reactionKey,
      );
    }
    return groups;
  }

  private async sendEncryptedStickerMessage(
    sticker: ChatSticker,
  ): Promise<void> {
    await this.sendEncryptedChatBody({
      kind: 'sticker',
      stickerId: sticker.id,
      alt: sticker.label,
    });
  }

  private async sendEncryptedChatBody(
    body:
      | Omit<EncryptedTextMessageBodyV2, 'v' | 'clientTimestamp'>
      | Omit<EncryptedStickerMessageBodyV2, 'v' | 'clientTimestamp'>,
  ): Promise<void> {
    try {
      await this.e2eeService.ensureDeviceRegistered();
      this.devices = await this.fetchDevices();

      if (!this.devices.length) {
        this.devices = await this.fetchDevices(true);

        if (!this.devices.length) {
          console.error('No devices available for encryption');
          this.toast.error(
            'Message not sent',
            'No recipient devices available for encryption.',
          );
          return;
        }
      }

      const clientTimestamp = new Date().toISOString();

      const encryptedBody:
        | EncryptedTextMessageBodyV2
        | EncryptedStickerMessageBodyV2 = {
        v: 2,
        ...body,
        clientTimestamp,
      };

      const payload = await this.e2eeService.encryptForDevices(
        JSON.stringify(encryptedBody),
        this.devices,
      );

      const message: ChatMessageDto = {
        timestamp: clientTimestamp,
        senderUsername: this.currentUsername ? this.currentUsername : 'Unknown',
        privateChatId:
          (this.isGroupChat ? undefined : this.privateChatId) ?? undefined,
        groupId: this.isGroupChat ? this.groupId : null,
        senderDeviceId: payload.senderDeviceId,
        e2eePayload: JSON.stringify(payload),
        clientMessageId: crypto.randomUUID(),
      };

      const isConnected = await this.wsService.ensureConnected();

      if (!isConnected) {
        console.error('WebSocket not connected. Message not sent.');
        this.toast.error(
          'Message not sent',
          'Connection unavailable. Please try again.',
        );
        return;
      }

      const sent = this.isGroupChat
        ? this.wsService.sendGroupMessage(message)
        : this.wsService.sendPrivateMessage(message);

      if (!sent) {
        console.error('WebSocket not connected. Message not sent.');
        this.toast.error(
          'Message not sent',
          'Connection unavailable. Please try again.',
        );
        return;
      }

      this.decryptAndAppendMessage(message);

      if (body.kind === 'text') {
        this.newMessage = '';
      }
    } catch (error) {
      console.error('Failed to send encrypted message', error);
      this.toast.error('Message failed', 'Could not send message.');
    }
  }
  getMessageKey(msg: ChatMessageView): string {
    return (
      msg.clientMessageId ??
      (msg.id != null
        ? `id:${msg.id}`
        : `${msg.senderUsername ?? ''}:${msg.timestamp}`)
    );
  }
  canEditMessage(msg: ChatMessageView): boolean {
    if (
      msg.senderUsername !== this.currentUsername ||
      msg.deleted ||
      msg.kind !== 'text' ||
      msg.editAllowed !== true ||
      !(msg.clientMessageId || msg.id != null)
    ) {
      return false;
    }
    if (msg.editDeadline) {
      const deadlineMs = Date.parse(msg.editDeadline);
      if (Number.isNaN(deadlineMs) || Date.now() > deadlineMs) {
        return false;
      }
    }
    return true;
  }
  startEditing(msg: ChatMessageView): void {
    if (this.isSavingEdit || !this.canEditMessage(msg)) return;
    const key = this.getMessageKey(msg);
    if (this.editingMessageKey === key) return;
    this.editingMessageKey = key;
    this.editingText = msg.content;
    this.editErrorMessage = '';
  }
  private clearEditTimeout(): void {
    if (this.editTimeoutTimer !== null) {
      clearTimeout(this.editTimeoutTimer);
      this.editTimeoutTimer = null;
    }
  }

  cancelEditing(): void {
    this.clearEditTimeout();
    this.pendingEdit = null;
    this.editingMessageKey = null;
    this.editingText = '';
    this.editErrorMessage = '';
    this.isSavingEdit = false;
  }
  async saveEdit(msg: ChatMessageView): Promise<void> {
    if (this.isSavingEdit || this.editingMessageKey !== this.getMessageKey(msg))
      return;
    if (!this.canEditMessage(msg)) {
      this.editErrorMessage = 'This message can no longer be edited.';
      return;
    }
    const trimmed = this.editingText.trim();
    if (!trimmed) {
      this.editErrorMessage = 'Message cannot be empty';
      return;
    }
    if (trimmed.length > this.maxEditLength) {
      this.editErrorMessage = `Message cannot exceed ${this.maxEditLength} characters`;
      return;
    }
    if (trimmed === msg.content) {
      this.cancelEditing();
      return;
    }
    const pending: PendingEdit = {
      requestId: crypto.randomUUID(),
      messageId: msg.id,
      clientMessageId: msg.clientMessageId,
      text: trimmed,
    };
    this.pendingEdit = pending;
    this.isSavingEdit = true;
    this.editErrorMessage = '';
    try {
      await this.e2eeService.ensureDeviceRegistered();
      this.devices = await this.fetchDevices();
      if (!this.devices.length) {
        this.devices = await this.fetchDevices(true);
        if (!this.devices.length) {
          this.failEdit(
            pending,
            'No recipient devices available for encryption.',
          );
          return;
        }
      }
      const encryptedBody: EncryptedTextMessageBodyV2 = {
        v: 2,
        kind: 'text',
        text: trimmed,
        clientTimestamp: msg.timestamp,
      };
      const payload = await this.e2eeService.encryptForDevices(
        JSON.stringify(encryptedBody),
        this.devices,
      );
      const isConnected = await this.wsService.ensureConnected();
      if (this.pendingEdit !== pending || this.destroyed) return;
      if (!isConnected) {
        this.failEdit(pending, 'Connection unavailable. Please try again.');
        return;
      }
      pending.payload = JSON.stringify(payload);
      const dto: ChatMessageEditedDto = {
        editRequestId: pending.requestId,
        messageId: msg.id,
        clientMessageId: msg.clientMessageId,
        groupId: this.isGroupChat ? this.groupId : null,
        privateChatId: this.isGroupChat ? null : this.privateChatId,
        e2eePayload: pending.payload,
        senderDeviceId: payload.senderDeviceId,
      };
      const sent = this.wsService.sendEditMessage(dto);
      if (!sent) {
        this.failEdit(pending, 'Connection unavailable. Please try again.');
        return;
      }
      if (this.pendingEdit !== pending) return;
      this.editTimeoutTimer = setTimeout(() => {
        this.editTimeoutTimer = null;
        void this.reconcileEdit(pending);
      }, this.editAckTimeoutMs);
    } catch (err) {
      console.error('Failed to edit message', err);
      this.failEdit(pending, 'Could not update message.');
    }
  }

  private matchEditAcknowledgement(
    event: ChatMessageEditedDto,
  ): PendingEdit | null {
    const pending = this.pendingEdit;
    if (
      !pending ||
      pending.requestId !== event.editRequestId ||
      pending.payload !== event.e2eePayload ||
      !this.matchesEditTarget(pending, event.messageId, event.clientMessageId)
    ) {
      return null;
    }
    return pending;
  }

  private matchesEditTarget(
    pending: PendingEdit,
    messageId?: number,
    clientMessageId?: string,
  ): boolean {
    return pending.messageId != null
      ? pending.messageId === messageId
      : !!pending.clientMessageId &&
          pending.clientMessageId === clientMessageId;
  }

  private failEdit(pending: PendingEdit, message: string): void {
    if (this.pendingEdit !== pending) return;
    this.clearEditTimeout();
    this.pendingEdit = null;
    this.isSavingEdit = false;
    this.editErrorMessage = message;
  }

  private async reconcileEdit(pending: PendingEdit): Promise<void> {
    if (this.pendingEdit !== pending || this.destroyed) return;
    const conversationId = this.activeConversationId;
    if (conversationId == null) {
      this.failEdit(
        pending,
        'Could not confirm the edit. Your draft was preserved.',
      );
      return;
    }

    try {
      const history$ = this.isGroupChat
        ? this.groupChatService.getMessages(conversationId)
        : this.chatService.getMessages(conversationId);
      const history = await firstValueFrom(history$.pipe(timeout(5000)));
      if (this.pendingEdit !== pending || this.destroyed) return;

      // The persisted ciphertext is unique to this submission. Matching only
      // the message ID (or plaintext) would also accept edits from other devices.
      const saved = history.find((message) =>
        this.matchesEditTarget(pending, message.id, message.clientMessageId),
      );
      if (
        saved?.editedAt &&
        saved.e2eePayload &&
        saved.e2eePayload === pending.payload
      ) {
        this.enqueueLiveEvent({
          kind: 'edit',
          event: {
            editRequestId: pending.requestId,
            messageId: saved.id,
            clientMessageId: saved.clientMessageId,
            e2eePayload: saved.e2eePayload,
            senderDeviceId: saved.senderDeviceId ?? '',
            editedAt: saved.editedAt,
          },
          decrypted: Promise.resolve(pending.text),
        });
        this.cancelEditing();
        return;
      }
    } catch (err) {
      console.error('Could not confirm edit from history', err);
    }
    this.failEdit(
      pending,
      'Could not confirm the edit. Your draft was preserved.',
    );
  }

  private async refreshDevices(): Promise<void> {
    this.devices = await this.fetchDevices(true);
  }

  private fetchDevices(forceRefresh = false): Promise<DeviceDto[]> {
    const isCacheFresh =
      Date.now() - this.lastDevicesRefreshAt < this.devicesCacheTtlMs;

    if (!forceRefresh && this.devices.length && isCacheFresh) {
      return Promise.resolve(this.devices);
    }

    return new Promise<DeviceDto[]>((resolve) => {
      const conversationId = this.activeConversationId;

      if (!conversationId) {
        resolve([]);
        return;
      }

      const devices$ = this.isGroupChat
        ? this.groupChatService.getDevices(conversationId)
        : this.chatService.getDevices(conversationId);

      devices$.subscribe({
        next: (devices) => {
          this.lastDevicesRefreshAt = Date.now();
          resolve(devices);
        },
        error: (error) => {
          console.error('Error loading devices for chat', error);
          resolve([]);
        },
      });
    });
  }

  toggleSearch(): void {
    this.isSearchOpen = !this.isSearchOpen;

    if (this.isSearchOpen) {
      setTimeout(() => this.searchInput?.nativeElement.focus(), 0);
    } else {
      this.searchQuery = '';
      this.applySearch();
      this.shouldScroll = true;
    }
  }

  applySearch(): void {
    const query = this.searchQuery.trim().toLowerCase();

    if (!query) {
      this.matchedMessageIndexes = [];
      this.matchedMessageIndexSet.clear();
      this.activeMatchPosition = -1;
      return;
    }

    this.matchedMessageIndexes = this.messages
      .map((msg, index) => ({ index, content: msg.content.toLowerCase() }))
      .filter((entry) => entry.content.includes(query))
      .map((entry) => entry.index);

    this.matchedMessageIndexSet = new Set(this.matchedMessageIndexes);

    this.activeMatchPosition = this.matchedMessageIndexes.length ? 0 : -1;
    this.scrollToActiveSearchMatch();
  }

  goToNextMatch(): void {
    if (!this.matchedMessageIndexes.length) {
      return;
    }

    this.activeMatchPosition =
      (this.activeMatchPosition + 1) % this.matchedMessageIndexes.length;

    this.scrollToActiveSearchMatch();
  }

  goToPreviousMatch(): void {
    if (!this.matchedMessageIndexes.length) {
      return;
    }

    this.activeMatchPosition =
      (this.activeMatchPosition - 1 + this.matchedMessageIndexes.length) %
      this.matchedMessageIndexes.length;

    this.scrollToActiveSearchMatch();
  }

  get searchMatchLabel(): string {
    if (!this.searchQuery.trim() || !this.matchedMessageIndexes.length) {
      return `0 / ${this.matchedMessageIndexes.length}`;
    }

    return `${this.activeMatchPosition + 1} / ${this.matchedMessageIndexes.length}`;
  }

  isMessageMatch(index: number): boolean {
    return this.matchedMessageIndexSet.has(index);
  }

  isActiveSearchMatch(index: number): boolean {
    if (this.activeMatchPosition < 0) {
      return false;
    }

    return this.matchedMessageIndexes[this.activeMatchPosition] === index;
  }

  private scrollToActiveSearchMatch(): void {
    if (this.activeMatchPosition < 0 || !this.messageBubbles.length) {
      return;
    }

    const messageIndex = this.matchedMessageIndexes[this.activeMatchPosition];
    const bubble = this.messageBubbles.get(messageIndex)?.nativeElement;

    if (!bubble) {
      return;
    }

    bubble.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  private parseDecryptedMessageBody(
    decrypted: string | null,
  ): ParsedDecryptedMessageBody {
    if (!decrypted) {
      return this.emptyParsedMessage();
    }

    try {
      const parsed = JSON.parse(decrypted) as Partial<
        | EncryptedMessageBodyV1
        | EncryptedTextMessageBodyV2
        | EncryptedStickerMessageBodyV2
      >;

      if (parsed.v === 1 && typeof parsed.text === 'string') {
        const timestamp =
          typeof parsed.clientTimestamp === 'string' &&
          !Number.isNaN(Date.parse(parsed.clientTimestamp))
            ? parsed.clientTimestamp
            : null;

        return {
          kind: 'text',
          text: parsed.text,
          stickerId: null,
          stickerLabel: null,
          clientTimestamp: timestamp,
        };
      }

      if (
        parsed.v === 2 &&
        parsed.kind === 'text' &&
        typeof parsed.text === 'string'
      ) {
        return {
          kind: 'text',
          text: parsed.text,
          stickerId: null,
          stickerLabel: null,
          clientTimestamp: this.parseClientTimestamp(parsed.clientTimestamp),
        };
      }

      if (
        parsed.v === 2 &&
        parsed.kind === 'sticker' &&
        typeof parsed.stickerId === 'string'
      ) {
        const sticker = findChatSticker(parsed.stickerId);

        const label =
          typeof parsed.alt === 'string' && parsed.alt.trim()
            ? parsed.alt
            : (sticker?.label ?? 'Sticker');

        return {
          kind: 'sticker',
          text: label,
          stickerId: parsed.stickerId,
          stickerLabel: label,
          clientTimestamp: this.parseClientTimestamp(parsed.clientTimestamp),
        };
      }
    } catch {
      // Backward compatibility for older messages that encrypted raw plaintext only.
    }

    return {
      kind: 'text',
      text: decrypted,
      stickerId: null,
      stickerLabel: null,
      clientTimestamp: null,
    };
  }

  private emptyParsedMessage(): ParsedDecryptedMessageBody {
    return {
      kind: 'text',
      text: null,
      stickerId: null,
      stickerLabel: null,
      clientTimestamp: null,
    };
  }

  /**
   * Rendered form of a message, cached by message text so change detection
   * does not re-parse and re-sanitise every visible message on every cycle.
   */
  formatMessage(content?: string): SafeHtml {
    if (!content) {
      return '';
    }

    const cached = this.formattedMessages.get(content);

    if (cached !== undefined) {
      return cached;
    }

    const cleanHtml = renderChatMarkdown(content);
    const formatted = this.sanitizer.bypassSecurityTrustHtml(cleanHtml);

    this.formattedMessages.set(content, formatted);
    return formatted;
  }

  /** Whether a day separator should be shown above the message at `index`. */
  showDaySeparator(index: number): boolean {
    const message = this.messages[index];

    if (!message || Number.isNaN(Date.parse(message.timestamp))) {
      return false;
    }

    return (
      index === 0 ||
      !isSameLocalDay(this.messages[index - 1].timestamp, message.timestamp)
    );
  }

  daySeparatorLabel(timestamp: string): string {
    return dayLabel(timestamp, new Date(), this.locale);
  }

  private parseClientTimestamp(timestamp: string | undefined): string | null {
    return typeof timestamp === 'string' && !Number.isNaN(Date.parse(timestamp))
      ? timestamp
      : null;
  }

  private isDuplicateMessage(message: ChatMessageDto): boolean {
    if (
      message.id != null &&
      this.messages.some((existing) => existing.id === message.id)
    ) {
      return true;
    }
    if (message.clientMessageId) {
      return this.messages.some(
        (existing) => existing.clientMessageId === message.clientMessageId,
      );
    }

    return this.messages.some(
      (existing) =>
        (existing.privateChatId ?? null) === (message.privateChatId ?? null) &&
        (existing.groupId ?? null) === (message.groupId ?? null) &&
        existing.senderUsername === message.senderUsername &&
        existing.timestamp === message.timestamp,
    );
  }

  getAvatarPicUrl(senderUsername: string | undefined): string | null {
    if (!senderUsername) {
      return null;
    }

    return senderUsername === this.currentUsername
      ? this.currentUserPicUrl
      : this.otherUserPicUrl;
  }

  getAvatarFallback(senderUsername: string | undefined): string {
    if (senderUsername) {
      return senderUsername.charAt(0).toUpperCase();
    }

    return '?';
  }

  private handleTypingIndicator(event: TypingIndicatorDto): void {
    if (
      !this.isTypingEventForActiveChat(event) ||
      !event.username ||
      event.username === this.currentUsername
    ) {
      return;
    }

    if (event.type === 'typing_start') {
      this.typingUsers.set(
        event.username,
        Date.now() + this.typingStaleTimeoutMs,
      );
      return;
    }

    if (event.type === 'typing_stop') {
      this.typingUsers.delete(event.username);
    }
  }

  private resetTypingIdleTimer(): void {
    if (this.typingIdleTimer) {
      clearTimeout(this.typingIdleTimer);
    }

    this.typingIdleTimer = setTimeout(
      () => this.stopTyping(),
      this.typingIdleTimeoutMs,
    );
  }

  private stopTyping(): void {
    if (this.typingIdleTimer) {
      clearTimeout(this.typingIdleTimer);
      this.typingIdleTimer = null;
    }

    if (!this.isTyping) {
      return;
    }

    this.isTyping = false;
    this.sendTypingEvent('typing_stop');
  }

  private sendTypingEvent(type: TypingIndicatorDto['type']): void {
    this.wsService.sendTypingIndicator({
      type,
      privateChatId: this.isGroupChat ? null : this.privateChatId,
      groupId: this.isGroupChat ? this.groupId : null,
    });
  }

  private isTypingEventForActiveChat(event: TypingIndicatorDto): boolean {
    return this.isGroupChat
      ? event.groupId === this.groupId
      : event.privateChatId === this.privateChatId;
  }

  private removeStaleTypingUsers(): void {
    const now = Date.now();

    Array.from(this.typingUsers.entries()).forEach(([username, expiresAt]) => {
      if (expiresAt <= now) {
        this.typingUsers.delete(username);
      }
    });
  }

  private clearTypingTimers(): void {
    if (this.typingIdleTimer) {
      clearTimeout(this.typingIdleTimer);
      this.typingIdleTimer = null;
    }

    if (this.typingStaleSweepTimer) {
      clearInterval(this.typingStaleSweepTimer);
      this.typingStaleSweepTimer = null;
    }
  }

  // Group Management Methods
  toggleGroupDetails(): void {
    this.showGroupDetails = !this.showGroupDetails;

    if (this.showGroupDetails) {
      this.loadGroupDetails();
      this.loadAllUsers();
    }
  }

  loadGroupDetails(): void {
    if (!this.groupId) return;

    this.groupService.getGroupDetails(this.groupId).subscribe({
      next: (group) => {
        this.groupDetails = group;

        const currentMember = group.members?.find(
          (m) => m.user.username === this.currentUsername,
        );

        if (currentMember) {
          this.currentUserRole = currentMember.role;
          this.isGroupAdmin = currentMember.role === 'ADMIN';
        }

        this.filterInviteUsers();
      },
      error: (err) => {
        console.error('Error loading group details:', err);
      },
    });
  }

  loadAllUsers(): void {
    this.userService.getAllUsers().subscribe({
      next: (users) => {
        this.allUsers = users;
        this.filterInviteUsers();
      },
    });
  }

  filterInviteUsers(): void {
    if (!this.groupDetails || !this.allUsers.length) {
      this.usersToInvite = [];
      return;
    }

    const memberIds = new Set(
      this.groupDetails.members?.map((m) => m.user.id) || [],
    );

    this.usersToInvite = this.allUsers.filter((u) => !memberIds.has(u.id));
  }

  addMemberToGroup(userId: number): void {
    if (!this.groupId) return;

    this.groupService.addMember(this.groupId, userId).subscribe({
      next: () => {
        this.toast.success('Member added', 'User was added to the group.');
        this.loadGroupDetails();
        void this.refreshDevices();
      },
      error: (err) => {
        console.error('Error adding member to group:', err);
        this.toast.error('Failed to add member', 'Make sure you are an admin.');
      },
    });
  }

  removeMemberFromGroup(userId: number): void {
    if (!this.groupId) return;

    this.groupService.removeMember(this.groupId, userId).subscribe({
      next: () => {
        this.toast.success(
          'Member removed',
          'User was removed from the group.',
        );
        this.loadGroupDetails();
        void this.refreshDevices();
      },
      error: (err) => {
        console.error('Error removing member from group:', err);
        this.toast.error(
          'Failed to remove member',
          'Make sure you are an admin and at least one admin remains.',
        );
      },
    });
  }

  leaveGroup(): void {
    if (!this.groupId) return;

    this.groupService.leaveGroup(this.groupId).subscribe({
      next: () => {
        this.toast.success('Group left', 'You left the group.');
        this.onClose();
      },
      error: (err) => {
        console.error('Error leaving group:', err);
        this.toast.error(
          'Failed to leave group',
          'Make sure another admin exists if you are the last admin.',
        );
      },
    });
  }

  /*methods related to the emoji-reaction inside chat/*group, chat/*private  */
  getMessageReactionKey(msg: ChatMessageView): string {
    if (msg.id != null) {
      return `id:${msg.id}`;
    }
    if (msg.clientMessageId) {
      return `cid:${msg.clientMessageId}`;
    }
    return `ts:${msg.timestamp}:${msg.senderUsername ?? ''}`;
  }

  toggleReactionMenu(msg: ChatMessageView, event?: Event): void {
    const key = this.getMessageReactionKey(msg);
    if (this.activeReactionMessageKey === key) {
      this.closeMessageReactionMenu();
    } else {
      this.reactionTriggerEl =
        (event?.currentTarget as HTMLElement | null) ?? null;
      this.activeReactionMessageKey = key;
      this.isReactionFullPickerOpen = false;
      setTimeout(() => {
        document
          .querySelector<HTMLButtonElement>(
            '.message-reaction-picker-bar .quick-reaction-btn',
          )
          ?.focus();
      }, 0);
    }
  }

  openFullReactionPicker(): void {
    this.isReactionFullPickerOpen = !this.isReactionFullPickerOpen;
  }

  closeMessageReactionMenu(): void {
    this.activeReactionMessageKey = null;
    this.isReactionFullPickerOpen = false;
    const trigger = this.reactionTriggerEl;
    this.reactionTriggerEl = null;
    trigger?.focus();
  }

  async toggleReaction(msg: ChatMessageView, emoji: string): Promise<void> {
    if (msg.deleted || (msg.id == null && !msg.clientMessageId)) {
      return;
    }

    const opKey = `${this.getMessageReactionKey(msg)}:${emoji}`;
    if (this.inFlightReactions.has(opKey)) {
      return;
    }
    this.inFlightReactions.add(opKey);

    try {
      const existing = (msg.reactionGroups ?? []).find(
        (g) => g.emoji === emoji && g.reactedByCurrentUser,
      );

      if (existing) {
        const keysToRemove =
          existing.userKeys[this.currentUsername ?? ''] ?? [];
        const allSent =
          keysToRemove.length > 0 &&
          keysToRemove.every((key) =>
            this.wsService.sendReaction({
              messageId: msg.id,
              clientMessageId: msg.clientMessageId,
              action: 'REMOVE',
              reactionKey: key,
            }),
          );
        if (!allSent) {
          this.toast.error(
            'Reaction not removed',
            'Connection unavailable. Please try again.',
          );
        }
        return;
      }

      await this.e2eeService.ensureDeviceRegistered();
      this.devices = await this.fetchDevices();
      if (!this.devices.length) {
        this.devices = await this.fetchDevices(true);
      }
      if (!this.devices.length) {
        this.toast.error(
          'Reaction not sent',
          'No recipient devices available for encryption.',
        );
        return;
      }

      const payload = await this.e2eeService.encryptForDevices(
        JSON.stringify({ v: 1, type: 'reaction', emoji }),
        this.devices,
      );

      const sent = this.wsService.sendReaction({
        messageId: msg.id,
        clientMessageId: msg.clientMessageId,
        action: 'ADD',
        reactionKey: crypto.randomUUID(),
        e2eePayload: JSON.stringify(payload),
        senderDeviceId: payload.senderDeviceId,
      });
      if (!sent) {
        this.toast.error(
          'Reaction not sent',
          'Connection unavailable. Please try again.',
        );
      }
    } catch (error) {
      console.error('Failed to send encrypted reaction', error);
      this.toast.error('Reaction failed', 'Could not encrypt reaction.');
    } finally {
      this.inFlightReactions.delete(opKey);
      this.closeMessageReactionMenu();
    }
  }

  private handleReactionEvent(event: ChatMessageReactionDto): void {
    if (!event.reactionKey || !event.senderUsername) {
      return;
    }
    this.enqueueLiveEvent({ kind: 'reaction', event });
  }

  private processReactionEvent(
    event: ChatMessageReactionDto,
    emoji: string | null,
  ): void {
    const target = this.messages.find(
      (m) =>
        (event.messageId != null && m.id === event.messageId) ||
        (!!event.clientMessageId &&
          m.clientMessageId === event.clientMessageId),
    );
    if (!target) {
      if (this.pendingReactionEvents.length < 200) {
        this.pendingReactionEvents.push({ event, emoji });
      }
      return;
    }
    if (!event.senderUsername) {
      return;
    }

    const groups = [...(target.reactionGroups ?? [])];
    if (event.action === 'REMOVE') {
      target.reactionGroups = this.applyReactionRemoval(
        groups,
        event.senderUsername,
        event.reactionKey,
      );
    } else if (emoji) {
      target.reactionGroups = this.applyReactionAddition(
        groups,
        emoji,
        event.senderUsername,
        event.reactionKey,
      );
    }
  }

  private replayPendingReactions(): void {
    const pending = this.pendingReactionEvents;
    this.pendingReactionEvents = [];
    for (const { event, emoji } of pending) {
      this.processReactionEvent(event, emoji);
    }
  }

  private async decryptReactionEmoji(
    e2eePayload?: string,
  ): Promise<string | null> {
    if (!e2eePayload) {
      return null;
    }
    const decrypted = await this.e2eeService.decryptPayload(e2eePayload);
    if (!decrypted) {
      return null;
    }
    try {
      const parsed = JSON.parse(decrypted) as { type?: string; emoji?: string };
      if (parsed.type === 'reaction' && typeof parsed.emoji === 'string') {
        return parsed.emoji;
      }
    } catch {
      return null;
    }
    return null;
  }

  private applyReactionAddition(
    groups: ReactionGroupView[],
    emoji: string,
    sender: string,
    reactionKey: string,
  ): ReactionGroupView[] {
    const next = [...groups];
    const idx = next.findIndex((g) => g.emoji === emoji);
    if (idx >= 0) {
      const existing = next[idx];
      const existingSenderKeys = existing.userKeys[sender] ?? [];
      const updatedSenderKeys = existingSenderKeys.includes(reactionKey)
        ? existingSenderKeys
        : [...existingSenderKeys, reactionKey];
      const updatedUsers = existing.users.includes(sender)
        ? existing.users
        : [...existing.users, sender];
      next[idx] = {
        ...existing,
        users: updatedUsers,
        userKeys: {
          ...existing.userKeys,
          [sender]: updatedSenderKeys,
        },
        reactedByCurrentUser: updatedUsers.includes(this.currentUsername ?? ''),
      };
      return next;
    }

    next.push({
      emoji,
      users: [sender],
      userKeys: { [sender]: [reactionKey] },
      reactedByCurrentUser: sender === this.currentUsername,
    });
    return next;
  }

  private applyReactionRemoval(
    groups: ReactionGroupView[],
    sender: string,
    reactionKey: string,
  ): ReactionGroupView[] {
    const next = [...groups];
    const idx = next.findIndex((g) =>
      (g.userKeys[sender] ?? []).includes(reactionKey),
    );
    if (idx === -1) {
      return next;
    }

    const existing = next[idx];
    const remainingKeys = (existing.userKeys[sender] ?? []).filter(
      (k) => k !== reactionKey,
    );
    const updatedUserKeys = { ...existing.userKeys };
    let updatedUsers = existing.users;

    if (remainingKeys.length === 0) {
      delete updatedUserKeys[sender];
      updatedUsers = existing.users.filter((u) => u !== sender);
    } else {
      updatedUserKeys[sender] = remainingKeys;
    }

    if (updatedUsers.length === 0) {
      next.splice(idx, 1);
    } else {
      next[idx] = {
        ...existing,
        users: updatedUsers,
        userKeys: updatedUserKeys,
        reactedByCurrentUser: updatedUsers.includes(this.currentUsername ?? ''),
      };
    }
    return next;
  }
}
