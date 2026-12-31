package vaultWeb.dtos;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.util.UUID;
import lombok.AllArgsConstructor;
import lombok.Data;
import lombok.NoArgsConstructor;

@Data
@NoArgsConstructor
@AllArgsConstructor
public class ChatMessageEditedDto {
  @NotNull private UUID editRequestId;

  private Long messageId;
  private String clientMessageId;
  private Long groupId;
  private Long privateChatId;

  @NotBlank
  @Size(max = 65536)
  private String e2eePayload;

  @NotBlank
  @Size(max = 64)
  private String senderDeviceId;

  private String editedAt;
}
