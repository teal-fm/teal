use crate::ctx::Context;
use axum::{Extension, http::StatusCode, response::IntoResponse, routing::get};
use jacquard_common::IntoStatic;
use serde::{Deserialize, Serialize};
use types::fm_teal::feed::PlayView;
use types::fm_teal::feed::get_actor_feed::GetActorFeedOutput;
use types::fm_teal::feed::get_play::GetPlayOutput;

// mount feed routes
pub fn feed_routes() -> axum::Router {
    axum::Router::new()
        .route("/fm.teal.feed.getPlay", get(get_feed_play))
        .route("/fm.teal.feed.getActorFeed", get(get_actor_feed))
        .route("/fm.teal.feed.getPlays", get(get_feed_plays))
}

#[derive(Deserialize)]
pub struct GetFeedPlayQuery {
    #[serde(rename = "authorDID")]
    pub author_did: Option<String>,
    pub rkey: Option<String>,
    pub uri: Option<String>,
}

pub async fn get_feed_play(
    Extension(ctx): Extension<Context>,
    axum::extract::Query(query): axum::extract::Query<GetFeedPlayQuery>,
) -> Result<impl IntoResponse, (StatusCode, String)> {
    let repo = &ctx.db;
    let uri = match (query.uri, query.author_did, query.rkey) {
        (Some(uri), _, _) => uri,
        (None, Some(author_did), Some(rkey)) => {
            format!("at://{author_did}/fm.teal.feed.play/{rkey}")
        }
        _ => {
            return Err((
                StatusCode::BAD_REQUEST,
                "uri or authorDID and rkey are required".to_string(),
            ));
        }
    };

    match repo.get_feed_play(&uri).await {
        Ok(Some(play)) => Ok(axum::Json(GetPlayOutput {
            extra_data: Default::default(),
            play: play.into_static(),
        })),
        Ok(None) => Err((StatusCode::NOT_FOUND, "Feed play not found".to_string())),
        Err(e) => Err((StatusCode::INTERNAL_SERVER_ERROR, e.to_string())),
    }
}

#[derive(Deserialize)]
pub struct GetActorFeedQuery {
    #[serde(rename = "authorDID")]
    pub author_did: String,
    pub q: Option<String>,
    pub linked: Option<bool>,
    pub limit: Option<i32>,
    pub cursor: Option<String>,
}

pub async fn get_actor_feed(
    Extension(ctx): Extension<Context>,
    axum::extract::Query(query): axum::extract::Query<GetActorFeedQuery>,
) -> Result<impl IntoResponse, (StatusCode, String)> {
    let repo = &ctx.db;

    if query.author_did.is_empty() {
        return Err((StatusCode::BAD_REQUEST, "authorDID is required".to_string()));
    }

    match repo
        .get_actor_feed(
            &query.author_did,
            query.q.as_deref().map(str::trim).filter(|q| !q.is_empty()),
            query.linked,
            query.limit,
            query.cursor.as_deref(),
        )
        .await
    {
        Ok(page) => Ok(axum::Json(GetActorFeedOutput {
            extra_data: Default::default(),
            cursor: page.cursor.map(Into::into),
            plays: page.plays.into_static(),
        })),
        Err(e) => Err((StatusCode::INTERNAL_SERVER_ERROR, e.to_string())),
    }
}

/// The most accounts one getPlays call reads.
const MAX_IDENTITIES: usize = 25;

#[derive(Serialize)]
pub struct GetFeedPlaysResponse {
    plays: Vec<PlayView>,
}

pub async fn get_feed_plays(
    Extension(ctx): Extension<Context>,
    axum::extract::RawQuery(raw): axum::extract::RawQuery,
) -> Result<impl IntoResponse, (StatusCode, String)> {
    let repo = &ctx.db;
    let identities = &super::repeated_param(raw.as_deref(), "identities");

    if identities.is_empty() {
        return Err((
            StatusCode::BAD_REQUEST,
            "identities is required".to_string(),
        ));
    }
    if identities.len() > MAX_IDENTITIES {
        return Err((
            StatusCode::BAD_REQUEST,
            format!("at most {MAX_IDENTITIES} identities per request"),
        ));
    }

    match repo.get_feed_plays_for_profile(identities).await {
        Ok(plays) => Ok(axum::Json(GetFeedPlaysResponse {
            plays: plays.into_static(),
        })),
        Err(e) => Err((StatusCode::INTERNAL_SERVER_ERROR, e.to_string())),
    }
}
