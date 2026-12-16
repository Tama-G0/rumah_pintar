# Build: docker compose build   (atau: docker build -f backend/Dockerfile -t rumah-pintar .)
FROM rust:1-slim-bookworm AS build
WORKDIR /app
# Unduh dan compile dependensi dulu supaya build berikutnya lebih cepat.
COPY backend/Cargo.toml backend/Cargo.lock* ./backend/
RUN mkdir -p backend/src && echo "fn main() {}" > backend/src/main.rs \
    && cd backend && cargo build --release && rm -rf src target/release/rumah-pintar* target/release/deps/rumah_pintar* target/release/.fingerprint/rumah-pintar-*
COPY backend/ ./backend/
RUN cd backend && touch src/main.rs && cargo build --release

FROM debian:bookworm-slim
# Sertifikat CA dari image build (untuk HTTPS ke Telegram), tanpa perlu apt-get.
COPY --from=build /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/ca-certificates.crt
WORKDIR /app
COPY --from=build /app/backend/target/release/rumah-pintar /app/rumah-pintar
COPY frontend/ /app/frontend/
ENV STATIC_DIR=/app/frontend PORT=8080
EXPOSE 8080
CMD ["/app/rumah-pintar"]
