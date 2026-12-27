package vaultWeb.services;

import jakarta.persistence.EntityNotFoundException;
import java.time.Duration;
import java.time.Instant;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;
import lombok.RequiredArgsConstructor;
import org.hibernate.Hibernate;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import vaultWeb.dtos.ChatMessageDto;
import vaultWeb.dtos.ChatMessageEditedDto;
import vaultWeb.exceptions.UnauthorizedException;
import vaultWeb.exceptions.notfound.GroupNotFoundException;
import vaultWeb.exceptions.notfound.PrivateChatNotFoundException;
import vaultWeb.exceptions.notfound.UserNotFoundException;
import vaultWeb.models.ChatMessage;
import vaultWeb.models.ChatMessageReaction;
import vaultWeb.models.Group;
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

/**
 * Service responsible for handling chat-related operations.
 *
 * <p>This service provides methods to save chat messages for both group chats and private chats.
 * Messages are stored as end-to-end encrypted payloads for both chat types. The service supports
 * identifying the sender either by ID or username and can handle automatic timestamping if none is
 * provided.
 *
 * <p>Main responsibilities:
 *
 * <ul>
 *   <li>Validate sender existence by ID or username.
 *   <li>Associate messages with a group or private chat.
 *   <li>Persist chat messages into the database.
 * </ul>
 */
@Service
@RequiredArgsConstructor
public class ChatService {

  @Value("${app.chat.edit-window-minutes:15}")
  private long editWindowMinutes = 15;

  private final ChatMessageRepository chatMessageRepository;
  private final UserRepository userRepository;
  private final GroupRepository groupRepository;
  private final PrivateChatRepository privateChatRepository;
  private final PollService pollService;
  private final ChatMessageReactionRepository chatMessageReactionRepository;
  private final GroupMemberRepository groupMemberRepository;

  /**
   * Saves a chat message to a group or private chat.
   *
   * <p>The sender is identified either by ID or username. If a timestamp is not provided, the
   * current time is used. The message must belong to either a group or a private chat. All chat
   * messages must provide an end-to-end encrypted payload.
   *
   * @param dto DTO containing the message content, sender information, timestamp, and either a
   *     groupId or privateChatId.
   * @return The persisted ChatMessage entity with an end-to-end payload.
   * @throws UserNotFoundException if the sender cannot be found by ID or username.
   * @throws GroupNotFoundException if neither groupId nor privateChatId is provided, or if the
   *     specified group/private chat does not exist.
   * @throws IllegalArgumentException if encrypted payload metadata is missing.
   */
  public ChatMessage saveMessage(ChatMessageDto dto) {
    User sender;

    if (dto.getSenderId() != null) {
      sender =
          userRepository
              .findById(dto.getSenderId())
              .orElseThrow(() -> new UserNotFoundException("Sender not found by ID"));
    } else if (dto.getSenderUsername() != null) {
      sender =
          userRepository
              .findByUsername(dto.getSenderUsername())
              .orElseThrow(() -> new UserNotFoundException("Sender not found by username"));
    } else {
      throw new UserNotFoundException("Sender information missing");
    }
    MessageType messageType =
        dto.getMessageType() != null ? dto.getMessageType() : MessageType.TEXT;
    dto.setMessageType(messageType);

    ChatMessage message = new ChatMessage();
    message.setSender(sender);
    message.setMessageType(messageType);
    message.setClientMessageId(dto.getClientMessageId());

    if (dto.getTimestamp() != null) {
      message.setTimestamp(Instant.parse(dto.getTimestamp()));
    } else {
      message.setTimestamp(Instant.now());
    }

    if (messageType == MessageType.TEXT) {
      if (dto.getE2eePayload() == null
          || dto.getE2eePayload().isBlank()
          || dto.getSenderDeviceId() == null
          || dto.getSenderDeviceId().isBlank()) {
        throw new IllegalArgumentException(
            "Missing end-to-end encrypted payload or sender device ID");
      }
    }

    if (dto.getGroupId() != null) {
      Group group =
          groupRepository
              .findById(dto.getGroupId())
              .orElseThrow(
                  () ->
                      new GroupNotFoundException(
                          "Group with id " + dto.getGroupId() + " not found"));
      message.setE2eePayload(dto.getE2eePayload());
      message.setSenderDeviceId(dto.getSenderDeviceId());
      message.setGroup(group);
    } else if (dto.getPrivateChatId() != null) {
      PrivateChat privateChat =
          privateChatRepository
              .findById(dto.getPrivateChatId())
              .orElseThrow(() -> new PrivateChatNotFoundException("Private chat not found"));

      message.setE2eePayload(dto.getE2eePayload());
      message.setSenderDeviceId(dto.getSenderDeviceId());
      message.setPrivateChat(privateChat);
      message.setStatus(MessageStatus.SENT);
    } else {
      throw new GroupNotFoundException("Either groupId or privateChatId must be provided");
    }

    return chatMessageRepository.save(message);
  }

  public ChatMessageDto toDto(ChatMessage message) {
    return toDto(message, true);
  }

  public ChatMessageDto toDto(ChatMessage message, boolean includePoll) {

    ChatMessageDto dto = new ChatMessageDto();

    dto.setTimestamp(message.getTimestamp().toString());

    dto.setSenderId(message.getSender().getId());

    dto.setSenderUsername(message.getSender().getUsername());

    dto.setSenderDeviceId(message.getSenderDeviceId());

    dto.setClientMessageId(message.getClientMessageId());

    dto.setId(message.getId());

    MessageType messageType =
        message.getMessageType() != null ? message.getMessageType() : MessageType.TEXT;
    dto.setMessageType(messageType);

    if (message.getGroup() != null) {

      dto.setGroupId(message.getGroup().getId());
    }

    if (message.getPrivateChat() != null) {

      dto.setPrivateChatId(message.getPrivateChat().getId());
      dto.setStatus(message.getStatus());
      if (message.getDeliveredAt() != null) {
        dto.setDeliveredAt(message.getDeliveredAt().toString());
      }
      if (message.getReadAt() != null) {
        dto.setReadAt(message.getReadAt().toString());
      }
    }
    if (messageType == MessageType.TEXT) {

      dto.setE2eePayload(message.getE2eePayload());

    } else if (includePoll && messageType == MessageType.POLL) {
      if (message.getPoll() != null) {
        dto.setPoll(pollService.toResponseDto(message.getPoll()));
      }
    }
    if (message.getEditedAt() != null) {
      dto.setEditedAt(message.getEditedAt().toString());
      dto.setEdited(true);
    }

    return dto;
  }

  @Transactional
  public ChatMessage markMessageDelivered(String clientMessageId, String currentUsername) {
    ChatMessage message =
        chatMessageRepository
            .findWithLockByClientMessageId(clientMessageId)
            .orElseThrow(() -> new EntityNotFoundException("Chat message not found"));

    PrivateChat chat = message.getPrivateChat();
    if (chat == null) {
      throw new IllegalArgumentException("Delivery receipts are only supported in private chats");
    }

    boolean isRecipient =
        !message.getSender().getUsername().equals(currentUsername)
            && (chat.getUser1().getUsername().equals(currentUsername)
                || chat.getUser2().getUsername().equals(currentUsername));
    if (!isRecipient) {
      throw new AccessDeniedException("Only the recipient can confirm delivery");
    }

    // Never move backwards: a READ message stays READ.
    if (message.getStatus() == null || message.getStatus() == MessageStatus.SENT) {
      message.setStatus(MessageStatus.DELIVERED);
      message.setDeliveredAt(Instant.now());
      chatMessageRepository.save(message);
    }
    return message;
  }

  @Transactional
  public ChatMessage deleteMessage(String clientMessageId, String currentUsername) {
    ChatMessage message =
        chatMessageRepository
            .findByClientMessageId(clientMessageId)
            .orElseThrow(() -> new EntityNotFoundException("Chat message not found"));

    if (!message.getSender().getUsername().equals(currentUsername)) {
      throw new AccessDeniedException("You can only delete your own messages");
    }

    message.setDeleted(true);
    ChatMessage saved = chatMessageRepository.save(message);
    if (saved.getPrivateChat() != null) {
      Hibernate.initialize(saved.getPrivateChat());
      Hibernate.initialize(saved.getPrivateChat().getUser1());
      Hibernate.initialize(saved.getPrivateChat().getUser2());
    }
    if (saved.getGroup() != null) {
      Hibernate.initialize(saved.getGroup());
    }

    return saved;
  }

  private ChatMessage resolveMessageWithLock(Long messageId, String clientMessageId) {
    if (clientMessageId != null && !clientMessageId.isBlank()) {
      return chatMessageRepository
          .findWithLockByClientMessageId(clientMessageId)
          .orElseThrow(() -> new EntityNotFoundException("Chat message not found"));
    }
    if (messageId != null) {
      return chatMessageRepository
          .findWithLockById(messageId)
          .orElseThrow(() -> new EntityNotFoundException("Chat message not found"));
    }
    throw new IllegalArgumentException("Target message ID is required");
  }

  @Transactional
  public ChatMessageEditedDto editMessage(ChatMessageEditedDto dto, String currentUsername) {
    if (currentUsername == null || currentUsername.isBlank()) {
      throw new UnauthorizedException("User not authenticated");
    }
    if (dto.getE2eePayload() == null
        || dto.getE2eePayload().isBlank()
        || dto.getSenderDeviceId() == null
        || dto.getSenderDeviceId().isBlank()) {
      throw new IllegalArgumentException(
          "Missing end-to-end encrypted payload or sender device ID");
    }
    ChatMessage message = resolveMessageWithLock(dto.getMessageId(), dto.getClientMessageId());
    if (message.isDeleted()) {
      throw new EntityNotFoundException("Chat message not found");
    }
    if (!message.getSender().getUsername().equals(currentUsername)) {
      throw new AccessDeniedException("You can only edit your own messages");
    }
    MessageType type =
        message.getMessageType() != null ? message.getMessageType() : MessageType.TEXT;
    if (type != MessageType.TEXT) {
      throw new IllegalArgumentException("Only text messages can be edited");
    }
    if (editWindowMinutes > 0
        && message.getTimestamp() != null
        && Instant.now()
            .isAfter(message.getTimestamp().plus(Duration.ofMinutes(editWindowMinutes)))) {
      throw new IllegalArgumentException("Message edit window has expired");
    }
    Instant now = Instant.now();
    message.setE2eePayload(dto.getE2eePayload());
    message.setSenderDeviceId(dto.getSenderDeviceId());
    message.setEditedAt(now);
    ChatMessage saved = chatMessageRepository.save(message);
    ChatMessageEditedDto result = new ChatMessageEditedDto();
    result.setMessageId(saved.getId());
    result.setClientMessageId(saved.getClientMessageId());
    result.setGroupId(saved.getGroup() != null ? saved.getGroup().getId() : null);
    result.setPrivateChatId(saved.getPrivateChat() != null ? saved.getPrivateChat().getId() : null);
    result.setE2eePayload(saved.getE2eePayload());
    result.setSenderDeviceId(saved.getSenderDeviceId());
    result.setEditedAt(saved.getEditedAt().toString());
    return result;
  }
}
