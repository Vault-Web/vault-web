package vaultWeb.services;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import jakarta.persistence.EntityNotFoundException;
import java.util.List;
import java.util.Optional;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.security.access.AccessDeniedException;
import vaultWeb.dtos.ChatMessageDto;
import vaultWeb.dtos.ChatMessageEditedDto;
import vaultWeb.dtos.ChatMessageReactionDto;
import vaultWeb.dtos.PollResponseDto;
import vaultWeb.exceptions.notfound.GroupNotFoundException;
import vaultWeb.exceptions.notfound.PrivateChatNotFoundException;
import vaultWeb.exceptions.notfound.UserNotFoundException;
import vaultWeb.models.ChatMessage;
import vaultWeb.models.ChatMessageReaction;
import vaultWeb.models.Group;
import vaultWeb.models.Poll;
import vaultWeb.models.PrivateChat;
import vaultWeb.models.User;
import vaultWeb.models.enums.MessageStatus;
import vaultWeb.models.enums.MessageType;
import vaultWeb.models.enums.ReactionAction;
import vaultWeb.repositories.ChatMessageReactionRepository;
import vaultWeb.repositories.ChatMessageRepository;
import vaultWeb.repositories.GroupMemberRepository;
import vaultWeb.repositories.GroupRepository;
import vaultWeb.repositories.PrivateChatRepository;
import vaultWeb.repositories.UserRepository;

@ExtendWith(MockitoExtension.class)
class ChatServiceTest {
  private static final String SENDER_DEVICE_ID = "dev-1";
  private static final String VALID_E2EE_PAYLOAD =
      "{\"v\":1,\"senderDeviceId\":\"dev-1\",\"senderPublicKey\":{\"kty\":\"EC\",\"crv\":\"P-256\","
          + "\"x\":\"abc\",\"y\":\"def\"},\"recipients\":{\"dev-2\":{\"iv\":\"aXY=\","
          + "\"salt\":\"c2FsdA==\",\"ciphertext\":\"Y2lwaGVy\"}}}";

  @Mock private ChatMessageRepository chatMessageRepository;

  @Mock private UserRepository userRepository;

  @Mock private GroupRepository groupRepository;

  @Mock private PrivateChatRepository privateChatRepository;

  @Mock private PollService pollService;

  @Mock private ChatMessageReactionRepository chatMessageReactionRepository;

  @Mock private GroupMemberRepository groupMemberRepository;

  @InjectMocks private ChatService chatService;

  private User createUser(Long id, String username) {
    User user = new User();
    user.setId(id);
    user.setUsername(username);
    return user;
  }

  private Group createGroup(Long id) {
    Group group = new Group();
    group.setId(id);
    return group;
  }

  private PrivateChat createPrivateChat(Long id, User user1, User user2) {
    PrivateChat chat = new PrivateChat();
    chat.setId(id);
    chat.setUser1(user1);
    chat.setUser2(user2);
    return chat;
  }

  @Test
  void shouldSaveGroupMessageSuccessfully() {
    User sender = createUser(1L, "user1");
    Group group = createGroup(10L);
    ChatMessageDto dto = new ChatMessageDto();
    dto.setSenderId(1L);
    dto.setGroupId(10L);
    dto.setE2eePayload(VALID_E2EE_PAYLOAD);
    dto.setSenderDeviceId(SENDER_DEVICE_ID);

    when(userRepository.findById(1L)).thenReturn(Optional.of(sender));
    when(groupRepository.findById(10L)).thenReturn(Optional.of(group));
    when(chatMessageRepository.save(any(ChatMessage.class))).thenAnswer(i -> i.getArgument(0));

    ChatMessage result = chatService.saveMessage(dto);

    assertNotNull(result);
    assertEquals(VALID_E2EE_PAYLOAD, result.getE2eePayload());
    assertEquals(SENDER_DEVICE_ID, result.getSenderDeviceId());
    assertEquals(sender, result.getSender());
    assertEquals(group, result.getGroup());
    assertEquals(MessageType.TEXT, result.getMessageType());
    assertNotNull(result.getCreatedAt());
    verify(chatMessageRepository).save(any(ChatMessage.class));
  }

  @Test
  void shouldSavePrivateChatMessageSuccessfully() {
    User sender = createUser(1L, "user1");
    PrivateChat privateChat = createPrivateChat(5L, sender, createUser(2L, "user2"));
    ChatMessageDto dto = new ChatMessageDto();
    dto.setSenderUsername("user1");
    dto.setPrivateChatId(5L);
    dto.setE2eePayload(VALID_E2EE_PAYLOAD);
    dto.setSenderDeviceId(SENDER_DEVICE_ID);

    when(userRepository.findByUsername("user1")).thenReturn(Optional.of(sender));
    when(privateChatRepository.findById(5L)).thenReturn(Optional.of(privateChat));
    when(chatMessageRepository.save(any(ChatMessage.class))).thenAnswer(i -> i.getArgument(0));

    ChatMessage result = chatService.saveMessage(dto);

    assertNotNull(result);
    assertEquals(privateChat, result.getPrivateChat());
    assertEquals(VALID_E2EE_PAYLOAD, result.getE2eePayload());
    assertEquals(SENDER_DEVICE_ID, result.getSenderDeviceId());
    assertEquals(MessageType.TEXT, result.getMessageType());
    assertEquals(MessageStatus.SENT, result.getStatus());
    verify(chatMessageRepository).save(any(ChatMessage.class));
  }

  @Test
  void shouldMapMessageWithoutTypeAsText() {
    User sender = createUser(1L, "user1");
    Group group = createGroup(10L);
    ChatMessage message = new ChatMessage();
    message.setSender(sender);
    message.setGroup(group);
    message.setTimestamp(java.time.Instant.parse("2026-03-26T10:15:30Z"));
    message.setE2eePayload(VALID_E2EE_PAYLOAD);
    message.setSenderDeviceId(SENDER_DEVICE_ID);

    ChatMessageDto dto = chatService.toDto(message);

    assertEquals(MessageType.TEXT, dto.getMessageType());
    assertEquals(VALID_E2EE_PAYLOAD, dto.getE2eePayload());
    assertEquals(10L, dto.getGroupId());
    assertEquals("user1", dto.getSenderUsername());
  }

  @Test
  void shouldMapPollMessageWithPollPayload() {
    User sender = createUser(1L, "user1");
    Group group = createGroup(10L);
    Poll poll = Poll.builder().id(99L).question("Question?").author(sender).build();
    PollResponseDto pollResponse = new PollResponseDto(99L, "Question?", false, List.of());
    ChatMessage message = new ChatMessage();
    message.setSender(sender);
    message.setGroup(group);
    message.setTimestamp(java.time.Instant.parse("2026-03-26T10:15:30Z"));
    message.setMessageType(MessageType.POLL);
    message.setPoll(poll);

    when(pollService.toResponseDto(poll)).thenReturn(pollResponse);

    ChatMessageDto dto = chatService.toDto(message);

    assertEquals(MessageType.POLL, dto.getMessageType());
    assertEquals(pollResponse, dto.getPoll());
    assertNull(dto.getE2eePayload());
  }

  @Test
  void shouldFailSaveMessage_WhenSenderNotFoundById() {
    ChatMessageDto dto = new ChatMessageDto();
    dto.setSenderId(999L);
    dto.setGroupId(10L);
    dto.setE2eePayload(VALID_E2EE_PAYLOAD);
    dto.setSenderDeviceId(SENDER_DEVICE_ID);

    when(userRepository.findById(999L)).thenReturn(Optional.empty());

    assertThrows(UserNotFoundException.class, () -> chatService.saveMessage(dto));
    verify(chatMessageRepository, never()).save(any());
  }

  @Test
  void shouldFailSaveMessage_WhenSenderNotFoundByUsername() {
    ChatMessageDto dto = new ChatMessageDto();
    dto.setSenderUsername("unknown");
    dto.setGroupId(10L);
    dto.setE2eePayload(VALID_E2EE_PAYLOAD);
    dto.setSenderDeviceId(SENDER_DEVICE_ID);

    when(userRepository.findByUsername("unknown")).thenReturn(Optional.empty());

    assertThrows(UserNotFoundException.class, () -> chatService.saveMessage(dto));
    verify(chatMessageRepository, never()).save(any());
  }

  @Test
  void shouldFailSaveMessage_WhenNoSenderInfo() {
    ChatMessageDto dto = new ChatMessageDto();
    dto.setGroupId(10L);
    dto.setE2eePayload(VALID_E2EE_PAYLOAD);
    dto.setSenderDeviceId(SENDER_DEVICE_ID);

    assertThrows(UserNotFoundException.class, () -> chatService.saveMessage(dto));
    verify(chatMessageRepository, never()).save(any());
  }

  @Test
  void shouldPersistClientMessageIdWhenSaving() {
    User sender = createUser(1L, "user1");
    Group group = createGroup(10L);
    ChatMessageDto dto = new ChatMessageDto();
    dto.setSenderId(1L);
    dto.setGroupId(10L);
    dto.setE2eePayload(VALID_E2EE_PAYLOAD);
    dto.setSenderDeviceId(SENDER_DEVICE_ID);
    dto.setClientMessageId("client-uuid-123");

    when(userRepository.findById(1L)).thenReturn(Optional.of(sender));
    when(groupRepository.findById(10L)).thenReturn(Optional.of(group));
    when(chatMessageRepository.save(any(ChatMessage.class))).thenAnswer(i -> i.getArgument(0));

    ChatMessage result = chatService.saveMessage(dto);

    assertEquals("client-uuid-123", result.getClientMessageId());
  }

  @Test
  void shouldAllowNullClientMessageId_forBackwardCompatibility() {
    User sender = createUser(1L, "user1");
    Group group = createGroup(10L);
    ChatMessageDto dto = new ChatMessageDto();
    dto.setSenderId(1L);
    dto.setGroupId(10L);
    dto.setE2eePayload(VALID_E2EE_PAYLOAD);
    dto.setSenderDeviceId(SENDER_DEVICE_ID);
    // clientMessageId intentionally left unset, simulating a pre-migration client

    when(userRepository.findById(1L)).thenReturn(Optional.of(sender));
    when(groupRepository.findById(10L)).thenReturn(Optional.of(group));
    when(chatMessageRepository.save(any(ChatMessage.class))).thenAnswer(i -> i.getArgument(0));

    ChatMessage result = chatService.saveMessage(dto);

    assertNull(result.getClientMessageId());
  }

  @Test
  void shouldEchoClientMessageIdInToDto() {
    User sender = createUser(1L, "user1");
    Group group = createGroup(10L);
    ChatMessage message = new ChatMessage();
    message.setSender(sender);
    message.setGroup(group);
    message.setTimestamp(java.time.Instant.parse("2026-03-26T10:15:30Z"));
    message.setE2eePayload(VALID_E2EE_PAYLOAD);
    message.setSenderDeviceId(SENDER_DEVICE_ID);
    message.setClientMessageId("client-uuid-123");

    ChatMessageDto dto = chatService.toDto(message);

    assertEquals("client-uuid-123", dto.getClientMessageId());
  }

  @Test
  void shouldReturnNullClientMessageId_forLegacyMessagesWithoutOne() {
    User sender = createUser(1L, "user1");
    Group group = createGroup(10L);
    ChatMessage message = new ChatMessage();
    message.setSender(sender);
    message.setGroup(group);
    message.setTimestamp(java.time.Instant.parse("2026-03-26T10:15:30Z"));
    message.setE2eePayload(VALID_E2EE_PAYLOAD);
    message.setSenderDeviceId(SENDER_DEVICE_ID);

    ChatMessageDto dto = chatService.toDto(message);

    assertNull(dto.getClientMessageId());
  }

  @Test
  void shouldMapPrivateMessageStatusAndTimesInToDto() {
    User sender = createUser(1L, "user1");
    PrivateChat privateChat = createPrivateChat(5L, sender, createUser(2L, "user2"));
    ChatMessage message = new ChatMessage();
    message.setSender(sender);
    message.setPrivateChat(privateChat);
    message.setTimestamp(java.time.Instant.parse("2026-03-26T10:15:30Z"));
    message.setE2eePayload(VALID_E2EE_PAYLOAD);
    message.setSenderDeviceId(SENDER_DEVICE_ID);
    message.setStatus(MessageStatus.READ);
    message.setDeliveredAt(java.time.Instant.parse("2026-03-26T10:16:00Z"));
    message.setReadAt(java.time.Instant.parse("2026-03-26T10:17:00Z"));

    ChatMessageDto dto = chatService.toDto(message);

    assertEquals(MessageStatus.READ, dto.getStatus());
    assertEquals("2026-03-26T10:16:00Z", dto.getDeliveredAt());
    assertEquals("2026-03-26T10:17:00Z", dto.getReadAt());
  }

  @Test
  void shouldFailSaveMessage_WhenGroupNotFound() {
    User sender = createUser(1L, "user1");
    ChatMessageDto dto = new ChatMessageDto();
    dto.setSenderId(1L);
    dto.setGroupId(999L);
    dto.setE2eePayload(VALID_E2EE_PAYLOAD);
    dto.setSenderDeviceId(SENDER_DEVICE_ID);

    when(userRepository.findById(1L)).thenReturn(Optional.of(sender));
    when(groupRepository.findById(999L)).thenReturn(Optional.empty());

    assertThrows(GroupNotFoundException.class, () -> chatService.saveMessage(dto));
    verify(chatMessageRepository, never()).save(any());
  }

  @Test
  void shouldFailSaveMessage_WhenNoChatTarget() {
    User sender = createUser(1L, "user1");
    ChatMessageDto dto = new ChatMessageDto();
    dto.setSenderId(1L);
    dto.setE2eePayload(VALID_E2EE_PAYLOAD);
    dto.setSenderDeviceId(SENDER_DEVICE_ID);

    when(userRepository.findById(1L)).thenReturn(Optional.of(sender));

    assertThrows(GroupNotFoundException.class, () -> chatService.saveMessage(dto));
    verify(chatMessageRepository, never()).save(any());
  }

  @Test
  void shouldFailSaveMessage_WhenEncryptionDataMissing() {
    User sender = createUser(1L, "user1");
    ChatMessageDto dto = new ChatMessageDto();
    dto.setSenderId(1L);
    dto.setGroupId(10L);
    dto.setE2eePayload(null);
    dto.setSenderDeviceId(SENDER_DEVICE_ID);

    when(userRepository.findById(1L)).thenReturn(Optional.of(sender));

    assertThrows(IllegalArgumentException.class, () -> chatService.saveMessage(dto));
    verify(chatMessageRepository, never()).save(any());
  }

  @Test
  void shouldFailSaveMessage_WhenPrivateChatNotFound() {
    User sender = createUser(1L, "user1");
    ChatMessageDto dto = new ChatMessageDto();
    dto.setSenderId(1L);
    dto.setPrivateChatId(99L);
    dto.setE2eePayload(VALID_E2EE_PAYLOAD);
    dto.setSenderDeviceId(SENDER_DEVICE_ID);

    when(userRepository.findById(1L)).thenReturn(Optional.of(sender));
    when(privateChatRepository.findById(99L)).thenReturn(Optional.empty());

    assertThrows(PrivateChatNotFoundException.class, () -> chatService.saveMessage(dto));

    verify(chatMessageRepository, never()).save(any());
  }

  @Test
  void shouldFailSaveMessage_WhenSenderDeviceIdMissing() {
    User sender = createUser(1L, "user1");
    ChatMessageDto dto = new ChatMessageDto();
    dto.setSenderId(1L);
    dto.setGroupId(10L);
    dto.setE2eePayload(VALID_E2EE_PAYLOAD);
    dto.setSenderDeviceId(null);

    when(userRepository.findById(1L)).thenReturn(Optional.of(sender));

    assertThrows(IllegalArgumentException.class, () -> chatService.saveMessage(dto));
    verify(chatMessageRepository, never()).save(any());
  }

  @Test
  void shouldFailSaveMessage_WhenE2eePayloadBlank() {
    User sender = createUser(1L, "user1");
    ChatMessageDto dto = new ChatMessageDto();
    dto.setSenderId(1L);
    dto.setGroupId(10L);
    dto.setE2eePayload("");
    dto.setSenderDeviceId(SENDER_DEVICE_ID);

    when(userRepository.findById(1L)).thenReturn(Optional.of(sender));

    assertThrows(IllegalArgumentException.class, () -> chatService.saveMessage(dto));
    verify(chatMessageRepository, never()).save(any());
  }

  @Test
  void shouldMarkGroupMessageAsDeleted_whenSenderDeletesOwnMessage() {
    User sender = createUser(1L, "user1");
    Group group = createGroup(10L);
    ChatMessage message = new ChatMessage();
    message.setSender(sender);
    message.setGroup(group);
    message.setClientMessageId("client-uuid-123");

    when(chatMessageRepository.findWithLockByClientMessageId("client-uuid-123"))
        .thenReturn(Optional.of(message));
    when(chatMessageRepository.save(any(ChatMessage.class))).thenAnswer(i -> i.getArgument(0));

    ChatMessage result = chatService.deleteMessage("client-uuid-123", "user1");

    assertTrue(result.isDeleted());
    assertEquals(group, result.getGroup());
    verify(chatMessageRepository).save(message);
  }

  @Test
  void shouldMarkPrivateMessageAsDeleted_andKeepAssociationsReadable() {
    User sender = createUser(1L, "user1");
    User other = createUser(2L, "user2");
    PrivateChat privateChat = createPrivateChat(5L, sender, other);
    ChatMessage message = new ChatMessage();
    message.setSender(sender);
    message.setPrivateChat(privateChat);
    message.setClientMessageId("client-uuid-456");

    when(chatMessageRepository.findWithLockByClientMessageId("client-uuid-456"))
        .thenReturn(Optional.of(message));
    when(chatMessageRepository.save(any(ChatMessage.class))).thenAnswer(i -> i.getArgument(0));

    ChatMessage result = chatService.deleteMessage("client-uuid-456", "user1");

    assertTrue(result.isDeleted());
    assertEquals("user1", result.getPrivateChat().getUser1().getUsername());
    assertEquals("user2", result.getPrivateChat().getUser2().getUsername());
  }

  @Test
  void shouldThrowAccessDenied_whenNonSenderTriesToDelete() {
    User sender = createUser(1L, "user1");
    Group group = createGroup(10L);
    ChatMessage message = new ChatMessage();
    message.setSender(sender);
    message.setGroup(group);
    message.setClientMessageId("client-uuid-123");

    when(chatMessageRepository.findWithLockByClientMessageId("client-uuid-123"))
        .thenReturn(Optional.of(message));

    assertThrows(
        AccessDeniedException.class,
        () -> chatService.deleteMessage("client-uuid-123", "someone-else"));
    verify(chatMessageRepository, never()).save(any());
    assertFalse(message.isDeleted());
  }

  @Test
  void shouldThrowEntityNotFound_whenClientMessageIdDoesNotExist() {
    when(chatMessageRepository.findWithLockByClientMessageId("missing-id"))
        .thenReturn(Optional.empty());

    assertThrows(
        EntityNotFoundException.class, () -> chatService.deleteMessage("missing-id", "user1"));
    verify(chatMessageRepository, never()).save(any());
  }

  @Test
  void shouldMarkSentMessageAsDelivered_whenRecipientConfirmsDelivery() {
    User sender = createUser(1L, "user1");
    User recipient = createUser(2L, "user2");
    PrivateChat privateChat = createPrivateChat(5L, sender, recipient);
    ChatMessage message = new ChatMessage();
    message.setSender(sender);
    message.setPrivateChat(privateChat);
    message.setClientMessageId("client-uuid-789");
    message.setStatus(MessageStatus.SENT);

    when(chatMessageRepository.findWithLockByClientMessageId("client-uuid-789"))
        .thenReturn(Optional.of(message));

    ChatMessage result = chatService.markMessageDelivered("client-uuid-789", "user2");

    assertEquals(MessageStatus.DELIVERED, result.getStatus());
    assertNotNull(result.getDeliveredAt());
    verify(chatMessageRepository).save(message);
  }

  @Test
  void shouldThrowAccessDenied_whenSenderTriesToMarkOwnMessageDelivered() {
    User sender = createUser(1L, "user1");
    User recipient = createUser(2L, "user2");
    PrivateChat privateChat = createPrivateChat(5L, sender, recipient);
    ChatMessage message = new ChatMessage();
    message.setSender(sender);
    message.setPrivateChat(privateChat);
    message.setClientMessageId("client-uuid-789");
    message.setStatus(MessageStatus.SENT);

    when(chatMessageRepository.findWithLockByClientMessageId("client-uuid-789"))
        .thenReturn(Optional.of(message));

    assertThrows(
        AccessDeniedException.class,
        () -> chatService.markMessageDelivered("client-uuid-789", "user1"));
    verify(chatMessageRepository, never()).save(any());
    assertEquals(MessageStatus.SENT, message.getStatus());
    assertNull(message.getDeliveredAt());
  }

  @Test
  void shouldKeepReadStatus_whenMarkingAlreadyReadMessageDelivered() {
    User sender = createUser(1L, "user1");
    User recipient = createUser(2L, "user2");
    PrivateChat privateChat = createPrivateChat(5L, sender, recipient);
    ChatMessage message = new ChatMessage();
    message.setSender(sender);
    message.setPrivateChat(privateChat);
    message.setClientMessageId("client-uuid-789");
    message.setStatus(MessageStatus.READ);
    message.setReadAt(java.time.Instant.parse("2026-03-26T10:17:00Z"));

    when(chatMessageRepository.findWithLockByClientMessageId("client-uuid-789"))
        .thenReturn(Optional.of(message));

    ChatMessage result = chatService.markMessageDelivered("client-uuid-789", "user2");

    assertEquals(MessageStatus.READ, result.getStatus());
    verify(chatMessageRepository, never()).save(any());
  }

  @Test
  void shouldEditOwnTextMessage_andSetEditedAt() {
    User alice = createUser(1L, "alice");
    Group group = createGroup(10L);
    ChatMessage message = new ChatMessage();
    message.setId(70L);
    message.setSender(alice);
    message.setGroup(group);
    message.setClientMessageId("cid-70");
    message.setMessageType(MessageType.TEXT);
    message.setTimestamp(java.time.Instant.now().minusSeconds(60));
    message.setCreatedAt(java.time.Instant.now().minusSeconds(60));
    message.setE2eePayload("old-payload");
    message.setSenderDeviceId("old-dev");
    ChatMessageEditedDto dto = new ChatMessageEditedDto();
    dto.setEditRequestId(java.util.UUID.randomUUID());
    dto.setClientMessageId("cid-70");
    dto.setE2eePayload(VALID_E2EE_PAYLOAD);
    dto.setSenderDeviceId(SENDER_DEVICE_ID);

    when(chatMessageRepository.findWithLockByClientMessageId("cid-70"))
        .thenReturn(Optional.of(message));
    when(groupMemberRepository.existsByGroupIdAndUserUsername(10L, "alice")).thenReturn(true);
    when(chatMessageRepository.save(any(ChatMessage.class))).thenAnswer(inv -> inv.getArgument(0));

    ChatMessageEditedDto result = chatService.editMessage(dto, "alice");
    assertEquals(VALID_E2EE_PAYLOAD, result.getE2eePayload());
    assertEquals(SENDER_DEVICE_ID, result.getSenderDeviceId());
    assertEquals(dto.getEditRequestId(), result.getEditRequestId());
    assertNotNull(result.getEditedAt());
    assertNotNull(message.getEditedAt());
    verify(chatMessageRepository).save(message);
  }

  @Test
  void shouldRejectEdit_whenTargetIdentifiersConflict() {
    ChatMessage message = new ChatMessage();
    message.setId(70L);
    message.setClientMessageId("cid-70");
    ChatMessageEditedDto dto = new ChatMessageEditedDto();
    dto.setMessageId(71L);
    dto.setClientMessageId("cid-70");
    dto.setE2eePayload(VALID_E2EE_PAYLOAD);
    dto.setSenderDeviceId(SENDER_DEVICE_ID);
    when(chatMessageRepository.findWithLockByClientMessageId("cid-70"))
        .thenReturn(Optional.of(message));

    assertThrows(IllegalArgumentException.class, () -> chatService.editMessage(dto, "alice"));
    verify(chatMessageRepository, never()).save(any());
  }

  @Test
  void shouldRejectEdit_whenUserIsNotSender() {
    User alice = createUser(1L, "alice");
    Group group = createGroup(10L);
    ChatMessage message = new ChatMessage();
    message.setId(71L);
    message.setSender(alice);
    message.setGroup(group);
    message.setClientMessageId("cid-71");
    message.setMessageType(MessageType.TEXT);
    message.setTimestamp(java.time.Instant.now());
    ChatMessageEditedDto dto = new ChatMessageEditedDto();
    dto.setClientMessageId("cid-71");
    dto.setE2eePayload(VALID_E2EE_PAYLOAD);
    dto.setSenderDeviceId(SENDER_DEVICE_ID);

    when(chatMessageRepository.findWithLockByClientMessageId("cid-71"))
        .thenReturn(Optional.of(message));
    when(groupMemberRepository.existsByGroupIdAndUserUsername(10L, "bob")).thenReturn(true);
    assertThrows(AccessDeniedException.class, () -> chatService.editMessage(dto, "bob"));
    verify(chatMessageRepository, never()).save(any());
  }

  @Test
  void shouldRejectEdit_whenSenderWasRemovedFromGroup() {
    User alice = createUser(1L, "alice");
    Group group = createGroup(10L);
    ChatMessage message = new ChatMessage();
    message.setId(74L);
    message.setSender(alice);
    message.setGroup(group);
    message.setClientMessageId("cid-74");
    message.setMessageType(MessageType.TEXT);
    message.setTimestamp(java.time.Instant.now());
    ChatMessageEditedDto dto = new ChatMessageEditedDto();
    dto.setClientMessageId("cid-74");
    dto.setE2eePayload(VALID_E2EE_PAYLOAD);
    dto.setSenderDeviceId(SENDER_DEVICE_ID);

    when(chatMessageRepository.findWithLockByClientMessageId("cid-74"))
        .thenReturn(Optional.of(message));
    when(groupMemberRepository.existsByGroupIdAndUserUsername(10L, "alice")).thenReturn(false);

    assertThrows(AccessDeniedException.class, () -> chatService.editMessage(dto, "alice"));
    verify(chatMessageRepository, never()).save(any());
  }

  @Test
  void shouldRejectEdit_whenMessageIsDeleted() {
    User alice = createUser(1L, "alice");
    ChatMessage message = new ChatMessage();
    message.setId(72L);
    message.setSender(alice);
    message.setClientMessageId("cid-72");
    message.setDeleted(true);
    ChatMessageEditedDto dto = new ChatMessageEditedDto();
    dto.setClientMessageId("cid-72");
    dto.setE2eePayload(VALID_E2EE_PAYLOAD);
    dto.setSenderDeviceId(SENDER_DEVICE_ID);
    when(chatMessageRepository.findWithLockByClientMessageId("cid-72"))
        .thenReturn(Optional.of(message));
    assertThrows(EntityNotFoundException.class, () -> chatService.editMessage(dto, "alice"));
    verify(chatMessageRepository, never()).save(any());
  }

  @Test
  void shouldRejectEdit_whenEditWindowExpired() {
    User alice = createUser(1L, "alice");
    Group group = createGroup(10L);
    ChatMessage message = new ChatMessage();
    message.setId(73L);
    message.setSender(alice);
    message.setGroup(group);
    message.setClientMessageId("cid-73");
    message.setMessageType(MessageType.TEXT);
    message.setTimestamp(java.time.Instant.now().minus(java.time.Duration.ofMinutes(20)));
    message.setCreatedAt(java.time.Instant.now().minus(java.time.Duration.ofMinutes(20)));
    ChatMessageEditedDto dto = new ChatMessageEditedDto();
    dto.setClientMessageId("cid-73");
    dto.setE2eePayload(VALID_E2EE_PAYLOAD);
    dto.setSenderDeviceId(SENDER_DEVICE_ID);
    when(chatMessageRepository.findWithLockByClientMessageId("cid-73"))
        .thenReturn(Optional.of(message));
    when(groupMemberRepository.existsByGroupIdAndUserUsername(10L, "alice")).thenReturn(true);
    assertThrows(IllegalArgumentException.class, () -> chatService.editMessage(dto, "alice"));
    verify(chatMessageRepository, never()).save(any());
  }

  @Test
  void shouldRejectEdit_whenClientTimestampIsInFutureButCreatedAtExpired() {
    User alice = createUser(1L, "alice");
    Group group = createGroup(10L);
    ChatMessage message = new ChatMessage();
    message.setId(75L);
    message.setSender(alice);
    message.setGroup(group);
    message.setClientMessageId("cid-75");
    message.setMessageType(MessageType.TEXT);
    message.setTimestamp(java.time.Instant.now().plus(java.time.Duration.ofDays(1)));
    message.setCreatedAt(java.time.Instant.now().minus(java.time.Duration.ofMinutes(20)));
    ChatMessageEditedDto dto = new ChatMessageEditedDto();
    dto.setClientMessageId("cid-75");
    dto.setE2eePayload(VALID_E2EE_PAYLOAD);
    dto.setSenderDeviceId(SENDER_DEVICE_ID);

    when(chatMessageRepository.findWithLockByClientMessageId("cid-75"))
        .thenReturn(Optional.of(message));
    when(groupMemberRepository.existsByGroupIdAndUserUsername(10L, "alice")).thenReturn(true);

    assertThrows(IllegalArgumentException.class, () -> chatService.editMessage(dto, "alice"));
    verify(chatMessageRepository, never()).save(any());
  }

  @Test
  void shouldRejectLegacyEditEvenWithFutureClientTimestamp() {
    User alice = createUser(1L, "alice");
    Group group = createGroup(10L);
    ChatMessage message = new ChatMessage();
    message.setId(77L);
    message.setSender(alice);
    message.setGroup(group);
    message.setMessageType(MessageType.TEXT);
    message.setTimestamp(java.time.Instant.now().plus(java.time.Duration.ofDays(1)));
    ChatMessageEditedDto dto = new ChatMessageEditedDto();
    dto.setMessageId(77L);
    dto.setE2eePayload(VALID_E2EE_PAYLOAD);
    dto.setSenderDeviceId(SENDER_DEVICE_ID);

    when(chatMessageRepository.findWithLockById(77L)).thenReturn(Optional.of(message));
    when(groupMemberRepository.existsByGroupIdAndUserUsername(10L, "alice")).thenReturn(true);

    assertThrows(IllegalArgumentException.class, () -> chatService.editMessage(dto, "alice"));
    verify(chatMessageRepository, never()).save(any());
    ChatMessageDto history = chatService.toDto(message);
    assertFalse(history.getEditAllowed());
    assertNull(history.getEditDeadline());
  }

  @Test
  void shouldExposeDeadlineBasedOnServerCreationTime() {
    User alice = createUser(1L, "alice");
    ChatMessage message = new ChatMessage();
    message.setSender(alice);
    message.setGroup(createGroup(10L));
    message.setMessageType(MessageType.TEXT);
    var createdAt = java.time.Instant.parse("2026-12-28T10:00:00Z");
    message.setCreatedAt(createdAt);
    message.setTimestamp(createdAt.plus(java.time.Duration.ofDays(1)));

    ChatMessageDto dto = chatService.toDto(message);

    assertTrue(dto.getEditAllowed());
    assertEquals(
        createdAt.plus(java.time.Duration.ofMinutes(15)).toString(), dto.getEditDeadline());
  }

  @Test
  void shouldRejectEdit_whenMessageIsPoll() {
    User alice = createUser(1L, "alice");
    Group group = createGroup(10L);
    ChatMessage message = new ChatMessage();
    message.setId(76L);
    message.setSender(alice);
    message.setGroup(group);
    message.setClientMessageId("cid-76");
    message.setMessageType(MessageType.POLL);
    message.setCreatedAt(java.time.Instant.now());
    ChatMessageEditedDto dto = new ChatMessageEditedDto();
    dto.setClientMessageId("cid-76");
    dto.setE2eePayload(VALID_E2EE_PAYLOAD);
    dto.setSenderDeviceId(SENDER_DEVICE_ID);

    when(chatMessageRepository.findWithLockByClientMessageId("cid-76"))
        .thenReturn(Optional.of(message));
    when(groupMemberRepository.existsByGroupIdAndUserUsername(10L, "alice")).thenReturn(true);

    assertThrows(IllegalArgumentException.class, () -> chatService.editMessage(dto, "alice"));
    verify(chatMessageRepository, never()).save(any());
  }

  @Test
  void shouldRejectReaction_whenUserIsNotGroupMember() {
    User sender = createUser(1L, "alice");
    Group group = createGroup(10L);
    ChatMessage message = new ChatMessage();
    message.setId(50L);
    message.setSender(sender);
    message.setGroup(group);

    ChatMessageReactionDto dto = new ChatMessageReactionDto();
    dto.setMessageId(50L);
    dto.setAction(ReactionAction.ADD);
    dto.setReactionKey("rk-thumbs-up");
    dto.setE2eePayload(VALID_E2EE_PAYLOAD);
    dto.setSenderDeviceId(SENDER_DEVICE_ID);

    when(chatMessageRepository.findById(50L)).thenReturn(Optional.of(message));
    when(groupMemberRepository.existsByGroupIdAndUserUsername(10L, "outsider")).thenReturn(false);

    assertThrows(AccessDeniedException.class, () -> chatService.applyReaction(dto, "outsider"));
    verify(chatMessageReactionRepository, never()).saveAndFlush(any());
  }

  @Test
  void shouldNotDuplicateReaction_whenSameReactionAddedTwice() {
    User sender = createUser(1L, "alice");
    Group group = createGroup(10L);
    ChatMessage message = new ChatMessage();
    message.setId(50L);
    message.setSender(sender);
    message.setGroup(group);

    ChatMessageReaction existing =
        ChatMessageReaction.builder()
            .id(1L)
            .message(message)
            .user(sender)
            .reactionKey("rk-thumbs-up")
            .e2eePayload(VALID_E2EE_PAYLOAD)
            .senderDeviceId(SENDER_DEVICE_ID)
            .createdAt(java.time.Instant.parse("2026-04-01T10:00:00Z"))
            .build();

    ChatMessageReactionDto dto = new ChatMessageReactionDto();
    dto.setMessageId(50L);
    dto.setAction(ReactionAction.ADD);
    dto.setReactionKey("rk-thumbs-up");
    dto.setE2eePayload(VALID_E2EE_PAYLOAD);
    dto.setSenderDeviceId(SENDER_DEVICE_ID);

    when(chatMessageRepository.findById(50L)).thenReturn(Optional.of(message));
    when(groupMemberRepository.existsByGroupIdAndUserUsername(10L, "alice")).thenReturn(true);
    when(userRepository.findByUsername("alice")).thenReturn(Optional.of(sender));
    when(chatMessageReactionRepository.insertIfAbsent(
            eq(50L),
            eq(1L),
            eq("rk-thumbs-up"),
            eq(VALID_E2EE_PAYLOAD),
            eq(SENDER_DEVICE_ID),
            any()))
        .thenReturn(0);
    when(chatMessageReactionRepository.findByMessageIdAndUserIdAndReactionKey(
            50L, 1L, "rk-thumbs-up"))
        .thenReturn(Optional.of(existing));

    ChatMessageReactionDto result = chatService.applyReaction(dto, "alice");

    assertEquals(ReactionAction.ADD, result.getAction());
    assertEquals("alice", result.getSenderUsername());
    assertEquals(VALID_E2EE_PAYLOAD, result.getE2eePayload());
    verify(chatMessageReactionRepository, never()).saveAndFlush(any());
  }

  @Test
  void shouldSaveNewReaction_whenPrivateChatParticipantReacts() {
    User alice = createUser(1L, "alice");
    User bob = createUser(2L, "bob");
    PrivateChat privateChat = createPrivateChat(7L, alice, bob);
    ChatMessage message = new ChatMessage();
    message.setId(55L);
    message.setSender(alice);
    message.setPrivateChat(privateChat);

    ChatMessageReactionDto dto = new ChatMessageReactionDto();
    dto.setMessageId(55L);
    dto.setAction(ReactionAction.ADD);
    dto.setReactionKey("rk-fire");
    dto.setE2eePayload(VALID_E2EE_PAYLOAD);
    dto.setSenderDeviceId(SENDER_DEVICE_ID);

    when(chatMessageRepository.findById(55L)).thenReturn(Optional.of(message));
    when(privateChatRepository.existsByIdAndParticipantUsername(7L, "bob")).thenReturn(true);
    when(userRepository.findByUsername("bob")).thenReturn(Optional.of(bob));
    ChatMessageReaction persisted =
        ChatMessageReaction.builder()
            .id(2L)
            .message(message)
            .user(bob)
            .reactionKey("rk-fire")
            .e2eePayload(VALID_E2EE_PAYLOAD)
            .senderDeviceId(SENDER_DEVICE_ID)
            .createdAt(java.time.Instant.parse("2026-04-01T10:00:00Z"))
            .build();
    when(chatMessageReactionRepository.insertIfAbsent(
            eq(55L), eq(2L), eq("rk-fire"), eq(VALID_E2EE_PAYLOAD), eq(SENDER_DEVICE_ID), any()))
        .thenReturn(1);
    when(chatMessageReactionRepository.findByMessageIdAndUserIdAndReactionKey(55L, 2L, "rk-fire"))
        .thenReturn(Optional.of(persisted));

    ChatMessageReactionDto result = chatService.applyReaction(dto, "bob");

    assertEquals(ReactionAction.ADD, result.getAction());
    assertEquals(7L, result.getPrivateChatId());
    assertEquals("bob", result.getSenderUsername());
    verify(chatMessageReactionRepository)
        .insertIfAbsent(
            eq(55L), eq(2L), eq("rk-fire"), eq(VALID_E2EE_PAYLOAD), eq(SENDER_DEVICE_ID), any());
  }

  @Test
  void shouldRemoveOnlySendersOwnReaction() {
    User alice = createUser(1L, "alice");
    User bob = createUser(2L, "bob");
    PrivateChat privateChat = createPrivateChat(7L, alice, bob);
    ChatMessage message = new ChatMessage();
    message.setId(55L);
    message.setSender(alice);
    message.setPrivateChat(privateChat);

    ChatMessageReactionDto dto = new ChatMessageReactionDto();
    dto.setMessageId(55L);
    dto.setAction(ReactionAction.REMOVE);
    dto.setReactionKey("rk-fire");

    when(chatMessageRepository.findById(55L)).thenReturn(Optional.of(message));
    when(privateChatRepository.existsByIdAndParticipantUsername(7L, "bob")).thenReturn(true);
    when(userRepository.findByUsername("bob")).thenReturn(Optional.of(bob));

    ChatMessageReactionDto result = chatService.applyReaction(dto, "bob");

    assertEquals(ReactionAction.REMOVE, result.getAction());
    assertEquals("bob", result.getSenderUsername());
    verify(chatMessageReactionRepository)
        .deleteByMessageIdAndUserIdAndReactionKey(55L, 2L, "rk-fire");
  }
}
