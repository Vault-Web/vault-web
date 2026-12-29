package vaultWeb.services;

import java.security.Principal;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.BiPredicate;
import lombok.AccessLevel;
import lombok.RequiredArgsConstructor;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.messaging.simp.SimpMessagingTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.stereotype.Service;
import vaultWeb.dtos.TypingIndicatorDto;
import vaultWeb.exceptions.notfound.GroupNotFoundException;
import vaultWeb.exceptions.notfound.PrivateChatNotFoundException;
import vaultWeb.exceptions.notfound.UserNotFoundException;
import vaultWeb.models.Group;
import vaultWeb.models.GroupMember;
import vaultWeb.models.PrivateChat;
import vaultWeb.models.User;
import vaultWeb.repositories.GroupMemberRepository;
import vaultWeb.repositories.GroupRepository;
import vaultWeb.repositories.PrivateChatRepository;
import vaultWeb.repositories.UserRepository;

@Service
@RequiredArgsConstructor(access = AccessLevel.PACKAGE)
public class TypingIndicatorService {
  public static final String TYPING_START = "typing_start";
  public static final String TYPING_STOP = "typing_stop";

  private static final Duration START_THROTTLE = Duration.ofSeconds(2);
  private static final Duration STALE_TIMEOUT = Duration.ofSeconds(8);

  private final SimpMessagingTemplate messagingTemplate;
  private final UserRepository userRepository;
  private final PrivateChatRepository privateChatRepository;
  private final GroupRepository groupRepository;
  private final GroupMemberRepository groupMemberRepository;
  private final Clock clock;

  private final Map<TypingKey, TypingState> activeTyping = new ConcurrentHashMap<>();

  @Autowired
  public TypingIndicatorService(
      SimpMessagingTemplate messagingTemplate,
      UserRepository userRepository,
      PrivateChatRepository privateChatRepository,
      GroupRepository groupRepository,
      GroupMemberRepository groupMemberRepository) {
    this(
        messagingTemplate,
        userRepository,
        privateChatRepository,
        groupRepository,
        groupMemberRepository,
        Clock.systemUTC());
  }

  public void handleTypingEvent(TypingIndicatorDto event, Principal principal, String sessionId) {
    if (event == null) {
      throw new IllegalArgumentException("Typing event is required");
    }

    if (principal == null || principal.getName() == null) {
      throw new AccessDeniedException("WebSocket user is not authenticated");
    }

    boolean starting = TYPING_START.equals(event.getType());
    if (!starting && !TYPING_STOP.equals(event.getType())) {
      throw new IllegalArgumentException("Unsupported typing event type");
    }

    User sender = findUser(principal.getName());
    TypingTarget target = resolveTarget(event, sender);
    TypingKey key =
        new TypingKey(
            target.privateChatId(), target.groupId(), sender.getId(), sender.getUsername());

    if (starting) {
      start(key, sessionId, target.recipientUsernames());
    } else {
      TypingState state = activeTyping.get(key);
      if (state != null) {
        synchronized (state) {
          if (state.expiresBySession.remove(sessionId) != null) {
            state.recipients = target.recipientUsernames();
            stopIfIdle(key, state);
          }
        }
      }
    }
  }

  private void start(TypingKey key, String sessionId, Set<String> recipients) {
    // Serialize transitions and delivery for this sender and chat only. A concurrent
    // final stop may have retired the state while this start waited for its turn.
    while (true) {
      TypingState state = activeTyping.computeIfAbsent(key, ignored -> new TypingState());
      synchronized (state) {
        if (activeTyping.get(key) != state) {
          continue;
        }
        if (state.start(sessionId, recipients, clock.instant())) {
          relay(key, recipients, TYPING_START);
        }
        return;
      }
    }
  }

  public void handleDisconnect(String sessionId) {
    if (sessionId == null) {
      return;
    }

    removeSessions((id, expiry) -> sessionId.equals(id));
  }

  @Scheduled(fixedDelay = 1000)
  void clearStaleTypingEntries() {
    Instant now = clock.instant();
    removeSessions((id, expiry) -> !expiry.isAfter(now));
  }

  private void removeSessions(BiPredicate<String, Instant> remove) {
    activeTyping.forEach(
        (key, state) -> {
          synchronized (state) {
            if (state
                .expiresBySession
                .entrySet()
                .removeIf(s -> remove.test(s.getKey(), s.getValue()))) {
              stopIfIdle(key, state);
            }
          }
        });
  }

  private void stopIfIdle(TypingKey key, TypingState state) {
    if (!state.expiresBySession.isEmpty()) {
      return;
    }
    try {
      relay(key, state.recipients, TYPING_STOP);
    } finally {
      activeTyping.remove(key, state);
    }
  }

  private User findUser(String username) {
    return userRepository
        .findByUsername(username)
        .orElseThrow(() -> new UserNotFoundException("Typing sender not found"));
  }

  private TypingTarget resolveTarget(TypingIndicatorDto event, User sender) {
    boolean hasPrivateChat = event.getPrivateChatId() != null;
    boolean hasGroup = event.getGroupId() != null;

    if (hasPrivateChat == hasGroup) {
      throw new IllegalArgumentException("Typing event must target one private chat or one group");
    }

    if (hasPrivateChat) {
      PrivateChat chat =
          privateChatRepository
              .findById(event.getPrivateChatId())
              .orElseThrow(() -> new PrivateChatNotFoundException("Private chat not found"));
      if (!isPrivateChatParticipant(chat, sender)) {
        throw new AccessDeniedException("Not allowed to type in this private chat");
      }
      return TypingTarget.privateChat(chat);
    }

    Group group =
        groupRepository
            .findById(event.getGroupId())
            .orElseThrow(() -> new GroupNotFoundException("Group not found"));
    groupMemberRepository
        .findByGroupIdAndUserId(group.getId(), sender.getId())
        .orElseThrow(() -> new AccessDeniedException("Not allowed to type in this group"));
    return TypingTarget.group(group, groupMemberRepository.findAllByGroup(group));
  }

  private boolean isPrivateChatParticipant(PrivateChat chat, User sender) {
    return isSameUser(chat.getUser1(), sender) || isSameUser(chat.getUser2(), sender);
  }

  private boolean isSameUser(User left, User right) {
    return left != null && right != null && Objects.equals(left.getId(), right.getId());
  }

  private void relay(TypingKey key, Set<String> recipients, String type) {
    TypingIndicatorDto outbound = new TypingIndicatorDto();
    outbound.setType(type);
    outbound.setPrivateChatId(key.privateChatId());
    outbound.setGroupId(key.groupId());
    outbound.setUserId(key.userId());
    outbound.setUsername(key.username());

    recipients.stream()
        .filter(recipient -> !recipient.equals(key.username()))
        .forEach(
            recipient ->
                messagingTemplate.convertAndSendToUser(recipient, "/queue/typing", outbound));
  }

  private record TypingTarget(Long privateChatId, Long groupId, Set<String> recipientUsernames) {
    static TypingTarget privateChat(PrivateChat chat) {
      Set<String> recipients = new HashSet<>();
      if (chat.getUser1() != null && chat.getUser1().getUsername() != null) {
        recipients.add(chat.getUser1().getUsername());
      }
      if (chat.getUser2() != null && chat.getUser2().getUsername() != null) {
        recipients.add(chat.getUser2().getUsername());
      }
      return new TypingTarget(chat.getId(), null, recipients);
    }

    static TypingTarget group(Group group, Iterable<GroupMember> members) {
      Set<String> recipients = new HashSet<>();
      for (GroupMember member : members) {
        if (member.getUser() != null && member.getUser().getUsername() != null) {
          recipients.add(member.getUser().getUsername());
        }
      }
      return new TypingTarget(null, group.getId(), recipients);
    }
  }

  private record TypingKey(Long privateChatId, Long groupId, Long userId, String username) {}

  private static final class TypingState {
    // The optional session header can be absent, represented by a single null key.
    final Map<String, Instant> expiresBySession = new HashMap<>();
    Set<String> recipients = Set.of();
    Instant nextStart = Instant.MIN;

    boolean start(String sessionId, Set<String> currentRecipients, Instant now) {
      // Throttle outbound messages only, never registration or renewal of a tab.
      expiresBySession.put(sessionId, now.plus(STALE_TIMEOUT));
      boolean notify = !now.isBefore(nextStart) || !recipients.equals(currentRecipients);
      recipients = currentRecipients;
      if (notify) {
        nextStart = now.plus(START_THROTTLE);
      }
      return notify;
    }
  }
}
