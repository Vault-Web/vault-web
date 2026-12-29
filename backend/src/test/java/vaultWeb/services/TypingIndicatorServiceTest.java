package vaultWeb.services;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.any;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static vaultWeb.services.TypingIndicatorService.TYPING_START;
import static vaultWeb.services.TypingIndicatorService.TYPING_STOP;

import java.security.Principal;
import java.time.Clock;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.concurrent.ConcurrentLinkedQueue;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.messaging.simp.SimpMessagingTemplate;
import org.springframework.security.access.AccessDeniedException;
import vaultWeb.dtos.TypingIndicatorDto;
import vaultWeb.models.Group;
import vaultWeb.models.GroupMember;
import vaultWeb.models.PrivateChat;
import vaultWeb.models.User;
import vaultWeb.repositories.GroupMemberRepository;
import vaultWeb.repositories.GroupRepository;
import vaultWeb.repositories.PrivateChatRepository;
import vaultWeb.repositories.UserRepository;

@ExtendWith(MockitoExtension.class)
class TypingIndicatorServiceTest {
  @Mock private SimpMessagingTemplate messagingTemplate;

  @Mock private UserRepository userRepository;

  @Mock private PrivateChatRepository privateChatRepository;

  @Mock private GroupRepository groupRepository;

  @Mock private GroupMemberRepository groupMemberRepository;
  @Mock private Clock clock;

  @InjectMocks private TypingIndicatorService typingIndicatorService;

  private final Principal alicePrincipal = () -> "alice";
  private Instant now = Instant.parse("2026-01-01T12:00:00Z");

  @BeforeEach
  void useTestClock() {
    lenient().when(clock.instant()).thenAnswer(call -> now);
  }

  @Test
  void shouldRelayPrivateTypingStartOnlyToOtherParticipant() {
    User alice = user(1L, "alice");
    User bob = user(2L, "bob");
    PrivateChat chat = privateChat(10L, alice, bob);

    when(userRepository.findByUsername("alice")).thenReturn(Optional.of(alice));
    when(privateChatRepository.findById(10L)).thenReturn(Optional.of(chat));

    typingIndicatorService.handleTypingEvent(
        privateTyping(TypingIndicatorService.TYPING_START), alicePrincipal, "s1");

    ArgumentCaptor<TypingIndicatorDto> captor = ArgumentCaptor.forClass(TypingIndicatorDto.class);
    verify(messagingTemplate)
        .convertAndSendToUser(eq("bob"), eq("/queue/typing"), captor.capture());
    verify(messagingTemplate, never())
        .convertAndSendToUser(eq("alice"), eq("/queue/typing"), any(TypingIndicatorDto.class));

    TypingIndicatorDto sent = captor.getValue();
    org.junit.jupiter.api.Assertions.assertEquals(
        TypingIndicatorService.TYPING_START, sent.getType());
    org.junit.jupiter.api.Assertions.assertEquals(10L, sent.getPrivateChatId());
    org.junit.jupiter.api.Assertions.assertEquals(1L, sent.getUserId());
    org.junit.jupiter.api.Assertions.assertEquals("alice", sent.getUsername());
  }

  @Test
  void shouldDropRapidDuplicateTypingStarts() {
    User alice = user(1L, "alice");
    User bob = user(2L, "bob");
    PrivateChat chat = privateChat(10L, alice, bob);

    when(userRepository.findByUsername("alice")).thenReturn(Optional.of(alice));
    when(privateChatRepository.findById(10L)).thenReturn(Optional.of(chat));

    typingIndicatorService.handleTypingEvent(
        privateTyping(TypingIndicatorService.TYPING_START), alicePrincipal, "s1");
    typingIndicatorService.handleTypingEvent(
        privateTyping(TypingIndicatorService.TYPING_START), alicePrincipal, "s1");

    verify(messagingTemplate, times(1))
        .convertAndSendToUser(eq("bob"), eq("/queue/typing"), any(TypingIndicatorDto.class));
  }

  @Test
  void shouldRelayTypingStopOnDisconnect() {
    User alice = user(1L, "alice");
    User bob = user(2L, "bob");
    PrivateChat chat = privateChat(10L, alice, bob);

    when(userRepository.findByUsername("alice")).thenReturn(Optional.of(alice));
    when(privateChatRepository.findById(10L)).thenReturn(Optional.of(chat));

    typingIndicatorService.handleTypingEvent(
        privateTyping(TypingIndicatorService.TYPING_START), alicePrincipal, "s1");
    typingIndicatorService.handleDisconnect("s1");

    ArgumentCaptor<TypingIndicatorDto> captor = ArgumentCaptor.forClass(TypingIndicatorDto.class);
    verify(messagingTemplate, times(2))
        .convertAndSendToUser(eq("bob"), eq("/queue/typing"), captor.capture());

    org.junit.jupiter.api.Assertions.assertEquals(
        TypingIndicatorService.TYPING_START, captor.getAllValues().get(0).getType());
    org.junit.jupiter.api.Assertions.assertEquals(
        TypingIndicatorService.TYPING_STOP, captor.getAllValues().get(1).getType());
  }

  @Test
  void aNewBurstIsNotThrottledAfterAnExplicitStopOrDisconnect() {
    stubPrivateChat();
    send(TYPING_START, "s1");
    send(TYPING_STOP, "s1");
    send(TYPING_START, "s1");
    typingIndicatorService.handleDisconnect("s1");
    send(TYPING_START, "s2");

    assertEventsForBob(TYPING_START, TYPING_STOP, TYPING_START, TYPING_STOP, TYPING_START);
  }

  @Test
  void throttledSecondTabRemainsActiveAfterTheFirstDisconnects() {
    stubPrivateChat();
    send(TYPING_START, "s1");
    send(TYPING_START, "s2");
    typingIndicatorService.handleDisconnect("s1");
    assertEventsForBob(TYPING_START);

    send(TYPING_STOP, "s2");
    typingIndicatorService.handleDisconnect("s2");
    assertEventsForBob(TYPING_START, TYPING_STOP);
  }

  @Test
  void duplicateAndUnrelatedStopsCannotEndAnotherSession() {
    stubPrivateChat();
    send(TYPING_START, "s1");
    send(TYPING_START, "s2");
    send(TYPING_STOP, "s2");
    send(TYPING_STOP, "s2");
    send(TYPING_STOP, "other");
    assertEventsForBob(TYPING_START);

    typingIndicatorService.handleDisconnect("s1");
    send(TYPING_STOP, "s1");
    assertEventsForBob(TYPING_START, TYPING_STOP);
  }

  @Test
  void missingSessionHeaderIsIndependentOfAConnectedTab() {
    stubPrivateChat();
    send(TYPING_START, null);
    send(TYPING_START, "s1");
    typingIndicatorService.handleDisconnect(null);
    send(TYPING_STOP, null);
    assertEventsForBob(TYPING_START);

    typingIndicatorService.handleDisconnect("s1");
    assertEventsForBob(TYPING_START, TYPING_STOP);
  }

  @Test
  void aNewStartCannotOvertakeAnInFlightStop() throws Exception {
    stubPrivateChat();
    var stopped = new CountDownLatch(1);
    var release = new CountDownLatch(1);
    var delivered = new ConcurrentLinkedQueue<String>();
    doAnswer(
            call -> {
              String type = call.getArgument(2, TypingIndicatorDto.class).getType();
              if (TYPING_STOP.equals(type)) {
                stopped.countDown();
                assertThat(release.await(5, TimeUnit.SECONDS)).isTrue();
              }
              delivered.add(type);
              return null;
            })
        .when(messagingTemplate)
        .convertAndSendToUser(eq("bob"), eq("/queue/typing"), any(TypingIndicatorDto.class));
    send(TYPING_START, "s1");

    try (var executor = Executors.newFixedThreadPool(2)) {
      var first = executor.submit(() -> typingIndicatorService.handleDisconnect("s1"));
      try {
        assertThat(stopped.await(5, TimeUnit.SECONDS)).isTrue();
        var second = executor.submit(() -> send(TYPING_START, "s2"));
        assertThrows(TimeoutException.class, () -> second.get(150, TimeUnit.MILLISECONDS));
        release.countDown();
        first.get(5, TimeUnit.SECONDS);
        second.get(5, TimeUnit.SECONDS);
      } finally {
        release.countDown();
      }
    }
    assertThat(delivered).containsExactly(TYPING_START, TYPING_STOP, TYPING_START);
  }

  @Test
  void expiryWaitsForTheLastTabAndDoesNotStopItTwice() {
    stubPrivateChat();
    send(TYPING_START, "s1");
    now = now.plusSeconds(1);
    send(TYPING_START, "s2");

    now = now.plusSeconds(7);
    typingIndicatorService.clearStaleTypingEntries();
    assertEventsForBob(TYPING_START);
    now = now.plusSeconds(1);
    typingIndicatorService.clearStaleTypingEntries();
    typingIndicatorService.clearStaleTypingEntries();
    typingIndicatorService.handleDisconnect("s2");
    assertEventsForBob(TYPING_START, TYPING_STOP);
  }

  @Test
  void aRenewedStartExtendsExpiryAtTheThrottleBoundary() {
    stubPrivateChat();
    send(TYPING_START, "s1");
    now = now.plusSeconds(2);
    send(TYPING_START, "s1");
    now = now.plusSeconds(6);
    typingIndicatorService.clearStaleTypingEntries();
    assertEventsForBob(TYPING_START, TYPING_START);
    typingIndicatorService.handleDisconnect("s1");
    assertEventsForBob(TYPING_START, TYPING_START, TYPING_STOP);
  }

  @Test
  void shouldRejectPrivateTypingWhenSenderIsNotParticipant() {
    User alice = user(1L, "alice");
    User bob = user(2L, "bob");
    User carol = user(3L, "carol");
    PrivateChat chat = privateChat(10L, bob, carol);

    when(userRepository.findByUsername("alice")).thenReturn(Optional.of(alice));
    when(privateChatRepository.findById(10L)).thenReturn(Optional.of(chat));

    assertThrows(
        AccessDeniedException.class,
        () ->
            typingIndicatorService.handleTypingEvent(
                privateTyping(TypingIndicatorService.TYPING_START), alicePrincipal, "s1"));
  }

  @Test
  void shouldRejectMissingTypingEventPayload() {
    assertThrows(
        IllegalArgumentException.class,
        () -> typingIndicatorService.handleTypingEvent(null, alicePrincipal, "s1"));
  }

  @Test
  void shouldRejectUnsupportedTypingEventType() {
    TypingIndicatorDto event = privateTyping("typing_pause");

    assertThrows(
        IllegalArgumentException.class,
        () -> typingIndicatorService.handleTypingEvent(event, alicePrincipal, "s1"));
  }

  @Test
  void shouldRelayGroupTypingToOtherMembers() {
    User alice = user(1L, "alice");
    User bob = user(2L, "bob");
    User carol = user(3L, "carol");
    Group group = new Group();
    group.setId(20L);

    when(userRepository.findByUsername("alice")).thenReturn(Optional.of(alice));
    when(groupRepository.findById(20L)).thenReturn(Optional.of(group));
    when(groupMemberRepository.findByGroupIdAndUserId(20L, 1L))
        .thenReturn(Optional.of(new GroupMember(group, alice, null)));
    when(groupMemberRepository.findAllByGroup(group))
        .thenReturn(
            List.of(
                new GroupMember(group, alice, null),
                new GroupMember(group, bob, null),
                new GroupMember(group, carol, null)));

    TypingIndicatorDto event = new TypingIndicatorDto();
    event.setType(TypingIndicatorService.TYPING_START);
    event.setGroupId(20L);

    typingIndicatorService.handleTypingEvent(event, alicePrincipal, "s1");

    verify(messagingTemplate)
        .convertAndSendToUser(eq("bob"), eq("/queue/typing"), any(TypingIndicatorDto.class));
    verify(messagingTemplate)
        .convertAndSendToUser(eq("carol"), eq("/queue/typing"), any(TypingIndicatorDto.class));
    verify(messagingTemplate, never())
        .convertAndSendToUser(eq("alice"), eq("/queue/typing"), any(TypingIndicatorDto.class));
  }

  @Test
  void aMembershipChangeDoesNotLeaveASecondGroupIndicatorBehind() {
    User alice = user(1L, "alice");
    Group group = new Group();
    group.setId(20L);
    GroupMember sender = new GroupMember(group, alice, null);
    GroupMember bob = new GroupMember(group, user(2L, "bob"), null);
    GroupMember carol = new GroupMember(group, user(3L, "carol"), null);
    when(userRepository.findByUsername("alice")).thenReturn(Optional.of(alice));
    when(groupRepository.findById(20L)).thenReturn(Optional.of(group));
    when(groupMemberRepository.findByGroupIdAndUserId(20L, 1L)).thenReturn(Optional.of(sender));
    when(groupMemberRepository.findAllByGroup(group))
        .thenReturn(List.of(sender, bob, carol))
        .thenReturn(List.of(sender, bob));

    TypingIndicatorDto event = new TypingIndicatorDto();
    event.setGroupId(20L);
    event.setType(TYPING_START);
    typingIndicatorService.handleTypingEvent(event, alicePrincipal, "s1");
    event.setType(TYPING_STOP);
    typingIndicatorService.handleTypingEvent(event, alicePrincipal, "s1");
    typingIndicatorService.handleDisconnect("s1");

    assertEventsForBob(TYPING_START, TYPING_STOP);
    verify(messagingTemplate, times(1))
        .convertAndSendToUser(eq("carol"), eq("/queue/typing"), any(TypingIndicatorDto.class));
  }

  private void stubPrivateChat() {
    User alice = user(1L, "alice");
    when(userRepository.findByUsername("alice")).thenReturn(Optional.of(alice));
    when(privateChatRepository.findById(10L))
        .thenReturn(Optional.of(privateChat(10L, alice, user(2L, "bob"))));
  }

  private void send(String type, String sessionId) {
    typingIndicatorService.handleTypingEvent(privateTyping(type), alicePrincipal, sessionId);
  }

  private void assertEventsForBob(String... types) {
    var events = ArgumentCaptor.forClass(TypingIndicatorDto.class);
    verify(messagingTemplate, times(types.length))
        .convertAndSendToUser(eq("bob"), eq("/queue/typing"), events.capture());
    assertThat(events.getAllValues())
        .extracting(TypingIndicatorDto::getType)
        .containsExactly(types);
  }

  private TypingIndicatorDto privateTyping(String type) {
    TypingIndicatorDto event = new TypingIndicatorDto();
    event.setType(type);
    event.setPrivateChatId(10L);
    return event;
  }

  private User user(Long id, String username) {
    User user = new User();
    user.setId(id);
    user.setUsername(username);
    return user;
  }

  private PrivateChat privateChat(Long id, User user1, User user2) {
    PrivateChat chat = new PrivateChat();
    chat.setId(id);
    chat.setUser1(user1);
    chat.setUser2(user2);
    return chat;
  }
}
