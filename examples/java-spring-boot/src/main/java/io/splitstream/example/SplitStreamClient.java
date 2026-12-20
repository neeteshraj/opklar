package io.splitstream.example;

import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.LinkedBlockingQueue;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.ResponseEntity;
import org.springframework.web.reactive.function.client.WebClient;
import reactor.core.publisher.Mono;

/** Queues events in memory and sends them in batches from one virtual thread. */
public final class SplitStreamClient implements AutoCloseable {
  private static final Logger log = LoggerFactory.getLogger(SplitStreamClient.class);
  private static final int MAX_BATCH = 500;

  private final BlockingQueue<Map<String, Object>> queue = new LinkedBlockingQueue<>(10_000);
  private final WebClient http;
  private final Thread sender;
  private volatile boolean stopping;

  public SplitStreamClient(String url, String apiKey) {
    http = WebClient.builder().baseUrl(url).defaultHeader("X-API-Key", apiKey).build();
    sender = Thread.ofVirtual().name("splitstream").start(this::run);
  }

  /** Never blocks. Fields: anonymous_id, user_id, experiment_id, variant, properties. */
  public void track(String eventName, Map<String, Object> fields) {
    var event = new HashMap<>(fields);
    event.put("event_id", UUID.randomUUID());
    event.put("event_name", eventName);
    event.put("timestamp", Instant.now().toString());
    while (!queue.offer(event)) {
      queue.poll(); // full: drop the oldest
    }
  }

  private void run() {
    var batch = new ArrayList<Map<String, Object>>(MAX_BATCH);
    int failures = 0;
    while (true) {
      try {
        if (!stopping) Thread.sleep(Duration.ofSeconds(Math.min(1L << failures, 30)));
      } catch (InterruptedException e) {
        // close() was called: send what is left
      }
      while (true) {
        queue.drainTo(batch, MAX_BATCH - batch.size());
        if (batch.isEmpty()) break;
        // A failed batch is kept and resent with the same event_ids, so nothing is counted twice.
        if (!send(batch)) {
          failures = Math.min(failures + 1, 10);
          break;
        }
        batch.clear();
        failures = 0;
      }
      if (stopping) {
        if (!batch.isEmpty()) log.warn("SplitStream unreachable at shutdown, events lost");
        return;
      }
    }
  }

  /** False means "try again later". */
  private boolean send(List<Map<String, Object>> events) {
    try {
      ResponseEntity<String> res =
          http.post()
              .uri("/v1/events/batch")
              .bodyValue(Map.of("batch_id", UUID.randomUUID(), "sent_at", Instant.now().toString(), "events", events))
              .exchangeToMono(r -> r.toEntity(String.class))
              .onErrorResume(e -> Mono.empty())
              .block(Duration.ofSeconds(10));
      if (res == null) return false;
      int status = res.getStatusCode().value();
      if (status == 401 || status == 429 || status >= 500) return false;
      if (status != 202) log.error("batch refused ({}): {}", status, res.getBody());
      return true;
    } catch (RuntimeException e) { // timeout, or interrupted by close()
      return false;
    }
  }

  @Override
  public void close() throws InterruptedException {
    stopping = true;
    sender.interrupt();
    sender.join(Duration.ofSeconds(15));
  }
}
