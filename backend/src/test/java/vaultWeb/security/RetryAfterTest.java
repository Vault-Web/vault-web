package vaultWeb.security;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

class RetryAfterTest {

  @ParameterizedTest
  @CsvSource({
    "0, 1",
    "1, 1",
    "1000000000, 1",
    "1000000001, 2",
    "59999999999, 60",
    "60000000000, 60",
    "9223372036854775807, 9223372037"
  })
  void roundsUpWithoutOverflow(long waitNanos, long expectedSeconds) {
    assertThat(RetryAfter.seconds(waitNanos)).isEqualTo(expectedSeconds);
  }
}
