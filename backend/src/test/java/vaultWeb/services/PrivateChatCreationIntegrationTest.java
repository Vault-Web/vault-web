package vaultWeb.services;

import static java.util.concurrent.TimeUnit.MILLISECONDS;
import static java.util.concurrent.TimeUnit.SECONDS;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeoutException;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.data.jpa.test.autoconfigure.DataJpaTest;
import org.springframework.context.annotation.Import;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.DefaultTransactionDefinition;
import vaultWeb.models.User;
import vaultWeb.repositories.PrivateChatRepository;
import vaultWeb.repositories.UserRepository;

@DataJpaTest
@Import(PrivateChatService.class)
@ActiveProfiles("test")
@Transactional(propagation = Propagation.NOT_SUPPORTED)
class PrivateChatCreationIntegrationTest {

  @Autowired private PrivateChatService service;
  @Autowired private PrivateChatRepository chats;
  @Autowired private UserRepository users;
  @Autowired private PlatformTransactionManager transactions;

  private User createUser(String name) {
    User user = new User();
    user.setUsername(name);
    return users.saveAndFlush(user);
  }

  @ParameterizedTest
  @ValueSource(booleans = {false, true})
  void concurrentFirstRequestsShareOneChat(boolean reverse) throws Exception {
    User alice = createUser("alice-" + reverse);
    User bob = createUser("bob-" + reverse);
    String sender = reverse ? bob.getUsername() : alice.getUsername();
    String recipient = reverse ? alice.getUsername() : bob.getUsername();

    try (var worker = Executors.newSingleThreadExecutor()) {
      Long firstId;
      Future<Long> secondId;
      var first = transactions.getTransaction(new DefaultTransactionDefinition());
      try {
        firstId = service.getOrCreatePrivateChat(alice.getUsername(), bob.getUsername()).getId();
        var started = new CountDownLatch(1);
        secondId =
            worker.submit(
                () -> {
                  started.countDown();
                  return service.getOrCreatePrivateChat(sender, recipient).getId();
                });
        assertTrue(started.await(5, SECONDS));
        // The second request must wait until the uncommitted chat becomes visible.
        assertThrows(TimeoutException.class, () -> secondId.get(300, MILLISECONDS));
        transactions.commit(first);
      } finally {
        if (!first.isCompleted()) transactions.rollback(first);
      }

      assertEquals(firstId, secondId.get(10, SECONDS));
      assertEquals(1, chats.findByUser1OrUser2(alice, alice).size());
    } finally {
      chats.deleteAll(chats.findByUser1OrUser2(alice, alice));
      users.delete(bob);
      users.delete(alice);
    }
  }
}
