package vaultWeb.services;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Instant;
import java.util.Date;
import java.util.List;
import java.util.stream.Stream;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.MethodSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.data.jpa.test.autoconfigure.DataJpaTest;
import org.springframework.boot.jpa.test.autoconfigure.TestEntityManager;
import org.springframework.context.annotation.Import;
import org.springframework.test.context.ActiveProfiles;
import vaultWeb.dtos.PollRequestDto;
import vaultWeb.dtos.PollResponseDto;
import vaultWeb.models.Group;
import vaultWeb.models.GroupMember;
import vaultWeb.models.Poll;
import vaultWeb.models.PollContext;
import vaultWeb.models.PollOption;
import vaultWeb.models.PrivateChat;
import vaultWeb.models.User;
import vaultWeb.models.enums.Role;

@DataJpaTest
@Import(PollService.class)
@ActiveProfiles("test")
class PollUpdateIntegrationTest {

  @Autowired private PollService polls;
  @Autowired private TestEntityManager db;

  private User author;
  private User voter;
  private PollRequestDto request;

  @BeforeEach
  void setUp() {
    author = db.persist(new User());
    author.setUsername("alice");
    voter = db.persist(new User());
    voter.setUsername("bob");
    request = new PollRequestDto("Meet tomorrow?", null, false, List.of("Yes", "No"));
  }

  private Poll createVotedPoll(PollContext context) {
    Poll poll = reload(polls.createPoll(context, author, request));
    polls.vote(poll.getId(), poll.getOptions().getFirst().getId(), voter);
    return reload(poll);
  }

  private Poll reload(Poll poll) {
    db.flush();
    db.clear();
    return db.find(Poll.class, poll.getId());
  }

  @Test
  void changingOnlyTheDeadlineKeepsPrivateChatOptionsAndVotes() {
    PrivateChat chat = db.persist(PrivateChat.builder().user1(author).user2(voter).build());
    Poll poll = createVotedPoll(new PollContext(null, chat));
    List<Long> ids = poll.getOptions().stream().map(PollOption::getId).toList();
    Instant deadline = Instant.parse("2035-01-02T12:00:00Z");
    request.setDeadline(Date.from(deadline));

    polls.updatePollInPrivateChat(chat.getId(), poll.getId(), author, request);

    Poll saved = reload(poll);
    assertThat(saved.getDeadline()).isEqualTo(deadline);
    assertThat(saved.getOptions()).extracting(PollOption::getId).containsExactlyElementsOf(ids);
    var result = polls.toResponseDto(saved).getOptions().getFirst();
    assertThat(result.getVoteCount()).isOne();
    assertThat(result.getVoters()).containsExactly("bob");

    request.setDeadline(null);
    polls.updatePollInPrivateChat(chat.getId(), poll.getId(), author, request);
    Poll reopened = reload(saved);
    assertThat(reopened.getDeadline()).isNull();
    assertThat(reopened.getOptions().getFirst().getVotes()).hasSize(1);
  }

  @Test
  void repeatingAnAnonymousGroupUpdateKeepsTheVotePrivate() {
    Group group = db.persist(new Group());
    db.persist(new GroupMember(group, author, Role.ADMIN));
    db.persist(new GroupMember(group, voter, Role.USER));
    request.setAnonymous(true);
    Poll poll = createVotedPoll(new PollContext(group, null));

    polls.updatePollInGroup(group.getId(), poll.getId(), author, request);

    var result = polls.toResponseDto(reload(poll)).getOptions().getFirst();
    assertThat(result.getVoteCount()).isOne();
    assertThat(result.getVoters()).isEmpty();
  }

  @Test
  void canVoteOnANewOptionInTheSameTransaction() {
    PrivateChat chat = db.persist(PrivateChat.builder().user1(author).user2(voter).build());
    Poll poll = polls.createPoll(new PollContext(null, chat), author, request);

    polls.vote(poll.getId(), poll.getOptions().getFirst().getId(), voter);

    assertThat(polls.toResponseDto(reload(poll)).getOptions().getFirst().getVoteCount()).isOne();
  }

  static Stream<PollRequestDto> changedBallots() {
    return Stream.of(
        new PollRequestDto("Meet tomorrow?", null, false, List.of("Yes", "No")),
        new PollRequestDto("Cancel tomorrow?", null, true, List.of("Yes", "No")),
        new PollRequestDto("Meet tomorrow?", null, true, List.of("No", "Yes")),
        new PollRequestDto("Meet tomorrow?", null, true, List.of("Maybe", "No")));
  }

  @ParameterizedTest
  @MethodSource("changedBallots")
  void changedBallotsDoNotReuseOrExposeAnonymousVotes(PollRequestDto change) {
    PrivateChat chat = db.persist(PrivateChat.builder().user1(author).user2(voter).build());
    request.setAnonymous(true);
    Poll poll = createVotedPoll(new PollContext(null, chat));

    polls.updatePollInPrivateChat(chat.getId(), poll.getId(), author, change);

    var saved = polls.toResponseDto(reload(poll));
    assertThat(saved.getQuestion()).isEqualTo(change.getQuestion());
    assertThat(saved.isAnonymous()).isEqualTo(change.isAnonymous());
    assertThat(saved.getOptions())
        .extracting(PollResponseDto.OptionResultDto::getText)
        .containsExactlyElementsOf(change.getOptions());
    for (var option : saved.getOptions()) {
      assertThat(option.getVoteCount()).isZero();
      assertThat(option.getVoters()).isEmpty();
    }
  }
}
