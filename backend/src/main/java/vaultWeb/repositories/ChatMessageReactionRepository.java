package vaultWeb.repositories;

import java.time.Instant;
import java.util.Collection;
import java.util.List;
import java.util.Optional;
import org.springframework.data.jpa.repository.EntityGraph;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.stereotype.Repository;
import vaultWeb.models.ChatMessageReaction;

/* Batch-load reactions with their user
and message to avoid N+1 queries when
loading chat history
*/
@Repository
public interface ChatMessageReactionRepository extends JpaRepository<ChatMessageReaction, Long> {
  @EntityGraph(attributePaths = {"user", "message"})
  List<ChatMessageReaction> findByMessageIdInOrderByCreatedAtAsc(Collection<Long> messageIds);

  Optional<ChatMessageReaction> findByMessageIdAndUserIdAndReactionKey(
      Long messageId, Long userId, String reactionKey);

  @Modifying
  @Query(
      value =
          """
          INSERT INTO chat_message_reaction
            (message_id, user_id, reaction_key, e2ee_payload, sender_device_id, created_at)
          VALUES
            (:messageId, :userId, :reactionKey, :e2eePayload, :senderDeviceId, :createdAt)
          ON CONFLICT (message_id, user_id, reaction_key) DO NOTHING
          """,
      nativeQuery = true)
  int insertIfAbsent(
      @Param("messageId") Long messageId,
      @Param("userId") Long userId,
      @Param("reactionKey") String reactionKey,
      @Param("e2eePayload") String e2eePayload,
      @Param("senderDeviceId") String senderDeviceId,
      @Param("createdAt") Instant createdAt);

  void deleteByMessageIdAndUserIdAndReactionKey(Long messageId, Long userId, String reactionKey);
}
