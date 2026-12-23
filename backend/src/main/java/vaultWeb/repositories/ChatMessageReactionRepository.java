package vaultWeb.repositories;

import java.util.Collection;
import java.util.List;
import java.util.Optional;
import org.springframework.data.jpa.repository.EntityGraph;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Repository;
import vaultWeb.models.ChatMessageReaction;

/* Batch-load reactions with their user 
  and message to avoid N+1 queries when 
  loading chat history 
  */
@Repository
public interface ChatMessageReactionRepository extends JpaRepository<ChatMessageReaction, Long> {
  @EntityGraph(attributePaths = { "user", "message" })
  List<ChatMessageReaction> findByMessageIdInOrderByCreatedAtAsc(Collection<Long> messageIds);

  Optional<ChatMessageReaction> findByMessageIdAndUserIdAndReactionKey(
      Long messageId, Long userId, String reactionKey);

  void deleteByMessageIdAndUserIdAndReactionKey(Long messageId, Long userId, String reactionKey);
}
