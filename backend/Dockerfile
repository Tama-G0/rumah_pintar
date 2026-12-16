FROM rust:1-slim-bookworm AS build
WORKDIR /app
COPY backend/ ./backend/
RUN cd backend && cargo build --release

FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=build /app/backend/target/release/rumah-pintar /app/rumah-pintar
COPY frontend/ /app/frontend/
ENV STATIC_DIR=/app/frontend PORT=8080
EXPOSE 8080
CMD ["/app/rumah-pintar"]
