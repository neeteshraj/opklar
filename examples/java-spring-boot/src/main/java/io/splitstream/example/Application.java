package io.splitstream.example;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.File;
import java.util.Map;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.context.annotation.Bean;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@SpringBootApplication
public class Application {
  public static void main(String[] args) throws Exception {
    if (args.length == 2 && args[0].equals("--verify")) {
      verify(new File(args[1]));
    } else {
      SpringApplication.run(Application.class, args);
    }
  }

  @Bean
  SplitStreamClient splitStream(
      @Value("${SPLITSTREAM_URL:http://localhost:8080}") String url,
      @Value("${SPLITSTREAM_API_KEY:dev-ingest-key}") String apiKey) {
    return new SplitStreamClient(url, apiKey); // Spring calls close() on shutdown
  }

  @RestController
  record PricingController(SplitStreamClient client) {
    @GetMapping("/pricing")
    Map<String, String> pricing(@RequestParam("anonymousId") String anonymousId) {
      var variant = Bucketing.bucket("exp_pricing_v2", anonymousId) < 5000 ? "control" : "variant_b";
      client.track("$exposure", Map.of("anonymous_id", anonymousId, "experiment_id", "exp_pricing_v2", "variant", variant));
      return Map.of("variant", variant);
    }
  }

  private static void verify(File file) throws Exception {
    JsonNode vectors = new ObjectMapper().readTree(file).get("vectors");
    for (JsonNode v : vectors) {
      var exp = v.get("experiment_id").asText();
      var id = v.get("entity_id").asText();
      if (Bucketing.murmur3(exp + ":" + id) != v.get("hash").asLong() || Bucketing.bucket(exp, id) != v.get("bucket").asInt()) {
        throw new IllegalStateException("mismatch: " + v);
      }
    }
    System.out.println("java: " + vectors.size() + " vectors ok");
    var url = System.getenv("SPLITSTREAM_URL");
    if (url != null) {
      try (var client = new SplitStreamClient(url, "dev-ingest-key")) {
        client.track("example_java", Map.of("anonymous_id", "example", "properties", Map.of("ok", true)));
      }
    }
  }
}
