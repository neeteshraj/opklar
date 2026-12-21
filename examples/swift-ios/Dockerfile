FROM swift:6.2 AS build
WORKDIR /src
COPY Package.swift .
COPY Sources Sources
RUN swift build -c release --product shopper

FROM swift:6.2-slim
COPY --from=build /src/.build/release/shopper /usr/local/bin/shopper
CMD ["shopper"]
