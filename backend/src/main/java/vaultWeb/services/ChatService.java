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
import vaultWeb.dtos.ChatMessageReactionDto;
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
    message.setCreatedAt(Instant.now());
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
    Instant createdAt = message.getCreatedAt();
    boolean editAllowed =
        !message.isDeleted() && messageType == MessageType.TEXT && createdAt != null;
    dto.setEditAllowed(editAllowed);
    if (editAllowed && editWindowMinutes > 0) {
      dto.setEditDeadline(createdAt.plus(Duration.ofMinutes(editWindowMinutes)).toString());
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
            .findWithLockByClientMessageId(clientMessageId)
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
      ChatMessage message =
          chatMessageRepository
              .findWithLockByClientMessageId(clientMessageId)
              .orElseThrow(() -> new EntityNotFoundException("Chat message not found"));
      if (messageId != null && !messageId.equals(message.getId())) {
        throw new IllegalArgumentException("Conflicting target message IDs");
      }
      return message;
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
    authorizeMessageParticipant(message, currentUsername, "edit");
    if (!message.getSender().getUsername().equals(currentUsername)) {
      throw new AccessDeniedException("You can only edit your own messages");
    }
    // Stickers travel as E2EE payloads under MessageType.TEXT to avoid leaking message kind;
    // backend rejects non-E2EE types (e.g. POLL) while client enforces text-only vs sticker.
    MessageType type =
        message.getMessageType() != null ? message.getMessageType() : MessageType.TEXT;
    if (type != MessageType.TEXT) {
      throw new IllegalArgumentException("Poll messages cannot be edited");
    }
    // Legacy rows have no trusted creation time, so they cannot be edited.
    Instant createdAt = message.getCreatedAt();
    if (createdAt == null) {
      throw new IllegalArgumentException("Message has no trusted creation time");
    }
    Instant now = Instant.now();
    if (editWindowMinutes > 0
        && now.isAfter(createdAt.plus(Duration.ofMinutes(editWindowMinutes)))) {
      throw new IllegalArgumentException("Message edit window has expired");
    }
    message.setE2eePayload(dto.getE2eePayload());
    message.setSenderDeviceId(dto.getSenderDeviceId());
    message.setEditedAt(now);
    ChatMessage saved = chatMessageRepository.save(message);
    ChatMessageEditedDto result = new ChatMessageEditedDto();
    result.setEditRequestId(dto.getEditRequestId());
    result.setMessageId(saved.getId());
    result.setClientMessageId(saved.getClientMessageId());
    result.setGroupId(saved.getGroup() != null ? saved.getGroup().getId() : null);
    result.setPrivateChatId(saved.getPrivateChat() != null ? saved.getPrivateChat().getId() : null);
    result.setE2eePayload(saved.getE2eePayload());
    result.setSenderDeviceId(saved.getSenderDeviceId());
    result.setEditedAt(saved.getEditedAt().toString());
    return result;
  }

  @Transactional(readOnly = true)
  public List<ChatMessageDto> toDtosWithReactions(List<ChatMessage> messages) {
    return toDtosWithReactions(messages, true);
  }

  @Transactional(readOnly = true)
  public List<ChatMessageDto> toDtosWithReactions(List<ChatMessage> messages, boolean includePoll) {
    if (messages.isEmpty()) {
      return List.of();
    }
    List<Long> messageIds = messages.stream().map(ChatMessage::getId).toList();
    Map<Long, List<ChatMessageReactionDto>> reactionsByMessage =
        chatMessageReactionRepository.findByMessageIdInOrderByCreatedAtAsc(messageIds).stream()
            .collect(
                Collectors.groupingBy(
                    r -> r.getMessage().getId(),
                    Collectors.mapping(
                        r -> toReactionDto(r, ReactionAction.ADD), Collectors.toList())));
    return messages.stream()
        .map(
            message -> {
              ChatMessageDto dto = toDto(message, includePoll);
              dto.setReactions(
                  reactionsByMessage.getOrDefault(message.getId(), Collections.emptyList()));
              return dto;
            })
        .toList();
  }

  private ChatMessageReactionDto toReactionDto(
      ChatMessageReaction reaction, ReactionAction action) {
    ChatMessage message = reaction.getMessage();
    ChatMessageReactionDto dto = new ChatMessageReactionDto();
    dto.setMessageId(message.getId());
    dto.setClientMessageId(message.getClientMessageId());
    dto.setGroupId(message.getGroup() != null ? message.getGroup().getId() : null);
    dto.setPrivateChatId(
        message.getPrivateChat() != null ? message.getPrivateChat().getId() : null);
    dto.setSenderUsername(reaction.getUser().getUsername());
    dto.setAction(action);
    dto.setReactionKey(reaction.getReactionKey());
    dto.setE2eePayload(reaction.getE2eePayload());
    dto.setSenderDeviceId(reaction.getSenderDeviceId());
    dto.setCreatedAt(reaction.getCreatedAt().toString());
    return dto;
  }

  /*
   * persists or removes an encrypted reaction for the authenticated participant,
   * enforcing the target message's chat membership boundary, idempotent adds,
   * and sender-scoped removals.
   */
  @Transactional
  public ChatMessageReactionDto applyReaction(ChatMessageReactionDto dto, String currentUsername) {
    if (currentUsername == null || currentUsername.isBlank()) {
      throw new UnauthorizedException("User not authenticated");
    }
    if (dto.getAction() == null) {
      throw new IllegalArgumentException("Reaction action is required");
    }
    if (dto.getReactionKey() == null || dto.getReactionKey().isBlank()) {
      throw new IllegalArgumentException("Reaction key is required");
    }

    ChatMessage message = resolveTargetMessage(dto);
    if (message.isDeleted()) {
      throw new EntityNotFoundException("Chat message not found");
    }
    authorizeMessageParticipant(message, currentUsername);
    User sender =
        userRepository
            .findByUsername(currentUsername)
            .orElseThrow(() -> new UserNotFoundException("Sender not found by username"));
    if (dto.getAction() == ReactionAction.ADD) {
      if (dto.getE2eePayload() == null
          || dto.getE2eePayload().isBlank()
          || dto.getSenderDeviceId() == null
          || dto.getSenderDeviceId().isBlank()) {
        throw new IllegalArgumentException(
            "Missing end-to-end encrypted payload or sender device ID");
      }
      chatMessageReactionRepository.insertIfAbsent(
          message.getId(),
          sender.getId(),
          dto.getReactionKey(),
          dto.getE2eePayload(),
          dto.getSenderDeviceId(),
          Instant.now());

      ChatMessageReaction saved =
          chatMessageReactionRepository
              .findByMessageIdAndUserIdAndReactionKey(
                  message.getId(), sender.getId(), dto.getReactionKey())
              .orElseThrow(
                  () -> new IllegalStateException("Reaction could not be persisted or loaded"));
      return toReactionDto(saved, ReactionAction.ADD);
    }
    chatMessageReactionRepository.deleteByMessageIdAndUserIdAndReactionKey(
        message.getId(), sender.getId(), dto.getReactionKey());
    ChatMessageReactionDto removed = new ChatMessageReactionDto();
    removed.setMessageId(message.getId());
    removed.setClientMessageId(message.getClientMessageId());
    removed.setGroupId(message.getGroup() != null ? message.getGroup().getId() : null);
    removed.setPrivateChatId(
        message.getPrivateChat() != null ? message.getPrivateChat().getId() : null);
    removed.setSenderUsername(currentUsername);
    removed.setAction(ReactionAction.REMOVE);
    removed.setReactionKey(dto.getReactionKey());
    removed.setCreatedAt(Instant.now().toString());
    return removed;
  }

  private ChatMessage resolveTargetMessage(ChatMessageReactionDto dto) {
    if (dto.getMessageId() != null) {
      return chatMessageRepository
          .findById(dto.getMessageId())
          .orElseThrow(() -> new EntityNotFoundException("Chat message not found"));
    }
    if (dto.getClientMessageId() != null && !dto.getClientMessageId().isBlank()) {
      return chatMessageRepository
          .findByClientMessageId(dto.getClientMessageId())
          .orElseThrow(() -> new EntityNotFoundException("Chat message not found"));
    }
    throw new IllegalArgumentException("Target message ID is required");
  }

  private void authorizeMessageParticipant(ChatMessage message, String username) {
    authorizeMessageParticipant(message, username, "react to");
  }

  private void authorizeMessageParticipant(ChatMessage message, String username, String action) {
    if (message.getGroup() != null) {
      if (!groupMemberRepository.existsByGroupIdAndUserUsername(
          message.getGroup().getId(), username)) {
        throw new AccessDeniedException("Not allowed to " + action + " messages in this group");
      }
    } else if (message.getPrivateChat() != null) {
      if (!privateChatRepository.existsByIdAndParticipantUsername(
          message.getPrivateChat().getId(), username)) {
        throw new AccessDeniedException(
            "Not allowed to " + action + " messages in this private chat");
      }
    } else {
      throw new IllegalStateException("Message has no chat context");
    }
  }
}
