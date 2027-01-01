/// <reference types="jasmine" />

import {
  ComponentFixture,
  TestBed,
  discardPeriodicTasks,
  fakeAsync,
  flushMicrotasks,
  tick,
} from '@angular/core/testing';
import { of, Subject } from 'rxjs';
import { UiToastService } from '../../core/services/ui-toast.service';
import { ChatMessageDto } from '../../models/dtos/ChatMessageDto';
import { ChatMessageReactionDto } from '../../models/dtos/ChatMessageReactionDto';
import { ChatMessageDeletedDto } from '../../models/dtos/ChatMessageDeletedDto';
import { ChatMessageEditedDto } from '../../models/dtos/ChatMessageEditedDto';
import { ChatErrorDto } from '../../models/dtos/ChatErrorDto';
import { TypingIndicatorDto } from '../../models/dtos/TypingIndicatorDto';
import { DeviceDto } from '../../models/dtos/DeviceDto';
import { E2eeService } from '../../services/e2ee.service';
import { GroupChatService } from '../../services/group-chat.service';
import { PrivateChatService } from '../../services/private-chat.service';
import { WebSocketService } from '../../services/web-socket.service';
import {
  PrivateChatDialogComponent,
  ReactionGroupView,
} from './private-chat-dialog.component';
import { GroupService } from '../../services/group.service';
import { UserService } from '../../services/user.service';
import { By } from '@angular/platform-browser';

describe('PrivateChatDialogComponent typing indicators', () => {
  let fixture: ComponentFixture<PrivateChatDialogComponent>;
  let component: PrivateChatDialogComponent;
  let typingEvents: Subject<TypingIndicatorDto>;
  let wsService: jasmine.SpyObj<WebSocketService>;

  beforeEach(async () => {
    typingEvents = new Subject<TypingIndicatorDto>();
    wsService = jasmine.createSpyObj<WebSocketService>('WebSocketService', [
      'subscribeToPrivateMessages',
      'subscribeToTypingIndicators',
      'sendTypingIndicator',
      'ensureConnected',
      'sendPrivateMessage',
      'sendGroupMessage',
      'subscribeToGroupMessages',
      'subscribeToDeletedPrivateMessages',
      'subscribeToDeletedGroupMessages',
      'sendDeleteMessage',
      'subscribeToPrivateEditedMessages',
      'subscribeToGroupEditedMessages',
      'sendEditMessage',
      'subscribeToChatErrors',
      'subscribeToPrivateReactions',
      'subscribeToGroupReactions',
      'sendReaction',
    ]);
    wsService.subscribeToPrivateMessages.and.returnValue(of<ChatMessageDto>());
    wsService.subscribeToGroupMessages.and.returnValue(of<ChatMessageDto>());
    wsService.subscribeToDeletedPrivateMessages.and.returnValue(
      of<ChatMessageDeletedDto>(),
    );
    wsService.subscribeToDeletedGroupMessages.and.returnValue(
      of<ChatMessageDeletedDto>(),
    );
    wsService.subscribeToTypingIndicators.and.returnValue(
      typingEvents.asObservable(),
    );
    wsService.sendTypingIndicator.and.returnValue(true);
    wsService.ensureConnected.and.resolveTo(true);
    wsService.sendPrivateMessage.and.returnValue(true);
    wsService.sendGroupMessage.and.returnValue(true);
    wsService.subscribeToPrivateEditedMessages.and.returnValue(
      of<ChatMessageEditedDto>(),
    );
    wsService.subscribeToGroupEditedMessages.and.returnValue(
      of<ChatMessageEditedDto>(),
    );
    wsService.sendDeleteMessage.and.returnValue(true);
    wsService.sendEditMessage.and.returnValue(true);
    wsService.subscribeToChatErrors.and.returnValue(of<ChatErrorDto>());
    wsService.subscribeToPrivateReactions.and.returnValue(
      of<ChatMessageReactionDto>(),
    );
    wsService.subscribeToGroupReactions.and.returnValue(
      of<ChatMessageReactionDto>(),
    );
    wsService.sendReaction.and.returnValue(true);

    const chatService = jasmine.createSpyObj<PrivateChatService>(
      'PrivateChatService',
      ['getMessages', 'getDevices'],
    );
    chatService.getMessages.and.returnValue(of([]));
    chatService.getDevices.and.returnValue(of<DeviceDto[]>([]));

    const groupChatService = jasmine.createSpyObj<GroupChatService>(
      'GroupChatService',
      ['getMessages', 'getDevices'],
    );
    groupChatService.getMessages.and.returnValue(of([]));
    groupChatService.getDevices.and.returnValue(of<DeviceDto[]>([]));

    const e2eeService = jasmine.createSpyObj<E2eeService>('E2eeService', [
      'ensureDeviceRegistered',
      'encryptForDevices',
      'decryptPayload',
    ]);
    e2eeService.ensureDeviceRegistered.and.resolveTo();

    const toast = jasmine.createSpyObj<UiToastService>('UiToastService', [
      'error',
      'warn',
    ]);

    const groupService = jasmine.createSpyObj<GroupService>('GroupService', [
      'getGroupDetails',
    ]);
    const userService = jasmine.createSpyObj<UserService>('UserService', [
      'getProfilePictureUrl',
    ]);

    await TestBed.configureTestingModule({
      imports: [PrivateChatDialogComponent],
      providers: [
        { provide: WebSocketService, useValue: wsService },
        { provide: PrivateChatService, useValue: chatService },
        { provide: GroupChatService, useValue: groupChatService },
        { provide: E2eeService, useValue: e2eeService },
        { provide: UiToastService, useValue: toast },
        { provide: GroupService, useValue: groupService },
        { provide: UserService, useValue: userService },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(PrivateChatDialogComponent);
    component = fixture.componentInstance;
    component.username = 'bob';
    component.currentUsername = 'alice';
    component.privateChatId = 10;
    fixture.detectChanges();
  });

  afterEach(() => {
    fixture.destroy();
  });

  it('emits one typing start while active and a stop after local idle timeout', fakeAsync(() => {
    component.onComposerInput('h');
    component.onComposerInput('he');
    component.onComposerInput('hel');

    expect(wsService.sendTypingIndicator).toHaveBeenCalledTimes(1);
    expect(wsService.sendTypingIndicator).toHaveBeenCalledWith({
      type: 'typing_start',
      privateChatId: 10,
      groupId: null,
    });

    tick(5000);

    expect(wsService.sendTypingIndicator).toHaveBeenCalledTimes(2);
    expect(wsService.sendTypingIndicator).toHaveBeenCalledWith({
      type: 'typing_stop',
      privateChatId: 10,
      groupId: null,
    });
    discardPeriodicTasks();
  }));

  it('shows and clears incoming typing indicators for the active private chat', fakeAsync(() => {
    typingEvents.next({
      type: 'typing_start',
      privateChatId: 10,
      username: 'bob',
    });

    expect(component.typingIndicatorLabel).toBe('bob is typing...');

    typingEvents.next({
      type: 'typing_stop',
      privateChatId: 10,
      username: 'bob',
    });

    expect(component.typingIndicatorLabel).toBe('');
    discardPeriodicTasks();
  }));
});

describe('PrivateChatDialogComponent formatMessage', () => {
  let fixture: ComponentFixture<PrivateChatDialogComponent>;
  let component: PrivateChatDialogComponent;

  beforeEach(async () => {
    const typingEvents = new Subject<TypingIndicatorDto>();
    const wsService = jasmine.createSpyObj<WebSocketService>(
      'WebSocketService',
      [
        'subscribeToPrivateMessages',
        'subscribeToTypingIndicators',
        'sendTypingIndicator',
        'ensureConnected',
        'sendPrivateMessage',
        'sendGroupMessage',
        'subscribeToGroupMessages',
        'subscribeToDeletedPrivateMessages',
        'subscribeToDeletedGroupMessages',
        'sendDeleteMessage',
        'subscribeToPrivateEditedMessages',
        'subscribeToGroupEditedMessages',
        'sendEditMessage',
        'subscribeToChatErrors',
        'subscribeToPrivateReactions',
        'subscribeToGroupReactions',
        'sendReaction',
      ],
    );
    wsService.subscribeToPrivateMessages.and.returnValue(of<ChatMessageDto>());
    wsService.subscribeToGroupMessages.and.returnValue(of<ChatMessageDto>());
    wsService.subscribeToDeletedPrivateMessages.and.returnValue(
      of<ChatMessageDeletedDto>(),
    );
    wsService.subscribeToDeletedGroupMessages.and.returnValue(
      of<ChatMessageDeletedDto>(),
    );
    wsService.subscribeToTypingIndicators.and.returnValue(
      typingEvents.asObservable(),
    );
    wsService.sendTypingIndicator.and.returnValue(true);
    wsService.ensureConnected.and.resolveTo(true);
    wsService.sendPrivateMessage.and.returnValue(true);
    wsService.sendGroupMessage.and.returnValue(true);
    wsService.subscribeToPrivateEditedMessages.and.returnValue(
      of<ChatMessageEditedDto>(),
    );
    wsService.subscribeToGroupEditedMessages.and.returnValue(
      of<ChatMessageEditedDto>(),
    );
    wsService.sendDeleteMessage.and.returnValue(true);
    wsService.sendEditMessage.and.returnValue(true);
    wsService.subscribeToChatErrors.and.returnValue(of<ChatErrorDto>());
    wsService.subscribeToPrivateReactions.and.returnValue(
      of<ChatMessageReactionDto>(),
    );
    wsService.subscribeToGroupReactions.and.returnValue(
      of<ChatMessageReactionDto>(),
    );
    wsService.sendReaction.and.returnValue(true);

    const chatService = jasmine.createSpyObj<PrivateChatService>(
      'PrivateChatService',
      ['getMessages', 'getDevices'],
    );
    chatService.getMessages.and.returnValue(of([]));
    chatService.getDevices.and.returnValue(of<DeviceDto[]>([]));

    const groupChatService = jasmine.createSpyObj<GroupChatService>(
      'GroupChatService',
      ['getMessages', 'getDevices'],
    );
    groupChatService.getMessages.and.returnValue(of([]));
    groupChatService.getDevices.and.returnValue(of<DeviceDto[]>([]));

    const e2eeService = jasmine.createSpyObj<E2eeService>('E2eeService', [
      'ensureDeviceRegistered',
      'encryptForDevices',
      'decryptPayload',
    ]);
    e2eeService.ensureDeviceRegistered.and.resolveTo();

    const toast = jasmine.createSpyObj<UiToastService>('UiToastService', [
      'error',
      'warn',
    ]);

    const groupService = jasmine.createSpyObj<GroupService>('GroupService', [
      'getGroupDetails',
    ]);
    const userService = jasmine.createSpyObj<UserService>('UserService', [
      'getProfilePictureUrl',
    ]);

    await TestBed.configureTestingModule({
      imports: [PrivateChatDialogComponent],
      providers: [
        { provide: WebSocketService, useValue: wsService },
        { provide: PrivateChatService, useValue: chatService },
        { provide: GroupChatService, useValue: groupChatService },
        { provide: E2eeService, useValue: e2eeService },
        { provide: UiToastService, useValue: toast },
        { provide: GroupService, useValue: groupService },
        { provide: UserService, useValue: userService },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(PrivateChatDialogComponent);
    component = fixture.componentInstance;
    component.username = 'bob';
    component.currentUsername = 'alice';
    component.privateChatId = 10;
    fixture.detectChanges();
  });

  afterEach(() => {
    fixture.destroy();
  });

  /** Helper: extract the raw HTML string from SafeHtml. */
  function toHtml(safeHtml: unknown): string {
    // SafeHtml wraps the value; coerce to string via a temp element
    const div = document.createElement('div');
    div.innerHTML =
      (safeHtml as any)?.changingThisBreaksApplicationSecurity ??
      String(safeHtml);
    return div.innerHTML;
  }

  it('returns empty string for undefined input', () => {
    expect(component.formatMessage(undefined) as string).toBe('');
  });

  it('returns empty string for empty string input', () => {
    expect(component.formatMessage('') as string).toBe('');
  });

  it('renders plain text without any link markup', () => {
    const html = toHtml(component.formatMessage('hello world'));
    expect(html).not.toContain('<a');
    expect(html).toContain('hello world');
  });

  it('converts a single URL into a clickable link', () => {
    const html = toHtml(component.formatMessage('https://example.com'));
    expect(html).toContain('<a');
    expect(html).toContain('href="https://example.com"');
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noopener noreferrer"');
  });

  it('keeps surrounding text as plain text', () => {
    const html = toHtml(
      component.formatMessage('visit https://example.com now'),
    );
    expect(html).toContain('visit ');
    expect(html).toContain(' now');
    expect(html).toContain('href="https://example.com"');
  });

  it('handles multiple URLs in one message', () => {
    const html = toHtml(
      component.formatMessage('see https://a.com and http://b.com'),
    );
    const anchors = html.match(/<a /g);
    expect(anchors?.length).toBe(2);
  });

  it('strips trailing punctuation from URLs', () => {
    const html = toHtml(component.formatMessage('go to https://example.com.'));
    expect(html).toContain('href="https://example.com"');
    // The trailing period should be outside the anchor
    expect(html).not.toContain('href="https://example.com."');
  });

  it('removes raw scripts from Markdown to prevent XSS', () => {
    const container = document.createElement('div');
    container.innerHTML = toHtml(
      component.formatMessage('<script>alert("xss")</script>'),
    );
    expect(container.querySelector('script')).toBeNull();
    expect(container.textContent).not.toContain('alert("xss")');
  });

  it('displays script examples in fenced code without creating a script element', () => {
    const container = document.createElement('div');
    container.innerHTML = toHtml(
      component.formatMessage('```html\n<script>alert("xss")</script>\n```'),
    );
    expect(container.querySelector('script')).toBeNull();
    expect(container.querySelector('pre code')?.textContent).toContain(
      '<script>alert("xss")</script>',
    );
  });

  it('does not linkify javascript: scheme URLs', () => {
    const html = toHtml(component.formatMessage('javascript:alert(1)'));
    expect(html).not.toContain('<a');
  });
});

describe('PrivateChatDialogComponent duplicate message detection', () => {
  let fixture: ComponentFixture<PrivateChatDialogComponent>;
  let component: PrivateChatDialogComponent;
  let privateMessages: Subject<ChatMessageDto>;
  let groupMessages: Subject<ChatMessageDto>;
  let wsService: jasmine.SpyObj<WebSocketService>;

  beforeEach(async () => {
    privateMessages = new Subject<ChatMessageDto>();
    groupMessages = new Subject<ChatMessageDto>();
    wsService = jasmine.createSpyObj<WebSocketService>('WebSocketService', [
      'subscribeToPrivateMessages',
      'subscribeToTypingIndicators',
      'sendTypingIndicator',
      'ensureConnected',
      'sendPrivateMessage',
      'sendGroupMessage',
      'subscribeToGroupMessages',
      'subscribeToDeletedPrivateMessages',
      'subscribeToDeletedGroupMessages',
      'sendDeleteMessage',
      'subscribeToPrivateEditedMessages',
      'subscribeToGroupEditedMessages',
      'sendEditMessage',
      'subscribeToChatErrors',
      'subscribeToPrivateReactions',
      'subscribeToGroupReactions',
      'sendReaction',
    ]);
    wsService.subscribeToPrivateMessages.and.returnValue(
      privateMessages.asObservable(),
    );
    wsService.subscribeToGroupMessages.and.returnValue(
      groupMessages.asObservable(),
    );
    wsService.subscribeToDeletedPrivateMessages.and.returnValue(
      of<ChatMessageDeletedDto>(),
    );
    wsService.subscribeToDeletedGroupMessages.and.returnValue(
      of<ChatMessageDeletedDto>(),
    );
    wsService.subscribeToTypingIndicators.and.returnValue(
      new Subject<TypingIndicatorDto>().asObservable(),
    );
    wsService.sendTypingIndicator.and.returnValue(true);
    wsService.ensureConnected.and.resolveTo(true);
    wsService.sendPrivateMessage.and.returnValue(true);
    wsService.sendGroupMessage.and.returnValue(true);
    wsService.subscribeToPrivateEditedMessages.and.returnValue(
      of<ChatMessageEditedDto>(),
    );
    wsService.subscribeToGroupEditedMessages.and.returnValue(
      of<ChatMessageEditedDto>(),
    );
    wsService.sendDeleteMessage.and.returnValue(true);
    wsService.sendEditMessage.and.returnValue(true);
    wsService.subscribeToChatErrors.and.returnValue(of<ChatErrorDto>());
    wsService.subscribeToPrivateReactions.and.returnValue(
      of<ChatMessageReactionDto>(),
    );
    wsService.subscribeToGroupReactions.and.returnValue(
      of<ChatMessageReactionDto>(),
    );
    wsService.sendReaction.and.returnValue(true);

    const chatService = jasmine.createSpyObj<PrivateChatService>(
      'PrivateChatService',
      ['getMessages', 'getDevices'],
    );
    chatService.getMessages.and.returnValue(of([]));
    chatService.getDevices.and.returnValue(of<DeviceDto[]>([]));

    const groupChatService = jasmine.createSpyObj<GroupChatService>(
      'GroupChatService',
      ['getMessages', 'getDevices'],
    );
    groupChatService.getMessages.and.returnValue(of([]));
    groupChatService.getDevices.and.returnValue(of<DeviceDto[]>([]));

    const e2eeService = jasmine.createSpyObj<E2eeService>('E2eeService', [
      'ensureDeviceRegistered',
      'encryptForDevices',
      'decryptPayload',
    ]);
    e2eeService.ensureDeviceRegistered.and.resolveTo();

    const toast = jasmine.createSpyObj<UiToastService>('UiToastService', [
      'error',
      'warn',
    ]);

    const groupService = jasmine.createSpyObj<GroupService>('GroupService', [
      'getGroupDetails',
    ]);
    const userService = jasmine.createSpyObj<UserService>('UserService', [
      'getProfilePictureUrl',
    ]);

    await TestBed.configureTestingModule({
      imports: [PrivateChatDialogComponent],
      providers: [
        { provide: WebSocketService, useValue: wsService },
        { provide: PrivateChatService, useValue: chatService },
        { provide: GroupChatService, useValue: groupChatService },
        { provide: E2eeService, useValue: e2eeService },
        { provide: UiToastService, useValue: toast },
        { provide: GroupService, useValue: groupService },
        { provide: UserService, useValue: userService },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(PrivateChatDialogComponent);
    component = fixture.componentInstance;
    component.username = 'bob';
    component.currentUsername = 'alice';
    component.privateChatId = 10;
    fixture.detectChanges();
  });

  afterEach(() => {
    fixture.destroy();
  });

  function baseMessage(
    overrides: Partial<ChatMessageDto> = {},
  ): ChatMessageDto {
    return {
      timestamp: '2026-08-19T10:00:00.000Z',
      senderUsername: 'alice',
      privateChatId: 10,
      groupId: null,
      senderDeviceId: 'device-1',
      ...overrides,
    };
  }

  describe('id-based matching (clientMessageId present)', () => {
    it('treats two messages with the same clientMessageId as duplicates', () => {
      (component as any).messages = [
        {
          senderUsername: 'alice',
          privateChatId: 10,
          groupId: undefined,
          timestamp: '2026-08-19T10:00:00.000Z',
          clientMessageId: 'abc-123',
          content: 'hi',
          kind: 'text',
        },
      ];

      const incoming = baseMessage({ clientMessageId: 'abc-123' } as any);
      expect((component as any).isDuplicateMessage(incoming)).toBe(true);
    });

    it('does not treat messages with different clientMessageIds as duplicates', () => {
      (component as any).messages = [
        {
          senderUsername: 'alice',
          privateChatId: 10,
          groupId: undefined,
          timestamp: '2026-08-19T10:00:00.000Z',
          clientMessageId: 'abc-123',
          content: 'hi',
          kind: 'text',
        },
      ];

      const incoming = baseMessage({ clientMessageId: 'xyz-999' } as any);
      expect((component as any).isDuplicateMessage(incoming)).toBe(false);
    });
  });

  describe('fallback matching (no clientMessageId â€” legacy/pre-migration messages)', () => {
    it('regression test for #298: treats group message echo as duplicate despite undefined vs null privateChatId', () => {
      (component as any).messages = [
        {
          senderUsername: 'alice',
          groupId: 42,
          privateChatId: undefined,
          timestamp: '2026-08-19T10:00:00.000Z',
          content: 'hi',
          kind: 'text',
        },
      ];

      const incoming = baseMessage({
        privateChatId: null as any,
        groupId: 42,
      });

      expect((component as any).isDuplicateMessage(incoming)).toBe(true);
    });

    it('regression test for #298: treats private chat echo as duplicate despite undefined vs null groupId', () => {
      (component as any).messages = [
        {
          senderUsername: 'bob',
          groupId: undefined,
          privateChatId: 7,
          timestamp: '2026-08-19T10:05:00.000Z',
          content: 'yo',
          kind: 'text',
        },
      ];

      const incoming = baseMessage({
        senderUsername: 'bob',
        groupId: null as any,
        privateChatId: 7,
        timestamp: '2026-08-19T10:05:00.000Z',
      });

      expect((component as any).isDuplicateMessage(incoming)).toBe(true);
    });

    it('does not flag genuinely different messages (different sender) as duplicates', () => {
      (component as any).messages = [
        {
          senderUsername: 'alice',
          privateChatId: 10,
          groupId: undefined,
          timestamp: '2026-08-19T10:00:00.000Z',
          content: 'hi',
          kind: 'text',
        },
      ];

      const incoming = baseMessage({ senderUsername: 'carol' });
      expect((component as any).isDuplicateMessage(incoming)).toBe(false);
    });
  });

  it('end-to-end: sending a message then receiving its own echo does not duplicate it in the view', fakeAsync(() => {
    component.newMessage = 'hello there';

    const e2eeService = TestBed.inject(
      E2eeService,
    ) as jasmine.SpyObj<E2eeService>;
    e2eeService.encryptForDevices.and.resolveTo({
      senderDeviceId: 'device-1',
    } as any);
    (component as any).devices = [{ deviceId: 'device-1' } as DeviceDto];

    component.sendMessage();
    tick();

    expect(component.messages.length).toBe(1);
    const sentMessage = wsService.sendPrivateMessage.calls.mostRecent()
      .args[0] as ChatMessageDto;

    // Simulate the server echoing the same message back over the WebSocket
    privateMessages.next(sentMessage);
    tick();

    expect(component.messages.length).toBe(1);
    discardPeriodicTasks();
  }));
});

describe('PrivateChatDialogComponent message deletion', () => {
  let fixture: ComponentFixture<PrivateChatDialogComponent>;
  let component: PrivateChatDialogComponent;
  let deletedPrivateMessages: Subject<ChatMessageDeletedDto>;
  let chatErrors: Subject<ChatErrorDto>;
  let wsService: jasmine.SpyObj<WebSocketService>;
  let toast: jasmine.SpyObj<UiToastService>;

  beforeEach(async () => {
    deletedPrivateMessages = new Subject<ChatMessageDeletedDto>();
    chatErrors = new Subject<ChatErrorDto>();
    wsService = jasmine.createSpyObj<WebSocketService>('WebSocketService', [
      'subscribeToPrivateMessages',
      'subscribeToTypingIndicators',
      'sendTypingIndicator',
      'ensureConnected',
      'sendPrivateMessage',
      'sendGroupMessage',
      'subscribeToGroupMessages',
      'subscribeToDeletedPrivateMessages',
      'subscribeToDeletedGroupMessages',
      'sendDeleteMessage',
      'subscribeToPrivateEditedMessages',
      'subscribeToGroupEditedMessages',
      'sendEditMessage',
      'subscribeToChatErrors',
      'subscribeToPrivateReactions',
      'subscribeToGroupReactions',
      'sendReaction',
    ]);
    wsService.subscribeToPrivateMessages.and.returnValue(of<ChatMessageDto>());
    wsService.subscribeToGroupMessages.and.returnValue(of<ChatMessageDto>());
    wsService.subscribeToDeletedPrivateMessages.and.returnValue(
      deletedPrivateMessages.asObservable(),
    );
    wsService.subscribeToDeletedGroupMessages.and.returnValue(
      of<ChatMessageDeletedDto>(),
    );
    wsService.subscribeToTypingIndicators.and.returnValue(
      new Subject<TypingIndicatorDto>().asObservable(),
    );
    wsService.sendTypingIndicator.and.returnValue(true);
    wsService.ensureConnected.and.resolveTo(true);
    wsService.sendPrivateMessage.and.returnValue(true);
    wsService.sendGroupMessage.and.returnValue(true);
    wsService.subscribeToPrivateEditedMessages.and.returnValue(
      of<ChatMessageEditedDto>(),
    );
    wsService.subscribeToGroupEditedMessages.and.returnValue(
      of<ChatMessageEditedDto>(),
    );
    wsService.sendDeleteMessage.and.returnValue(true);
    wsService.sendEditMessage.and.returnValue(true);
    wsService.subscribeToChatErrors.and.returnValue(chatErrors.asObservable());
    wsService.subscribeToPrivateReactions.and.returnValue(
      of<ChatMessageReactionDto>(),
    );
    wsService.subscribeToGroupReactions.and.returnValue(
      of<ChatMessageReactionDto>(),
    );
    wsService.sendReaction.and.returnValue(true);

    const chatService = jasmine.createSpyObj<PrivateChatService>(
      'PrivateChatService',
      ['getMessages', 'getDevices'],
    );
    chatService.getMessages.and.returnValue(of([]));
    chatService.getDevices.and.returnValue(of<DeviceDto[]>([]));

    const groupChatService = jasmine.createSpyObj<GroupChatService>(
      'GroupChatService',
      ['getMessages', 'getDevices'],
    );
    groupChatService.getMessages.and.returnValue(of([]));
    groupChatService.getDevices.and.returnValue(of<DeviceDto[]>([]));

    const e2eeService = jasmine.createSpyObj<E2eeService>('E2eeService', [
      'ensureDeviceRegistered',
      'encryptForDevices',
      'decryptPayload',
    ]);
    e2eeService.ensureDeviceRegistered.and.resolveTo();

    toast = jasmine.createSpyObj<UiToastService>('UiToastService', [
      'error',
      'warn',
    ]);

    const groupService = jasmine.createSpyObj<GroupService>('GroupService', [
      'getGroupDetails',
    ]);
    const userService = jasmine.createSpyObj<UserService>('UserService', [
      'getProfilePictureUrl',
    ]);

    await TestBed.configureTestingModule({
      imports: [PrivateChatDialogComponent],
      providers: [
        { provide: WebSocketService, useValue: wsService },
        { provide: PrivateChatService, useValue: chatService },
        { provide: GroupChatService, useValue: groupChatService },
        { provide: E2eeService, useValue: e2eeService },
        { provide: UiToastService, useValue: toast },
        { provide: GroupService, useValue: groupService },
        { provide: UserService, useValue: userService },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(PrivateChatDialogComponent);
    component = fixture.componentInstance;
    component.username = 'bob';
    component.currentUsername = 'alice';
    component.privateChatId = 10;
    fixture.detectChanges();
  });

  afterEach(() => {
    fixture.destroy();
  });

  function ownMessage(overrides: Partial<any> = {}): any {
    return {
      senderUsername: 'alice',
      privateChatId: 10,
      groupId: undefined,
      timestamp: '2026-08-19T10:00:00.000Z',
      clientMessageId: 'own-msg-1',
      content: 'hi there',
      kind: 'text',
      ...overrides,
    };
  }

  describe('deleteMessage guards', () => {
    it('does nothing if the message was not sent by the current user', () => {
      spyOn(window, 'confirm');
      component.deleteMessage(ownMessage({ senderUsername: 'bob' }));

      expect(window.confirm).not.toHaveBeenCalled();
      expect(wsService.sendDeleteMessage).not.toHaveBeenCalled();
    });

    it('does nothing if the message has no clientMessageId', () => {
      spyOn(window, 'confirm');
      component.deleteMessage(ownMessage({ clientMessageId: undefined }));

      expect(window.confirm).not.toHaveBeenCalled();
      expect(wsService.sendDeleteMessage).not.toHaveBeenCalled();
    });

    it('does nothing if the message is already marked deleted', () => {
      spyOn(window, 'confirm');
      component.deleteMessage(ownMessage({ deleted: true }));

      expect(window.confirm).not.toHaveBeenCalled();
      expect(wsService.sendDeleteMessage).not.toHaveBeenCalled();
    });

    it('does not send a delete request if the user cancels the confirmation', () => {
      spyOn(window, 'confirm').and.returnValue(false);
      component.deleteMessage(ownMessage());

      expect(window.confirm).toHaveBeenCalled();
      expect(wsService.sendDeleteMessage).not.toHaveBeenCalled();
    });

    it('sends the delete request with the correct clientMessageId when confirmed', () => {
      spyOn(window, 'confirm').and.returnValue(true);
      component.deleteMessage(ownMessage({ clientMessageId: 'own-msg-42' }));

      expect(wsService.sendDeleteMessage).toHaveBeenCalledWith('own-msg-42');
    });

    it('shows an error toast if the socket is not connected', () => {
      spyOn(window, 'confirm').and.returnValue(true);
      wsService.sendDeleteMessage.and.returnValue(false);

      component.deleteMessage(ownMessage());

      expect(toast.error).toHaveBeenCalled();
    });
  });

  describe('handling an incoming delete event', () => {
    it('marks the matching message as deleted with placeholder content, leaving others untouched', () => {
      (component as any).messages = [
        ownMessage({ clientMessageId: 'msg-1', content: 'first' }),
        ownMessage({ clientMessageId: 'msg-2', content: 'second' }),
      ];

      deletedPrivateMessages.next({ clientMessageId: 'msg-1' });

      const [first, second] = component.messages as any[];
      expect(first.deleted).toBe(true);
      expect(first.content).toBe('Message deleted');
      expect(second.deleted).toBeFalsy();
      expect(second.content).toBe('second');
    });

    it('clears sticker fields on a deleted sticker message so the placeholder renders instead', () => {
      (component as any).messages = [
        ownMessage({
          clientMessageId: 'sticker-1',
          kind: 'sticker',
          stickerId: 'cat',
          stickerSrc: '/stickers/cat.png',
          stickerLabel: 'Cat',
        }),
      ];

      deletedPrivateMessages.next({ clientMessageId: 'sticker-1' });

      const [message] = component.messages as any[];
      expect(message.deleted).toBe(true);
      expect(message.stickerSrc).toBeUndefined();
      expect(message.stickerId).toBeUndefined();
      expect(message.stickerLabel).toBeUndefined();
    });

    it('does nothing if no message matches the deleted clientMessageId', () => {
      (component as any).messages = [
        ownMessage({ clientMessageId: 'msg-1', content: 'first' }),
      ];

      deletedPrivateMessages.next({ clientMessageId: 'does-not-exist' });

      const [first] = component.messages as any[];
      expect(first.deleted).toBeFalsy();
      expect(first.content).toBe('first');
    });
  });

  describe('handling a backend-reported chat error', () => {
    it('shows an error toast with the server-provided message when a delete fails server-side', () => {
      chatErrors.next({ error: 'You can only delete your own messages' });

      expect(toast.error).toHaveBeenCalledWith(
        'Action failed',
        'You can only delete your own messages',
      );
    });

    it('falls back to a generic message if the server sends an empty error string', () => {
      chatErrors.next({ error: '' });

      expect(toast.error).toHaveBeenCalledWith(
        'Action failed',
        'Something went wrong.',
      );
    });
  });
});

describe('PrivateChatDialogComponent emoji picker', () => {
  let fixture: ComponentFixture<PrivateChatDialogComponent>;
  let component: PrivateChatDialogComponent;

  beforeEach(async () => {
    const typingEvents = new Subject<TypingIndicatorDto>();
    const wsService = jasmine.createSpyObj<WebSocketService>(
      'WebSocketService',
      [
        'subscribeToPrivateMessages',
        'subscribeToTypingIndicators',
        'sendTypingIndicator',
        'ensureConnected',
        'sendPrivateMessage',
        'sendGroupMessage',
        'subscribeToGroupMessages',
        'subscribeToDeletedPrivateMessages',
        'subscribeToDeletedGroupMessages',
        'sendDeleteMessage',
        'subscribeToPrivateEditedMessages',
        'subscribeToGroupEditedMessages',
        'sendEditMessage',
        'subscribeToChatErrors',
        'subscribeToPrivateReactions',
        'subscribeToGroupReactions',
        'sendReaction',
      ],
    );
    wsService.subscribeToPrivateMessages.and.returnValue(of<ChatMessageDto>());
    wsService.subscribeToGroupMessages.and.returnValue(of<ChatMessageDto>());
    wsService.subscribeToDeletedPrivateMessages.and.returnValue(
      of<ChatMessageDeletedDto>(),
    );
    wsService.subscribeToDeletedGroupMessages.and.returnValue(
      of<ChatMessageDeletedDto>(),
    );
    wsService.subscribeToTypingIndicators.and.returnValue(
      typingEvents.asObservable(),
    );
    wsService.sendTypingIndicator.and.returnValue(true);
    wsService.ensureConnected.and.resolveTo(true);
    wsService.sendPrivateMessage.and.returnValue(true);
    wsService.sendGroupMessage.and.returnValue(true);
    wsService.subscribeToPrivateEditedMessages.and.returnValue(
      of<ChatMessageEditedDto>(),
    );
    wsService.subscribeToGroupEditedMessages.and.returnValue(
      of<ChatMessageEditedDto>(),
    );
    wsService.sendDeleteMessage.and.returnValue(true);
    wsService.sendEditMessage.and.returnValue(true);
    wsService.subscribeToChatErrors.and.returnValue(of<ChatErrorDto>());
    wsService.subscribeToPrivateReactions.and.returnValue(
      of<ChatMessageReactionDto>(),
    );
    wsService.subscribeToGroupReactions.and.returnValue(
      of<ChatMessageReactionDto>(),
    );
    wsService.sendReaction.and.returnValue(true);

    const chatService = jasmine.createSpyObj<PrivateChatService>(
      'PrivateChatService',
      ['getMessages', 'getDevices'],
    );
    chatService.getMessages.and.returnValue(of([]));
    chatService.getDevices.and.returnValue(of<DeviceDto[]>([]));

    const groupChatService = jasmine.createSpyObj<GroupChatService>(
      'GroupChatService',
      ['getMessages', 'getDevices'],
    );
    groupChatService.getMessages.and.returnValue(of([]));
    groupChatService.getDevices.and.returnValue(of<DeviceDto[]>([]));

    const e2eeService = jasmine.createSpyObj<E2eeService>('E2eeService', [
      'ensureDeviceRegistered',
      'encryptForDevices',
      'decryptPayload',
    ]);
    e2eeService.ensureDeviceRegistered.and.resolveTo();

    const toast = jasmine.createSpyObj<UiToastService>('UiToastService', [
      'error',
      'warn',
    ]);

    const groupService = jasmine.createSpyObj<GroupService>('GroupService', [
      'getGroupDetails',
    ]);
    const userService = jasmine.createSpyObj<UserService>('UserService', [
      'getProfilePictureUrl',
    ]);

    await TestBed.configureTestingModule({
      imports: [PrivateChatDialogComponent],
      providers: [
        { provide: WebSocketService, useValue: wsService },
        { provide: PrivateChatService, useValue: chatService },
        { provide: GroupChatService, useValue: groupChatService },
        { provide: E2eeService, useValue: e2eeService },
        { provide: UiToastService, useValue: toast },
        { provide: GroupService, useValue: groupService },
        { provide: UserService, useValue: userService },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(PrivateChatDialogComponent);
    component = fixture.componentInstance;
    component.username = 'bob';
    component.currentUsername = 'alice';
    component.privateChatId = 10;
    fixture.detectChanges();
  });

  afterEach(() => {
    fixture.destroy();
  });

  it('toggles the emoji picker open and closed', () => {
    expect(component.isEmojiPickerOpen).toBe(false);

    component.toggleEmojiPicker();
    expect(component.isEmojiPickerOpen).toBe(true);

    component.toggleEmojiPicker();
    expect(component.isEmojiPickerOpen).toBe(false);
  });

  it('renders app-emoji-picker only while the picker is open', () => {
    expect(fixture.debugElement.query(By.css('app-emoji-picker'))).toBeFalsy();

    component.toggleEmojiPicker();
    fixture.detectChanges();

    expect(fixture.debugElement.query(By.css('app-emoji-picker'))).toBeTruthy();
  });

  it('passes the current username as the storageKey to the emoji picker', () => {
    component.toggleEmojiPicker();
    fixture.detectChanges();

    const picker = fixture.debugElement.query(By.css('app-emoji-picker'));
    expect(picker.componentInstance.storageKey).toBe('alice');
  });

  describe('insertEmoji (caret-position insertion)', () => {
    function setCaret(el: HTMLTextAreaElement, position: number): void {
      el.setSelectionRange(position, position);
    }

    it('inserts the emoji at the caret position, splitting the surrounding text', fakeAsync(() => {
      component.newMessage = 'hello world';
      fixture.detectChanges();

      const input = (component as any).messageInput
        .nativeElement as HTMLTextAreaElement;
      input.value = component.newMessage;
      setCaret(input, 5); // right after "hello"

      component.insertEmoji('ðŸ˜€');
      tick();

      expect(component.newMessage).toBe('helloðŸ˜€ world');
    }));

    it('inserts at the very start when the caret is at position 0', fakeAsync(() => {
      component.newMessage = 'world';
      fixture.detectChanges();

      const input = (component as any).messageInput
        .nativeElement as HTMLTextAreaElement;
      input.value = component.newMessage;
      setCaret(input, 0);

      component.insertEmoji('ðŸ‘');
      tick();

      expect(component.newMessage).toBe('ðŸ‘world');
    }));

    it('inserts at the end when the caret is at the end of the text', fakeAsync(() => {
      component.newMessage = 'hello';
      fixture.detectChanges();

      const input = (component as any).messageInput
        .nativeElement as HTMLTextAreaElement;
      input.value = component.newMessage;
      setCaret(input, input.value.length);

      component.insertEmoji('ðŸ”¥');
      tick();

      expect(component.newMessage).toBe('helloðŸ”¥');
    }));

    it('replaces a selected range rather than inserting alongside it', fakeAsync(() => {
      component.newMessage = 'hello world';
      fixture.detectChanges();

      const input = (component as any).messageInput
        .nativeElement as HTMLTextAreaElement;
      input.value = component.newMessage;
      input.setSelectionRange(0, 5); // select "hello"

      component.insertEmoji('ðŸ‘‹');
      tick();

      expect(component.newMessage).toBe('ðŸ‘‹ world');
    }));

    it('refocuses the message input after inserting an emoji', fakeAsync(() => {
      component.newMessage = 'hi';
      fixture.detectChanges();

      const input = (component as any).messageInput
        .nativeElement as HTMLTextAreaElement;
      input.value = component.newMessage;
      setCaret(input, 2);

      component.insertEmoji('ðŸŽ‰');
      tick();

      expect(document.activeElement).toBe(input);
    }));

    it('moves the caret to just after the inserted emoji', fakeAsync(() => {
      component.newMessage = 'hi there';
      fixture.detectChanges();

      const input = (component as any).messageInput
        .nativeElement as HTMLTextAreaElement;
      input.value = component.newMessage;
      setCaret(input, 2); // right after "hi"

      component.insertEmoji('ðŸŽ‰');
      tick();

      const expectedCaret = 'hiðŸŽ‰'.length;
      expect(input.selectionStart).toBe(expectedCaret);
      expect(input.selectionEnd).toBe(expectedCaret);
    }));
  });

  it('wires the emoji picker output to insertEmoji', fakeAsync(() => {
    component.newMessage = 'test';
    fixture.detectChanges();

    const input = (component as any).messageInput
      .nativeElement as HTMLTextAreaElement;
    input.value = component.newMessage;
    input.setSelectionRange(4, 4);

    const insertSpy = spyOn(component, 'insertEmoji').and.callThrough();

    component.toggleEmojiPicker();
    fixture.detectChanges();

    const picker = fixture.debugElement.query(By.css('app-emoji-picker'));
    picker.triggerEventHandler('emojiSelected', 'ðŸ˜€');
    tick();

    expect(insertSpy).toHaveBeenCalledWith('ðŸ˜€');
  }));
});

describe('PrivateChatDialogComponent day separators', () => {
  let fixture: ComponentFixture<PrivateChatDialogComponent>;
  let component: PrivateChatDialogComponent;

  beforeEach(async () => {
    const typingEvents = new Subject<TypingIndicatorDto>();
    const wsService = jasmine.createSpyObj<WebSocketService>(
      'WebSocketService',
      [
        'subscribeToPrivateMessages',
        'subscribeToTypingIndicators',
        'sendTypingIndicator',
        'ensureConnected',
        'sendPrivateMessage',
        'sendGroupMessage',
        'subscribeToGroupMessages',
        'subscribeToDeletedPrivateMessages',
        'subscribeToDeletedGroupMessages',
        'sendDeleteMessage',
        'subscribeToPrivateEditedMessages',
        'subscribeToGroupEditedMessages',
        'sendEditMessage',
        'subscribeToChatErrors',
        'subscribeToPrivateReactions',
        'subscribeToGroupReactions',
        'sendReaction',
      ],
    );
    wsService.subscribeToPrivateMessages.and.returnValue(of<ChatMessageDto>());
    wsService.subscribeToGroupMessages.and.returnValue(of<ChatMessageDto>());
    wsService.subscribeToDeletedPrivateMessages.and.returnValue(
      of<ChatMessageDeletedDto>(),
    );
    wsService.subscribeToDeletedGroupMessages.and.returnValue(
      of<ChatMessageDeletedDto>(),
    );
    wsService.subscribeToTypingIndicators.and.returnValue(
      typingEvents.asObservable(),
    );
    wsService.sendTypingIndicator.and.returnValue(true);
    wsService.ensureConnected.and.resolveTo(true);
    wsService.sendPrivateMessage.and.returnValue(true);
    wsService.sendGroupMessage.and.returnValue(true);
    wsService.subscribeToPrivateEditedMessages.and.returnValue(
      of<ChatMessageEditedDto>(),
    );
    wsService.subscribeToGroupEditedMessages.and.returnValue(
      of<ChatMessageEditedDto>(),
    );
    wsService.sendDeleteMessage.and.returnValue(true);
    wsService.sendEditMessage.and.returnValue(true);
    wsService.subscribeToChatErrors.and.returnValue(of<ChatErrorDto>());
    wsService.subscribeToPrivateReactions.and.returnValue(
      of<ChatMessageReactionDto>(),
    );
    wsService.subscribeToGroupReactions.and.returnValue(
      of<ChatMessageReactionDto>(),
    );
    wsService.sendReaction.and.returnValue(true);

    const chatService = jasmine.createSpyObj<PrivateChatService>(
      'PrivateChatService',
      ['getMessages', 'getDevices'],
    );
    chatService.getMessages.and.returnValue(of([]));
    chatService.getDevices.and.returnValue(of<DeviceDto[]>([]));

    const groupChatService = jasmine.createSpyObj<GroupChatService>(
      'GroupChatService',
      ['getMessages', 'getDevices'],
    );
    groupChatService.getMessages.and.returnValue(of([]));
    groupChatService.getDevices.and.returnValue(of<DeviceDto[]>([]));

    const e2eeService = jasmine.createSpyObj<E2eeService>('E2eeService', [
      'ensureDeviceRegistered',
      'encryptForDevices',
      'decryptPayload',
    ]);
    e2eeService.ensureDeviceRegistered.and.resolveTo();

    const toast = jasmine.createSpyObj<UiToastService>('UiToastService', [
      'error',
      'warn',
    ]);

    const groupService = jasmine.createSpyObj<GroupService>('GroupService', [
      'getGroupDetails',
    ]);
    const userService = jasmine.createSpyObj<UserService>('UserService', [
      'getProfilePictureUrl',
    ]);

    await TestBed.configureTestingModule({
      imports: [PrivateChatDialogComponent],
      providers: [
        { provide: WebSocketService, useValue: wsService },
        { provide: PrivateChatService, useValue: chatService },
        { provide: GroupChatService, useValue: groupChatService },
        { provide: E2eeService, useValue: e2eeService },
        { provide: UiToastService, useValue: toast },
        { provide: GroupService, useValue: groupService },
        { provide: UserService, useValue: userService },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(PrivateChatDialogComponent);
    component = fixture.componentInstance;
    component.username = 'bob';
    component.currentUsername = 'alice';
    component.privateChatId = 10;
    fixture.detectChanges();
  });

  afterEach(() => {
    fixture.destroy();
  });

  /** Text message at a local-time date, so tests pass in any timezone. */
  function messageAt(
    date: Date,
    content: string,
  ): (typeof component.messages)[number] {
    return {
      kind: 'text',
      content,
      senderUsername: 'bob',
      privateChatId: 10,
      timestamp: date.toISOString(),
    };
  }

  function setMessages(messages: typeof component.messages): void {
    component.messages = messages;
    fixture.detectChanges();
  }

  it('renders one separator per day without changing the bubble count', () => {
    setMessages([
      messageAt(new Date(2026, 9, 11, 9, 0), 'first'),
      messageAt(new Date(2026, 9, 11, 21, 30), 'second'),
      messageAt(new Date(2026, 9, 12, 8, 15), 'third'),
    ]);

    const separators = fixture.debugElement.queryAll(
      By.css('[role="separator"]'),
    );

    expect(separators.length).toBe(2);
    expect(component.messageBubbles.length).toBe(component.messages.length);
    expect(component.showDaySeparator(0)).toBeTrue();
    expect(component.showDaySeparator(1)).toBeFalse();
    expect(component.showDaySeparator(2)).toBeTrue();
  });

  // Not rendered: the existing time label's date pipe rejects invalid input.
  it('shows no separator for an invalid timestamp and does not throw', () => {
    component.messages = [
      {
        ...messageAt(new Date(2026, 9, 12, 8, 0), 'broken'),
        timestamp: 'not-a-date',
      },
    ];

    expect(() => component.showDaySeparator(0)).not.toThrow();
    expect(component.showDaySeparator(0)).toBeFalse();
    expect(() => component.daySeparatorLabel('not-a-date')).not.toThrow();
  });
});

describe('PrivateChatDialogComponent emoji reactions', () => {
  let fixture: ComponentFixture<PrivateChatDialogComponent>;
  let component: PrivateChatDialogComponent;
  let privateReactions: Subject<ChatMessageReactionDto>;
  let privateMessages: Subject<ChatMessageDto>;
  let deletedMessages: Subject<ChatMessageDeletedDto>;
  let reconnectEvents: Subject<void>;
  let wsService: jasmine.SpyObj<WebSocketService>;
  let chatService: jasmine.SpyObj<PrivateChatService>;
  let e2eeService: jasmine.SpyObj<E2eeService>;

  beforeEach(async () => {
    privateReactions = new Subject<ChatMessageReactionDto>();
    privateMessages = new Subject<ChatMessageDto>();
    deletedMessages = new Subject<ChatMessageDeletedDto>();
    reconnectEvents = new Subject<void>();
    wsService = jasmine.createSpyObj<WebSocketService>('WebSocketService', [
      'subscribeToPrivateMessages',
      'subscribeToTypingIndicators',
      'sendTypingIndicator',
      'ensureConnected',
      'sendPrivateMessage',
      'sendGroupMessage',
      'subscribeToGroupMessages',
      'subscribeToDeletedPrivateMessages',
      'subscribeToDeletedGroupMessages',
      'sendDeleteMessage',
      'subscribeToPrivateEditedMessages',
      'subscribeToGroupEditedMessages',
      'sendEditMessage',
      'subscribeToChatErrors',
      'subscribeToPrivateReactions',
      'subscribeToGroupReactions',
      'sendReaction',
      'onReconnect',
    ]);
    wsService.subscribeToPrivateMessages.and.returnValue(
      privateMessages.asObservable(),
    );
    wsService.subscribeToGroupMessages.and.returnValue(of<ChatMessageDto>());
    wsService.subscribeToDeletedPrivateMessages.and.returnValue(
      deletedMessages.asObservable(),
    );
    wsService.subscribeToDeletedGroupMessages.and.returnValue(
      of<ChatMessageDeletedDto>(),
    );
    wsService.subscribeToTypingIndicators.and.returnValue(
      of<TypingIndicatorDto>(),
    );
    wsService.sendTypingIndicator.and.returnValue(true);
    wsService.ensureConnected.and.resolveTo(true);
    wsService.sendPrivateMessage.and.returnValue(true);
    wsService.sendGroupMessage.and.returnValue(true);
    wsService.subscribeToPrivateEditedMessages.and.returnValue(
      of<ChatMessageEditedDto>(),
    );
    wsService.subscribeToGroupEditedMessages.and.returnValue(
      of<ChatMessageEditedDto>(),
    );
    wsService.sendDeleteMessage.and.returnValue(true);
    wsService.sendEditMessage.and.returnValue(true);
    wsService.subscribeToChatErrors.and.returnValue(of<ChatErrorDto>());
    wsService.subscribeToPrivateReactions.and.returnValue(
      privateReactions.asObservable(),
    );
    wsService.subscribeToGroupReactions.and.returnValue(
      of<ChatMessageReactionDto>(),
    );
    wsService.sendReaction.and.returnValue(true);
    wsService.onReconnect.and.returnValue(reconnectEvents.asObservable());

    chatService = jasmine.createSpyObj<PrivateChatService>(
      'PrivateChatService',
      ['getMessages', 'getDevices'],
    );
    chatService.getMessages.and.returnValue(of([]));
    chatService.getDevices.and.returnValue(
      of<DeviceDto[]>([
        {
          id: 1,
          deviceId: 'dev-alice',
          publicKeyJwk: '{}',
        } as unknown as DeviceDto,
      ]),
    );

    const groupChatService = jasmine.createSpyObj<GroupChatService>(
      'GroupChatService',
      ['getMessages', 'getDevices'],
    );
    groupChatService.getMessages.and.returnValue(of([]));
    groupChatService.getDevices.and.returnValue(of<DeviceDto[]>([]));

    e2eeService = jasmine.createSpyObj<E2eeService>('E2eeService', [
      'ensureDeviceRegistered',
      'encryptForDevices',
      'decryptPayload',
    ]);
    e2eeService.ensureDeviceRegistered.and.resolveTo();
    e2eeService.encryptForDevices.and.resolveTo({
      v: 1,
      senderDeviceId: 'dev-alice',
      senderPublicKey: { kty: 'EC' },
      recipients: {},
    });
    e2eeService.decryptPayload.and.resolveTo(
      JSON.stringify({ v: 1, type: 'reaction', emoji: 'ðŸ‘' }),
    );

    const toast = jasmine.createSpyObj<UiToastService>('UiToastService', [
      'error',
      'warn',
    ]);
    const groupService = jasmine.createSpyObj<GroupService>('GroupService', [
      'getGroupDetails',
    ]);
    const userService = jasmine.createSpyObj<UserService>('UserService', [
      'getProfilePictureUrl',
    ]);

    await TestBed.configureTestingModule({
      imports: [PrivateChatDialogComponent],
      providers: [
        { provide: WebSocketService, useValue: wsService },
        { provide: PrivateChatService, useValue: chatService },
        { provide: GroupChatService, useValue: groupChatService },
        { provide: E2eeService, useValue: e2eeService },
        { provide: UiToastService, useValue: toast },
        { provide: GroupService, useValue: groupService },
        { provide: UserService, useValue: userService },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(PrivateChatDialogComponent);
    component = fixture.componentInstance;
    component.username = 'bob';
    component.currentUsername = 'alice';
    component.privateChatId = 10;
    fixture.detectChanges();
  });

  afterEach(() => {
    fixture.destroy();
  });

  it('renders live ADD and REMOVE reaction events without duplicating and preserves other users reactions', fakeAsync(() => {
    component.messages = [
      {
        id: 42,
        kind: 'text',
        content: 'hello',
        senderUsername: 'bob',
        privateChatId: 10,
        timestamp: '2026-12-24T00:00:00Z',
        clientMessageId: 'cid-42',
      },
    ];
    fixture.detectChanges();

    privateReactions.next({
      messageId: 42,
      privateChatId: 10,
      senderUsername: 'bob',
      action: 'ADD',
      reactionKey: 'rk-thumbs-up',
      e2eePayload: '{}',
    });
    flushMicrotasks();

    // Repeated delivery from bob must not duplicate
    privateReactions.next({
      messageId: 42,
      privateChatId: 10,
      senderUsername: 'bob',
      action: 'ADD',
      reactionKey: 'rk-thumbs-up',
      e2eePayload: '{}',
    });
    flushMicrotasks();

    // Alice also reacts
    privateReactions.next({
      messageId: 42,
      privateChatId: 10,
      senderUsername: 'alice',
      action: 'ADD',
      reactionKey: 'rk-thumbs-up',
      e2eePayload: '{}',
    });
    flushMicrotasks();
    fixture.detectChanges();

    let pills = fixture.nativeElement.querySelectorAll('.reaction-pill');
    expect(pills.length).toBe(1);
    expect(pills[0].textContent).toContain('ðŸ‘');
    expect(pills[0].textContent).toContain('2');
    expect(pills[0].getAttribute('aria-label')).toContain(
      'remove your reaction',
    );

    // Alice removes her own reaction; bob's remains
    privateReactions.next({
      messageId: 42,
      privateChatId: 10,
      senderUsername: 'alice',
      action: 'REMOVE',
      reactionKey: 'rk-thumbs-up',
    });
    flushMicrotasks();
    fixture.detectChanges();

    pills = fixture.nativeElement.querySelectorAll('.reaction-pill');
    expect(pills.length).toBe(1);
    expect(pills[0].textContent).toContain('1');
  }));

  it('sends ADD when not yet reacted and REMOVE when clicking an existing reaction', async () => {
    const msg = {
      id: 99,
      kind: 'text' as const,
      content: 'hi',
      senderUsername: 'bob',
      privateChatId: 10,
      timestamp: '2026-12-24T00:00:00Z',
      clientMessageId: 'cid-99',
      reactionGroups: [] as ReactionGroupView[],
    };
    component.messages = [msg];

    await component.toggleReaction(msg, 'ðŸ‘');
    expect(wsService.sendReaction).toHaveBeenCalledWith(
      jasmine.objectContaining({
        messageId: 99,
        action: 'ADD',
        reactionKey: jasmine.any(String),
      }),
    );

    msg.reactionGroups = [
      {
        emoji: 'ðŸ‘',
        users: ['alice'],
        userKeys: { alice: ['rk-thumbs-up'] },
        reactedByCurrentUser: true,
      },
    ];

    await component.toggleReaction(msg, 'ðŸ‘');
    expect(wsService.sendReaction).toHaveBeenCalledWith(
      jasmine.objectContaining({
        messageId: 99,
        action: 'REMOVE',
        reactionKey: 'rk-thumbs-up',
      }),
    );
  });

  it('buffers reactions arriving before a live message finishes decrypting and replays them when installed', fakeAsync(() => {
    let resolveMessageDecrypt!: (val: string | null) => void;
    e2eeService.decryptPayload.and.callFake((payload: string) => {
      if (payload === 'msg-payload') {
        return new Promise<string | null>((resolve) => {
          resolveMessageDecrypt = resolve;
        });
      }
      return Promise.resolve(
        JSON.stringify({ v: 1, type: 'reaction', emoji: 'ðŸ‘' }),
      );
    });

    privateMessages.next({
      id: 200,
      senderUsername: 'bob',
      privateChatId: 10,
      timestamp: '2026-12-24T00:00:00Z',
      e2eePayload: 'msg-payload',
      clientMessageId: 'cid-200',
    });

    // Reaction arrives while the live message is still decrypting
    privateReactions.next({
      messageId: 200,
      clientMessageId: 'cid-200',
      privateChatId: 10,
      senderUsername: 'bob',
      action: 'ADD',
      reactionKey: 'rk-early',
      e2eePayload: 'reaction-payload',
    });
    flushMicrotasks();

    expect(component.messages.length).toBe(0);

    resolveMessageDecrypt(
      JSON.stringify({ v: 2, kind: 'text', text: 'hello' }),
    );
    flushMicrotasks();
    fixture.detectChanges();

    expect(component.messages.length).toBe(1);
    expect(component.messages[0].reactionGroups?.length).toBe(1);
    expect(component.messages[0].reactionGroups?.[0].emoji).toBe('ðŸ‘');
    expect(component.messages[0].reactionGroups?.[0].users).toEqual(['bob']);
  }));

  function message(
    id: number,
    overrides: Partial<ChatMessageDto> = {},
  ): ChatMessageDto {
    return {
      id,
      clientMessageId: 'cid-' + id,
      privateChatId: 10,
      senderUsername: 'bob',
      timestamp: '2026-12-24T00:00:00Z',
      content: 'message ' + id,
      ...overrides,
    };
  }

  function reaction(
    id: number,
    action: 'ADD' | 'REMOVE' = 'ADD',
  ): ChatMessageReactionDto {
    return {
      messageId: id,
      clientMessageId: 'cid-' + id,
      privateChatId: 10,
      senderUsername: 'bob',
      action,
      reactionKey: 'rk-' + id,
      e2eePayload: 'reaction-payload',
    };
  }

  function startHistoryRefresh(): Subject<ChatMessageDto[]> {
    const history$ = new Subject<ChatMessageDto[]>();
    chatService.getMessages.and.returnValue(history$.asObservable());
    reconnectEvents.next();
    return history$;
  }

  it('replays messages received during history refresh without duplicating messages in the snapshot', fakeAsync(() => {
    const history$ = startHistoryRefresh();

    privateMessages.next(message(401));
    privateMessages.next(message(402));
    privateMessages.next(message(402));
    history$.next([message(401)]);
    history$.complete();
    flushMicrotasks();

    expect(component.messages.map((m) => m.id)).toEqual([401, 402]);
  }));

  it('does not append a message twice when live decryption finishes after history installation', fakeAsync(() => {
    let resolveLive!: (val: string | null) => void;
    e2eeService.decryptPayload.and.callFake(
      () =>
        new Promise<string | null>((resolve) => {
          resolveLive = resolve;
        }),
    );
    privateMessages.next(message(403, { e2eePayload: 'live-payload' }));
    flushMicrotasks();

    const history$ = startHistoryRefresh();
    history$.next([message(403)]);
    history$.complete();
    flushMicrotasks();
    expect(component.messages.map((m) => m.id)).toEqual([403]);

    resolveLive(JSON.stringify({ v: 2, kind: 'text', text: 'live message' }));
    flushMicrotasks();

    expect(component.messages.map((m) => m.id)).toEqual([403]);
  }));

  it('retains a live message whose ongoing decryption finishes during a history refresh', fakeAsync(() => {
    let resolveLive!: (val: string | null) => void;
    e2eeService.decryptPayload.and.callFake(
      () =>
        new Promise<string | null>((resolve) => {
          resolveLive = resolve;
        }),
    );
    privateMessages.next(message(404, { e2eePayload: 'live-payload' }));
    flushMicrotasks();

    const history$ = startHistoryRefresh();
    resolveLive(JSON.stringify({ v: 2, kind: 'text', text: 'live message' }));
    flushMicrotasks();

    history$.next([message(405)]);
    history$.complete();
    flushMicrotasks();

    expect(component.messages.map((m) => m.id)).toEqual([405, 404]);
    expect(component.messages[1].content).toBe('live message');
    expect(e2eeService.decryptPayload.calls.count()).toBe(1);
  }));

  it('replays ordered message, reaction and deletion events after history decryption', fakeAsync(() => {
    let resolveHistory!: (val: string | null) => void;
    e2eeService.decryptPayload.and.callFake((payload: string) => {
      if (payload === 'history-payload') {
        return new Promise<string | null>((resolve) => {
          resolveHistory = resolve;
        });
      }
      return Promise.resolve(
        JSON.stringify({ v: 1, type: 'reaction', emoji: 'ðŸ‘' }),
      );
    });
    const history$ = startHistoryRefresh();
    history$.next([message(406, { e2eePayload: 'history-payload' })]);
    history$.complete();

    privateMessages.next(message(407));
    privateReactions.next(reaction(407));
    privateReactions.next(reaction(407, 'REMOVE'));
    deletedMessages.next({ clientMessageId: 'cid-406' });
    deletedMessages.next({ clientMessageId: 'cid-407' });
    flushMicrotasks();

    resolveHistory(
      JSON.stringify({ v: 2, kind: 'text', text: 'history message' }),
    );
    flushMicrotasks();

    expect(component.messages.map((m) => m.id)).toEqual([406, 407]);
    expect(
      component.messages.every(
        (m) => m.deleted && m.content === 'Message deleted',
      ),
    ).toBeTrue();
    expect(component.messages[1].reactionGroups).toEqual([]);
  }));

  it('replays buffered live events against the existing messages when history loading fails', fakeAsync(() => {
    privateMessages.next(message(408));
    flushMicrotasks();
    const history$ = startHistoryRefresh();

    privateReactions.next(reaction(408));
    privateMessages.next(message(409));
    deletedMessages.next({ clientMessageId: 'cid-409' });
    history$.error(new Error('history unavailable'));
    flushMicrotasks();

    expect(component.messages.map((m) => m.id)).toEqual([408, 409]);
    expect(component.messages[0].reactionGroups?.[0].users).toEqual(['bob']);
    expect(component.messages[1].deleted).toBeTrue();
  }));

  it('applies a reaction that started decrypting before the refresh to the replacement message', fakeAsync(() => {
    privateMessages.next(message(410));
    flushMicrotasks();
    let resolveReaction!: (val: string | null) => void;
    e2eeService.decryptPayload.and.callFake(
      () =>
        new Promise<string | null>((resolve) => {
          resolveReaction = resolve;
        }),
    );
    privateReactions.next(reaction(410));
    flushMicrotasks();

    const history$ = startHistoryRefresh();
    history$.next([message(410)]);
    history$.complete();
    flushMicrotasks();

    resolveReaction(JSON.stringify({ v: 1, type: 'reaction', emoji: 'ðŸ‘' }));
    flushMicrotasks();

    expect(component.messages[0].reactionGroups?.[0].users).toEqual(['bob']);
  }));

  it('replays a reaction received before its message before later reaction events', fakeAsync(() => {
    privateReactions.next(reaction(411));
    flushMicrotasks();
    const history$ = startHistoryRefresh();
    privateReactions.next(reaction(411, 'REMOVE'));

    history$.next([message(411)]);
    history$.complete();
    flushMicrotasks();

    expect(component.messages[0].reactionGroups).toEqual([]);
  }));

  it('ignores stale overlapping history refreshes so newer state is not overwritten', fakeAsync(() => {
    const firstHistory$ = new Subject<ChatMessageDto[]>();
    const secondHistory$ = new Subject<ChatMessageDto[]>();

    e2eeService.decryptPayload.and.callFake((payload: string) => {
      if (payload === 'old-msg') {
        return Promise.resolve(
          JSON.stringify({ v: 2, kind: 'text', text: 'stale' }),
        );
      }
      if (payload === 'new-msg') {
        return Promise.resolve(
          JSON.stringify({ v: 2, kind: 'text', text: 'fresh' }),
        );
      }
      return Promise.resolve(
        JSON.stringify({ v: 1, type: 'reaction', emoji: 'ðŸ‘' }),
      );
    });

    chatService.getMessages.and.returnValues(
      firstHistory$.asObservable(),
      secondHistory$.asObservable(),
    );

    reconnectEvents.next();
    privateMessages.next(message(303));
    reconnectEvents.next();

    // Newer refresh resolves first
    secondHistory$.next([
      {
        id: 302,
        senderUsername: 'bob',
        privateChatId: 10,
        timestamp: '2026-12-24T00:01:00Z',
        e2eePayload: 'new-msg',
        clientMessageId: 'cid-302',
      },
    ]);
    secondHistory$.complete();
    flushMicrotasks();

    // Stale refresh emits afterwards (if not unsubscribed) and must be ignored
    firstHistory$.next([
      {
        id: 301,
        senderUsername: 'bob',
        privateChatId: 10,
        timestamp: '2026-12-24T00:00:00Z',
        e2eePayload: 'old-msg',
        clientMessageId: 'cid-301',
      },
    ]);
    firstHistory$.complete();
    flushMicrotasks();

    expect(component.messages.map((m) => m.id)).toEqual([302, 303]);
    expect(component.messages[0].content).toBe('fresh');
  }));
});

describe('PrivateChatDialogComponent message editing', () => {
  let fixture: ComponentFixture<PrivateChatDialogComponent>;
  let component: PrivateChatDialogComponent;
  let wsService: jasmine.SpyObj<WebSocketService>;
  let chatService: jasmine.SpyObj<PrivateChatService>;
  let e2eeService: jasmine.SpyObj<E2eeService>;
  let liveMessages: Subject<ChatMessageDto>;
  let editedEvents: Subject<ChatMessageEditedDto>;
  let chatErrors: Subject<ChatErrorDto>;

  beforeEach(async () => {
    liveMessages = new Subject<ChatMessageDto>();
    editedEvents = new Subject<ChatMessageEditedDto>();
    chatErrors = new Subject<ChatErrorDto>();
    wsService = jasmine.createSpyObj<WebSocketService>('WebSocketService', [
      'subscribeToPrivateMessages',
      'subscribeToTypingIndicators',
      'sendTypingIndicator',
      'ensureConnected',
      'sendPrivateMessage',
      'sendGroupMessage',
      'subscribeToGroupMessages',
      'subscribeToDeletedPrivateMessages',
      'subscribeToDeletedGroupMessages',
      'sendDeleteMessage',
      'subscribeToPrivateEditedMessages',
      'subscribeToGroupEditedMessages',
      'sendEditMessage',
      'subscribeToPrivateReactions',
      'subscribeToGroupReactions',
      'sendReaction',
      'subscribeToChatErrors',
    ]);
    wsService.subscribeToPrivateMessages.and.returnValue(
      liveMessages.asObservable(),
    );
    wsService.subscribeToGroupMessages.and.returnValue(of<ChatMessageDto>());
    wsService.subscribeToDeletedPrivateMessages.and.returnValue(
      of<ChatMessageDeletedDto>(),
    );
    wsService.subscribeToDeletedGroupMessages.and.returnValue(
      of<ChatMessageDeletedDto>(),
    );
    wsService.subscribeToPrivateEditedMessages.and.returnValue(
      editedEvents.asObservable(),
    );
    wsService.subscribeToGroupEditedMessages.and.returnValue(
      of<ChatMessageEditedDto>(),
    );
    wsService.subscribeToPrivateReactions.and.returnValue(of());
    wsService.subscribeToGroupReactions.and.returnValue(of());
    wsService.sendReaction.and.returnValue(true);
    wsService.subscribeToTypingIndicators.and.returnValue(
      of<TypingIndicatorDto>(),
    );
    wsService.sendTypingIndicator.and.returnValue(true);
    wsService.ensureConnected.and.resolveTo(true);
    wsService.sendPrivateMessage.and.returnValue(true);
    wsService.sendGroupMessage.and.returnValue(true);
    wsService.sendDeleteMessage.and.returnValue(true);
    wsService.sendEditMessage.and.returnValue(true);
    wsService.subscribeToChatErrors.and.returnValue(chatErrors.asObservable());

    chatService = jasmine.createSpyObj<PrivateChatService>(
      'PrivateChatService',
      ['getMessages', 'getDevices'],
    );
    chatService.getMessages.and.returnValue(of([]));
    chatService.getDevices.and.returnValue(
      of<DeviceDto[]>([
        {
          deviceId: 'dev-1',
          publicKey: 'pk-1',
          username: 'alice',
        } as DeviceDto,
      ]),
    );

    const groupChatService = jasmine.createSpyObj<GroupChatService>(
      'GroupChatService',
      ['getMessages', 'getDevices'],
    );
    groupChatService.getMessages.and.returnValue(of([]));
    groupChatService.getDevices.and.returnValue(of<DeviceDto[]>([]));

    e2eeService = jasmine.createSpyObj<E2eeService>('E2eeService', [
      'ensureDeviceRegistered',
      'encryptForDevices',
      'decryptPayload',
    ]);
    e2eeService.ensureDeviceRegistered.and.resolveTo();
    e2eeService.encryptForDevices.and.resolveTo({
      v: 2,
      senderDeviceId: 'dev-1',
      ciphertext: 'encrypted-edit',
    } as never);

    const toast = jasmine.createSpyObj<UiToastService>('UiToastService', [
      'error',
      'warn',
    ]);
    const groupService = jasmine.createSpyObj<GroupService>('GroupService', [
      'getGroupDetails',
    ]);
    const userService = jasmine.createSpyObj<UserService>('UserService', [
      'getProfilePictureUrl',
    ]);

    await TestBed.configureTestingModule({
      imports: [PrivateChatDialogComponent],
      providers: [
        { provide: WebSocketService, useValue: wsService },
        { provide: PrivateChatService, useValue: chatService },
        { provide: GroupChatService, useValue: groupChatService },
        { provide: E2eeService, useValue: e2eeService },
        { provide: UiToastService, useValue: toast },
        { provide: GroupService, useValue: groupService },
        { provide: UserService, useValue: userService },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(PrivateChatDialogComponent);
    component = fixture.componentInstance;
    component.username = 'bob';
    component.currentUsername = 'alice';
    component.privateChatId = 10;
    fixture.detectChanges();
  });

  it('allows editing only own non-deleted text messages with clientMessageId or server id', () => {
    expect(
      component.canEditMessage({
        kind: 'text',
        content: 'hello',
        senderUsername: 'alice',
        editAllowed: true,
        timestamp: '2026-12-28T10:00:00.000Z',
        clientMessageId: 'msg-1',
      }),
    ).toBeTrue();

    expect(
      component.canEditMessage({
        id: 42,
        kind: 'text',
        content: 'legacy',
        senderUsername: 'alice',
        editAllowed: false,
        timestamp: '2026-12-28T10:00:00.000Z',
      }),
    ).toBeFalse();

    expect(
      component.canEditMessage({
        id: 43,
        kind: 'text',
        content: 'eligible without client ID',
        senderUsername: 'alice',
        timestamp: '2026-12-28T10:00:00.000Z',
        editAllowed: true,
      }),
    ).toBeTrue();

    expect(
      component.canEditMessage({
        id: 44,
        kind: 'text',
        content: 'unknown eligibility',
        senderUsername: 'alice',
        timestamp: '2026-12-28T10:00:00.000Z',
      }),
    ).toBeFalse();

    expect(
      component.canEditMessage({
        kind: 'text',
        content: 'hello',
        senderUsername: 'bob',
        timestamp: '2026-12-28T10:00:00.000Z',
        clientMessageId: 'msg-2',
      }),
    ).toBeFalse();

    expect(
      component.canEditMessage({
        kind: 'sticker',
        content: 'Sticker',
        senderUsername: 'alice',
        editAllowed: true,
        timestamp: '2026-12-28T10:00:00.000Z',
        clientMessageId: 'msg-3',
      }),
    ).toBeFalse();

    expect(
      component.canEditMessage({
        kind: 'text',
        content: 'deleted',
        senderUsername: 'alice',
        editAllowed: true,
        timestamp: '2026-12-28T10:00:00.000Z',
        clientMessageId: 'msg-4',
        deleted: true,
      }),
    ).toBeFalse();

    expect(
      component.canEditMessage({
        kind: 'text',
        content: 'expired',
        senderUsername: 'alice',
        editAllowed: true,
        timestamp: '2026-12-28T10:00:00.000Z',
        clientMessageId: 'msg-5',
        editDeadline: new Date(Date.now() - 60_000).toISOString(),
      }),
    ).toBeFalse();

    expect(
      component.canEditMessage({
        kind: 'text',
        content: 'eligible',
        senderUsername: 'alice',
        editAllowed: true,
        timestamp: '2026-12-28T10:00:00.000Z',
        clientMessageId: 'msg-6',
        editDeadline: new Date(Date.now() + 60_000).toISOString(),
      }),
    ).toBeTrue();
  });

  it('rejects blank edits without sending', async () => {
    const msg = {
      kind: 'text' as const,
      content: 'original',
      senderUsername: 'alice',
      editAllowed: true,
      privateChatId: 10,
      timestamp: '2026-12-28T10:00:00.000Z',
      clientMessageId: 'msg-1',
    };

    component.startEditing(msg);
    component.editingText = '   ';
    await component.saveEdit(msg);

    expect(component.editErrorMessage).toBe('Message cannot be empty');
    expect(wsService.sendEditMessage).not.toHaveBeenCalled();
  });

  it('encrypts and sends edit payload over WebSocket and waits for server ack before closing', fakeAsync(() => {
    const msg = {
      id: 101,
      kind: 'text' as const,
      content: 'original',
      senderUsername: 'alice',
      editAllowed: true,
      privateChatId: 10,
      timestamp: '2026-12-28T10:00:00.000Z',
      clientMessageId: 'msg-1',
    };
    component.messages = [msg];

    e2eeService.decryptPayload.and.resolveTo(
      JSON.stringify({ v: 2, kind: 'text', text: 'updated text' }),
    );

    component.startEditing(msg);
    component.editingText = 'updated text';
    void component.saveEdit(msg);
    tick();

    expect(e2eeService.encryptForDevices).toHaveBeenCalled();
    expect(wsService.sendEditMessage).toHaveBeenCalledWith(
      jasmine.objectContaining({
        messageId: 101,
        clientMessageId: 'msg-1',
        privateChatId: 10,
        groupId: null,
        senderDeviceId: 'dev-1',
      }),
    );
    expect(component.editingMessageKey).toBe('msg-1');
    expect(component.isSavingEdit).toBeTrue();

    const request = wsService.sendEditMessage.calls.mostRecent().args[0];
    expect(request.editRequestId).toBeTruthy();
    editedEvents.next({
      ...request,
      editedAt: '2026-12-28T10:05:00.000Z',
    });
    tick();

    expect(component.editingMessageKey).toBeNull();
    expect(component.isSavingEdit).toBeFalse();
    expect(component.messages[0].content).toBe('updated text');
    discardPeriodicTasks();
  }));

  it('preserves draft and shows error when server rejects edit', fakeAsync(() => {
    const msg = {
      id: 102,
      kind: 'text' as const,
      content: 'original',
      senderUsername: 'alice',
      editAllowed: true,
      privateChatId: 10,
      timestamp: '2026-12-28T10:00:00.000Z',
      clientMessageId: 'msg-2',
    };
    component.messages = [msg];

    component.startEditing(msg);
    component.editingText = 'my draft';
    void component.saveEdit(msg);
    tick();

    const request = wsService.sendEditMessage.calls.mostRecent().args[0];
    chatErrors.next({
      error: 'Unrelated send failed',
      clientMessageId: 'other-message',
    });
    chatErrors.next({
      error: 'Another edit failed',
      editRequestId: 'other-request',
    });
    tick();
    expect(component.isSavingEdit).toBeTrue();
    expect(component.editingText).toBe('my draft');

    chatErrors.next({
      error: 'Message edit window has expired',
      editRequestId: request.editRequestId,
    });
    tick();

    expect(component.editingMessageKey).toBe('msg-2');
    expect(component.editingText).toBe('my draft');
    expect(component.isSavingEdit).toBeFalse();
    expect(component.editErrorMessage).toBe('Message edit window has expired');
    discardPeriodicTasks();
  }));

  it('preserves draft and resets saving state when edit acknowledgement times out', fakeAsync(() => {
    const msg = {
      id: 103,
      kind: 'text' as const,
      content: 'original',
      senderUsername: 'alice',
      editAllowed: true,
      privateChatId: 10,
      timestamp: '2026-12-28T10:00:00.000Z',
      clientMessageId: 'msg-3',
    };
    component.messages = [msg];

    component.startEditing(msg);
    component.editingText = 'pending draft';
    void component.saveEdit(msg);
    tick();

    expect(component.isSavingEdit).toBeTrue();
    tick(10000);

    expect(component.editingMessageKey).toBe('msg-3');
    expect(component.editingText).toBe('pending draft');
    expect(component.isSavingEdit).toBeFalse();
    expect(component.editErrorMessage).toBe(
      'Could not confirm the edit. Your draft was preserved.',
    );
    discardPeriodicTasks();
  }));

  it('keeps the active draft when another device edits the same message', fakeAsync(() => {
    const msg = {
      id: 104,
      kind: 'text' as const,
      content: 'original',
      senderUsername: 'alice',
      editAllowed: true,
      privateChatId: 10,
      timestamp: '2026-12-28T10:00:00.000Z',
      clientMessageId: 'msg-4',
    };
    component.messages = [msg];
    component.startEditing(msg);
    component.editingText = 'my local draft';
    void component.saveEdit(msg);
    tick();
    const request = wsService.sendEditMessage.calls.mostRecent().args[0];
    e2eeService.decryptPayload.and.resolveTo(
      JSON.stringify({ v: 2, kind: 'text', text: 'remote edit' }),
    );
    editedEvents.next({
      ...request,
      editRequestId: 'another-device-request',
      e2eePayload: 'remote-payload',
      editedAt: '2026-12-28T10:04:00.000Z',
    });
    tick();
    expect(component.messages[0].content).toBe('remote edit');
    expect(component.editingText).toBe('my local draft');
    expect(component.isSavingEdit).toBeTrue();
    editedEvents.next({ ...request, editedAt: '2026-12-28T10:05:00.000Z' });
    tick();
    expect(component.messages[0].content).toBe('my local draft');
    expect(component.editingMessageKey).toBeNull();
    discardPeriodicTasks();
  }));

  it('confirms a persisted edit from history if the WebSocket acknowledgement is lost', fakeAsync(() => {
    const msg = {
      id: 105,
      kind: 'text' as const,
      content: 'original',
      senderUsername: 'alice',
      editAllowed: true,
      privateChatId: 10,
      timestamp: '2026-12-28T10:00:00.000Z',
      clientMessageId: 'msg-5',
    };
    component.messages = [msg];
    component.startEditing(msg);
    component.editingText = 'persisted draft';
    void component.saveEdit(msg);
    tick();
    const request = wsService.sendEditMessage.calls.mostRecent().args[0];
    chatService.getMessages.and.returnValue(
      of([
        {
          ...msg,
          e2eePayload: request.e2eePayload,
          editedAt: '2026-12-28T10:05:00.000Z',
        },
      ]),
    );
    tick(10000);
    expect(component.isSavingEdit).toBeFalse();
    expect(component.editingMessageKey).toBeNull();
    expect(component.messages[0].content).toBe('persisted draft');
    expect(component.messages[0].edited).toBeTrue();
    discardPeriodicTasks();
  }));

  it('decrypts live edited message events (including server messageId fallback) and renders (edited) badge', fakeAsync(() => {
    component.messages = [
      {
        id: 55,
        kind: 'text',
        content: 'original',
        senderUsername: 'alice',
        editAllowed: true,
        privateChatId: 10,
        timestamp: '2026-12-28T10:00:00.000Z',
      },
    ];
    fixture.detectChanges();

    e2eeService.decryptPayload.and.resolveTo(
      JSON.stringify({
        v: 2,
        kind: 'text',
        text: 'edited live',
        clientTimestamp: '2026-12-28T10:00:00.000Z',
      }),
    );

    editedEvents.next({
      messageId: 55,
      privateChatId: 10,
      e2eePayload: '{"ciphertext":"edited"}',
      senderDeviceId: 'dev-1',
      editedAt: '2026-12-28T10:05:00.000Z',
    });

    tick();
    fixture.detectChanges();

    expect(component.messages[0].content).toBe('edited live');
    expect(component.messages[0].edited).toBeTrue();
    expect(component.messages[0].editedAt).toBe('2026-12-28T10:05:00.000Z');
    const badge = fixture.debugElement.query(By.css('.message-edited-badge'));
    expect(badge).toBeTruthy();
    expect(badge.nativeElement.textContent).toContain('(edited)');
    discardPeriodicTasks();
  }));

  it('queues edits received while history is loading and applies them after history resolves', fakeAsync(() => {
    const history$ = new Subject<ChatMessageDto[]>();
    chatService.getMessages.and.returnValue(history$.asObservable());

    e2eeService.decryptPayload.and.callFake(async (payload: string) => {
      if (payload === 'hist-payload') {
        return JSON.stringify({ v: 2, kind: 'text', text: 'from history' });
      }
      return JSON.stringify({
        v: 2,
        kind: 'text',
        text: 'edited after history',
      });
    });

    (component as unknown as { loadMessages: () => void }).loadMessages();

    editedEvents.next({
      messageId: 201,
      clientMessageId: 'cid-201',
      privateChatId: 10,
      e2eePayload: 'edit-payload',
      senderDeviceId: 'dev-1',
      editedAt: '2026-12-28T10:06:00.000Z',
    });

    history$.next([
      {
        id: 201,
        senderUsername: 'alice',
        editAllowed: true,
        privateChatId: 10,
        timestamp: '2026-12-28T10:00:00.000Z',
        e2eePayload: 'hist-payload',
        clientMessageId: 'cid-201',
      },
    ]);
    history$.complete();

    tick();
    fixture.detectChanges();

    expect(component.messages.length).toBe(1);
    expect(component.messages[0].content).toBe('edited after history');
    expect(component.messages[0].edited).toBeTrue();
    discardPeriodicTasks();
  }));

  it('queues edits received while a live message is decrypting and applies them in order', fakeAsync(() => {
    let resolveMessage!: (value: string) => void;
    e2eeService.decryptPayload.and.callFake((payload: string) => {
      if (payload === 'live-msg') {
        return new Promise<string>((resolve) => {
          resolveMessage = resolve;
        });
      }
      return Promise.resolve(
        JSON.stringify({ v: 2, kind: 'text', text: 'edited live msg' }),
      );
    });

    liveMessages.next({
      id: 301,
      senderUsername: 'alice',
      editAllowed: true,
      privateChatId: 10,
      timestamp: '2026-12-28T10:00:00.000Z',
      e2eePayload: 'live-msg',
      clientMessageId: 'cid-301',
    });

    editedEvents.next({
      messageId: 301,
      clientMessageId: 'cid-301',
      privateChatId: 10,
      e2eePayload: 'live-edit',
      senderDeviceId: 'dev-1',
      editedAt: '2026-12-28T10:07:00.000Z',
    });

    resolveMessage(
      JSON.stringify({ v: 2, kind: 'text', text: 'initial live' }),
    );
    tick();
    fixture.detectChanges();

    expect(component.messages.length).toBe(1);
    expect(component.messages[0].content).toBe('edited live msg');
    expect(component.messages[0].edited).toBeTrue();
    discardPeriodicTasks();
  }));

  it('rejects stale edits when a newer editedAt has already been applied', fakeAsync(() => {
    component.messages = [
      {
        id: 401,
        kind: 'text',
        content: 'v1',
        senderUsername: 'alice',
        editAllowed: true,
        privateChatId: 10,
        timestamp: '2026-12-28T10:00:00.000Z',
        clientMessageId: 'cid-401',
      },
    ];

    let resolveOlder!: (value: string) => void;
    let resolveNewer!: (value: string) => void;
    e2eeService.decryptPayload.and.callFake((payload: string) => {
      if (payload === 'older-edit') {
        return new Promise<string>((resolve) => {
          resolveOlder = resolve;
        });
      }
      return new Promise<string>((resolve) => {
        resolveNewer = resolve;
      });
    });

    editedEvents.next({
      messageId: 401,
      clientMessageId: 'cid-401',
      privateChatId: 10,
      e2eePayload: 'newer-edit',
      senderDeviceId: 'dev-1',
      editedAt: '2026-12-28T10:10:00.000Z',
    });

    editedEvents.next({
      messageId: 401,
      clientMessageId: 'cid-401',
      privateChatId: 10,
      e2eePayload: 'older-edit',
      senderDeviceId: 'dev-1',
      editedAt: '2026-12-28T10:05:00.000Z',
    });

    resolveNewer(JSON.stringify({ v: 2, kind: 'text', text: 'v3 newer' }));
    tick();
    resolveOlder(JSON.stringify({ v: 2, kind: 'text', text: 'v2 older' }));
    tick();

    expect(component.messages[0].content).toBe('v3 newer');
    expect(component.messages[0].editedAt).toBe('2026-12-28T10:10:00.000Z');
    discardPeriodicTasks();
  }));
});
