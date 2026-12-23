package vaultWeb.dtos;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import lombok.AllArgsConstructor;
import lombok.Data;
import lombok.NoArgsConstructor;
import vaultWeb.models.enums.ReactionAction;

@Data
@NoArgsConstructor
@AllArgsConstructor
public class ChatMessageReactionDto {
  private Long messageId;
  private String clientMessageId;
  private Long groupId;
  private Long privateChatId;
  private String senderUsername;
  @NotNull private ReactionAction action;

  @NotBlank
  @Size(max = 64)
  private String reactionKey;

  private String e2eePayload;
  private String senderDeviceId;
  private String createdAt;
}
