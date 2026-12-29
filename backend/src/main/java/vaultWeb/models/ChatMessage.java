package vaultWeb.models;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.FetchType;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.JoinColumn;
import jakarta.persistence.ManyToOne;
import jakarta.persistence.OneToOne;
import java.time.Instant;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;
import vaultWeb.models.enums.MessageStatus;
import vaultWeb.models.enums.MessageType;

@Entity
@Getter
@Setter
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class ChatMessage {

  @Id
  @GeneratedValue(strategy = GenerationType.IDENTITY)
  private Long id;

  @Column(nullable = true, columnDefinition = "TEXT")
  private String e2eePayload;

  @Column(length = 64)
  private String senderDeviceId;

  @ManyToOne(fetch = FetchType.LAZY)
  @JoinColumn(name = "sender_id", nullable = false)
  private User sender;

  @ManyToOne(fetch = FetchType.LAZY)
  @JoinColumn(name = "group_id", nullable = true)
  private Group group;

  @ManyToOne(fetch = FetchType.LAZY)
  @JoinColumn(name = "private_chat_id", nullable = true)
  private PrivateChat privateChat;

  private Instant timestamp;

  @Enumerated(EnumType.STRING)
  private MessageType messageType;

  @OneToOne(fetch = FetchType.LAZY)
  @JoinColumn(name = "poll_id")
  private Poll poll;

  @Column(name = "client_message_id", length = 36, nullable = true)
  private String clientMessageId;

  @Column(nullable = false)
  @Builder.Default
  private boolean deleted = false;

  @Enumerated(EnumType.STRING)
  private MessageStatus status;

  @Column(name = "delivered_at")
  private Instant deliveredAt;

  @Column(name = "read_at")
  private Instant readAt;

  @Column(name = "edited_at")
  private Instant editedAt;

  /*
   * server assigned creation time(unlike client supplied timestamp)
   * ,used for trusted server deadlines such as edit window
   */
  @Column(name = "created_at", updatable = false)
  private Instant createdAt;
}
