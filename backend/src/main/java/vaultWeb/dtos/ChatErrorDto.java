package vaultWeb.dtos;

import java.util.UUID;
import lombok.AllArgsConstructor;
import lombok.Data;
import lombok.NoArgsConstructor;

@Data
@NoArgsConstructor
@AllArgsConstructor
public class ChatErrorDto {
  private String error;

  /** Set when a private message send fails, so the client can mark that message as FAILED. */
  private String clientMessageId;

  /** Set only for a rejected edit request; distinct from the original message ID. */
  private UUID editRequestId;

  public ChatErrorDto(String error, String clientMessageId) {
    this(error, clientMessageId, null);
  }

  public ChatErrorDto(String error) {
    this(error, null, null);
  }
}
