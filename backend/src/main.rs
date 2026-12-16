mod api;
mod auth;
mod automations;
mod backup;
mod energy;
mod hydro;
mod monitor;
mod zigbee;
mod drivers;
mod notify;
mod solar;
mod models;
mod state;

use std::net::SocketAddr;

use sqlx::postgres::PgPoolOptions;
use tower_http::{cors::CorsLayer, services::ServeDir, trace::TraceLayer};
use tracing_subscriber::EnvFilter;

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    tracing_subscriber::fmt()
        .with_env_filter(EnvFilter::try_from_default_env().unwrap_or_else(|_| "info".into()))
        .init();

    let database_url = std::env::var("DATABASE_URL")
        .unwrap_or_else(|_| "postgres://rumah:rumah@localhost:5432/rumah".into());
    let db = PgPoolOptions::new().max_connections(10).connect(&database_url).await?;
    sqlx::migrate!("./migrations").run(&db).await?;
    tracing::info!("database siap");

    let app_state = state::AppState::new(db);

    // Jalankan semua driver perangkat di background.
    drivers::start(app_state.clone()).await;
    automations::start(app_state.clone());
    monitor::start(app_state.clone());
    energy::start(app_state.clone());

    let static_dir = std::env::var("STATIC_DIR").unwrap_or_else(|_| "../frontend".into());
    let app = api::router(app_state)
        .fallback_service(ServeDir::new(static_dir))
        .layer(CorsLayer::permissive())
        .layer(TraceLayer::new_for_http());

    let port: u16 = std::env::var("PORT").ok().and_then(|p| p.parse().ok()).unwrap_or(8080);
    let addr = SocketAddr::from(([0, 0, 0, 0], port));
    tracing::info!("server berjalan di http://{addr}");
    let listener = tokio::net::TcpListener::bind(addr).await?;
    axum::serve(listener, app).await?;
    Ok(())
}
