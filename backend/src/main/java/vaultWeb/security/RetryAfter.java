package vaultWeb.security;

import java.util.concurrent.TimeUnit;

public final class RetryAfter {

  private RetryAfter() {}

  /** Round up so an HTTP client waiting whole seconds does not retry before the refill. */
  public static long seconds(long waitNanos) {
    return Math.max(1, Math.ceilDiv(waitNanos, TimeUnit.SECONDS.toNanos(1)));
  }
}
