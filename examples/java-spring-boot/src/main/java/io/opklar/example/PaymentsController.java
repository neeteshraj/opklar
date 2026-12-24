package io.opklar.example;

import io.opentelemetry.api.GlobalOpenTelemetry;
import io.opentelemetry.api.trace.Span;
import io.opentelemetry.api.trace.SpanKind;
import io.opentelemetry.api.trace.StatusCode;
import java.time.Duration;
import java.util.Map;
import java.util.concurrent.ThreadLocalRandom;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;
import reactor.core.publisher.Mono;

/**
 * The payments service of the example shop: charges a card through a card network, which is slow now and
 * then and declines a few charges in a hundred. Run with the OpenTelemetry Java agent, which traces Spring
 * and sends logs and JVM metrics; this class only adds the card network's span and records declines.
 */
@RestController
class PaymentsController {
  private static final Logger log = LoggerFactory.getLogger(PaymentsController.class);
  private static final String[] REASONS = {"insufficient_funds", "card_expired", "do_not_honor"};
  private final OpklarClient opklar;

  PaymentsController(OpklarClient opklar) {
    this.opklar = opklar;
  }

  record Charge(double amount, String customer, String currency) {}

  static class PaymentDeclinedException extends RuntimeException {
    PaymentDeclinedException(String reason) {
      super("card declined: " + reason);
    }
  }

  @PostMapping("/charges")
  Mono<ResponseEntity<Map<String, Object>>> charge(@RequestBody Charge charge) {
    var random = ThreadLocalRandom.current();
    var request = Span.current();
    var tracer = GlobalOpenTelemetry.getTracer("payments");
    var network = tracer.spanBuilder("POST /authorize").setSpanKind(SpanKind.CLIENT)
        .setAttribute("server.address", "api.cardnetwork.example")
        .setAttribute("peer.service", "card-network")
        .setAttribute("payment.amount", charge.amount())
        .startSpan();
    var delay = Duration.ofMillis(random.nextInt(40, 160) + (random.nextDouble() < 0.05 ? 900 : 0));
    return Mono.delay(delay).map(t -> {
      try {
        if (random.nextDouble() < 0.06) {
          var reason = REASONS[random.nextInt(REASONS.length)];
          var declined = new PaymentDeclinedException(reason);
          network.setStatus(StatusCode.ERROR, declined.getMessage());
          // On the request's span, so it is grouped under Exceptions with its stack.
          request.recordException(declined);
          request.setStatus(StatusCode.ERROR, declined.getMessage());
          log.warn("charge of {} {} for {} declined: {}", charge.amount(), charge.currency(), charge.customer(), reason);
          opklar.track("payment_declined", Map.of("anonymous_id", charge.customer(), "properties", Map.of("reason", reason, "amount", charge.amount())));
          return ResponseEntity.status(HttpStatus.PAYMENT_REQUIRED).<Map<String, Object>>body(Map.of("error", declined.getMessage()));
        }
        var id = "ch_" + Long.toHexString(random.nextLong()).substring(0, 10);
        log.info("charged {} {} for {} ({})", charge.amount(), charge.currency(), charge.customer(), id);
        return ResponseEntity.ok(Map.<String, Object>of("charge_id", id, "amount", charge.amount()));
      } finally {
        network.end();
      }
    });
  }
}
