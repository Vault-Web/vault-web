package vaultWeb.dtos;

import jakarta.validation.constraints.NotBlank;
import java.util.List;
import lombok.AllArgsConstructor;
import lombok.Data;
import lombok.NoArgsConstructor;
import vaultWeb.models.enums.MessageStatus;
import vaultWeb.models.enums.MessageType;

@Data
@NoArgsConstructor
@AllArgsConstructor
public class ChatMessageDto {
  private Long id;
  private List<ChatMessageReactionDto> reactions = List.of();
  private String content;
  private String timestamp;
  private Long groupId;
  private Long privateChatId;
  private Long senderId;
  private String senderUsername;
  @NotBlank private String senderDeviceId;

  private String e2eePayload;
  private MessageType messageType;
  private PollResponseDto poll;

  private String clientMessageId;

  private MessageStatus status;
  private String deliveredAt;
  private String readAt;
  private String editedAt;
  private Boolean edited;
  private String editDeadline;
  private Boolean editAllowed;
}
