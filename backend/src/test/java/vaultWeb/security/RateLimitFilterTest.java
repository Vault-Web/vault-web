package vaultWeb.security;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.Locale;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.parallel.Isolated;
import org.springframework.mock.web.MockFilterChain;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.test.util.ReflectionTestUtils;

@Isolated("Temporarily changes the JVM format locale")
class RateLimitFilterTest {

  @Test
  void retryAfterIsAJsonNumberMatchingTheHeaderWithNonLatinDigits() throws Exception {
    var filter = new RateLimitFilter();
    ReflectionTestUtils.setField(filter, "rateLimit", 1);
    var request = new MockHttpServletRequest();
    request.setRemoteAddr("192.0.2.1");
    var allowed = new MockFilterChain();
    filter.doFilter(request, new MockHttpServletResponse(), allowed);
    assertThat(allowed.getRequest()).isSameAs(request);

    var response = new MockHttpServletResponse();
    var blocked = new MockFilterChain();
    Locale previous = Locale.getDefault(Locale.Category.FORMAT);
    try {
      Locale.setDefault(Locale.Category.FORMAT, Locale.forLanguageTag("ar-EG-u-nu-arab"));
      filter.doFilter(request, response, blocked);
    } finally {
      Locale.setDefault(Locale.Category.FORMAT, previous);
    }

    assertThat(blocked.getRequest()).isNull();
    assertThat(response.getStatus()).isEqualTo(429);
    var body = new ObjectMapper().readTree(response.getContentAsByteArray());
    assertThat(body.path("error").asText()).isEqualTo("Rate limit exceeded");
    var retryAfter = body.path("retryAfter");
    assertThat(retryAfter.isIntegralNumber()).isTrue();
    assertThat(retryAfter.longValue()).isBetween(1L, 60L);
    assertThat(response.getHeader("Retry-After")).isEqualTo(retryAfter.asText());
  }
}
