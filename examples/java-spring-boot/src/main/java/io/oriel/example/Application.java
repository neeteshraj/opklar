package io.oriel.example;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.context.annotation.Bean;

@SpringBootApplication
public class Application {
  public static void main(String[] args) {
    SpringApplication.run(Application.class, args);
  }

  @Bean
  OrielClient oriel(
      @Value("${ORIEL_URL:http://localhost:8080}") String url,
      @Value("${ORIEL_API_KEY:dev-ingest-key}") String apiKey) {
    return new OrielClient(url, apiKey); // Spring calls close() on shutdown
  }
}
