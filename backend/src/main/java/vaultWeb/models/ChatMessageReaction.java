package vaultWeb.models;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.FetchType;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.JoinColumn;
import jakarta.persistence.ManyToOne;
import jakarta.persistence.Table;
import jakarta.persistence.UniqueConstraint;
import java.time.Instant;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;

/**
 * Stores an end-to-end encrypted emoji reaction on a {@link ChatMessage}.
 *
 * <p>Uses a client-derived {@code reactionKey} in the unique constraint so repeated deliveries are
 * idempotent and removals stay scoped to the sender without the server decrypting {@code
 * e2eePayload}.
 */
@Entity
@Table(
    name = "chat_message_reaction",
    uniqueConstraints = {
      @UniqueConstraint(
          name = "uk_chat_message_reaction_msg_user_key",
          columnNames = {"message_id", "user_id", "reaction_key"})
    })
@Getter
@Setter
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class ChatMessageReaction {

  @Id
  @GeneratedValue(strategy = GenerationType.IDENTITY)
  private Long id;

  @ManyToOne(fetch = FetchType.LAZY)
  @JoinColumn(name = "message_id", nullable = false)
  private ChatMessage message;

  @ManyToOne(fetch = FetchType.LAZY)
  @JoinColumn(name = "user_id", nullable = false)
  private User user;

  @Column(name = "reaction_key", length = 64, nullable = false)
  private String reactionKey;

  @Column(name = "e2ee_payload", columnDefinition = "TEXT", nullable = false)
  private String e2eePayload;

  @Column(name = "sender_device_id", length = 64, nullable = false)
  private String senderDeviceId;

  @Column(name = "created_at", nullable = false)
  private Instant createdAt;
}
