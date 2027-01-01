package vaultWeb.exceptions;

import java.util.UUID;
import lombok.Getter;

/** Carries the request ID of a rejected edit so the client can identify the operation. */
@Getter
public class ChatMessageEditException extends RuntimeException {
  private final UUID editRequestId;

  public ChatMessageEditException(UUID editRequestId, RuntimeException cause) {
    super(cause.getMessage(), cause);
    this.editRequestId = editRequestId;
  }
}
