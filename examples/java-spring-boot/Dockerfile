FROM maven:3-eclipse-temurin-21 AS build
WORKDIR /src
COPY pom.xml .
RUN mvn -q -ntp dependency:go-offline
COPY src src
RUN mvn -q -ntp package -DskipTests

FROM eclipse-temurin:21-jre
WORKDIR /app
# The OpenTelemetry Java agent: traces Spring, WebClient and JDBC, and sends logs and JVM metrics, unchanged code.
ADD https://github.com/open-telemetry/opentelemetry-java-instrumentation/releases/latest/download/opentelemetry-javaagent.jar /app/opentelemetry-javaagent.jar
COPY --from=build /src/target/opklar-example-0.1.0.jar /app/app.jar
ENV SERVER_PORT=8080
ENTRYPOINT ["java", "-javaagent:/app/opentelemetry-javaagent.jar", "-jar", "/app/app.jar"]
