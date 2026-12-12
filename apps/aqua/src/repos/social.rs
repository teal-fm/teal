use async_trait::async_trait;
use serde::Serialize;
use serde_json::Value;
use types::fm_teal::actor::MiniProfileView;

use super::{
    listening::{ListeningRepo, ReactionSummary, mini_profiles, parse_mbid},
    mini_profile,
    pg::PgDataSource,
    time_to_chrono_utc, utc_to_atrium_datetime,
};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SocialPostView {
    pub uri: String,
    pub cid: String,
    pub author_did: String,
    pub reposted_by: Option<String>,
    pub author: Option<MiniProfileView>,
    pub text: String,
    pub track: Value,
    pub reply_root_uri: Option<String>,
    pub reply_root_cid: Option<String>,
    pub reply_parent_uri: Option<String>,
    pub reply_parent_cid: Option<String>,
    pub facets: Option<Value>,
    pub langs: Option<Vec<String>>,
    pub tags: Option<Vec<String>>,
    pub created_at: jacquard_common::types::string::Datetime,
    pub like_count: i32,
    pub repost_count: i32,
    pub reply_count: i32,
    pub viewer_like: Option<String>,
    pub viewer_repost: Option<String>,
    pub reactions: Vec<ReactionSummary>,
    pub listen_context: Option<ListenContext>,
}

/// How the viewer's circle has been listening to a post's recording.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ListenContext {
    pub circle_listener_count: i32,
    pub circle_sample: Vec<MiniProfileView>,
    pub author_play_count: i32,
    pub viewer_play_count: i32,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SocialActorActionView {
    pub uri: String,
    pub cid: String,
    pub actor_did: String,
    pub actor: Option<MiniProfileView>,
    pub created_at: jacquard_common::types::string::Datetime,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SocialPlaylistView {
    pub uri: String,
    pub cid: String,
    pub author_did: String,
    pub author: Option<MiniProfileView>,
    pub name: String,
    pub description: Option<String>,
    pub description_facets: Option<Value>,
    pub authors: Vec<String>,
    pub cover_cid: Option<String>,
    pub created_at: jacquard_common::types::string::Datetime,
    pub item_count: i32,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SocialPlaylistItemView {
    pub uri: String,
    pub cid: String,
    pub author_did: String,
    pub track: Value,
    pub order: Option<i32>,
    pub created_at: jacquard_common::types::string::Datetime,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SocialBadgeView {
    pub uri: String,
    pub cid: String,
    pub name: String,
    pub description: String,
    pub description_facets: Option<Value>,
    pub image_cid: String,
    pub creator: String,
    pub badge_type: String,
    pub created_at: jacquard_common::types::string::Datetime,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SocialBadgeAssignmentView {
    pub uri: String,
    pub cid: String,
    pub badge: SocialBadgeView,
    pub assignee: String,
    pub assigner: String,
    pub created_at: jacquard_common::types::string::Datetime,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SocialNotificationView {
    pub id: i64,
    pub actor_did: String,
    pub actor: Option<MiniProfileView>,
    pub reason: String,
    pub record_uri: String,
    pub subject_uri: Option<String>,
    pub created_at: jacquard_common::types::string::Datetime,
}

pub struct Page<T> {
    pub items: Vec<T>,
    pub cursor: Option<String>,
}

#[derive(sqlx::FromRow)]
struct PostRow {
    reposted_by: Option<String>,
    uri: String,
    cid: String,
    did: String,
    text: String,
    track: Value,
    reply_root_uri: Option<String>,
    reply_root_cid: Option<String>,
    reply_parent_uri: Option<String>,
    reply_parent_cid: Option<String>,
    facets: Option<Value>,
    langs: Option<Vec<String>>,
    tags: Option<Vec<String>>,
    created_at: time::OffsetDateTime,
    profile_did: Option<String>,
    profile_handle: Option<String>,
    profile_display_name: Option<String>,
    profile_avatar: Option<String>,
    like_count: i32,
    repost_count: i32,
    reply_count: i32,
    viewer_like: Option<String>,
    viewer_repost: Option<String>,
}

fn normalize_limit(limit: Option<i32>) -> i64 {
    limit.unwrap_or(50).clamp(1, 100) as i64
}

fn decode_offset(cursor: Option<&str>) -> anyhow::Result<i64> {
    crate::repos::stats::decode_offset_cursor(cursor)
}

fn encode_offset(offset: i64) -> anyhow::Result<String> {
    crate::repos::stats::encode_offset_cursor(offset)
}

fn page_cursor<T>(rows: &[T], limit: i64, offset: i64) -> anyhow::Result<Option<String>> {
    if rows.len() > limit as usize {
        Ok(Some(encode_offset(offset + limit)?))
    } else {
        Ok(None)
    }
}

fn dt(value: time::OffsetDateTime) -> jacquard_common::types::string::Datetime {
    utc_to_atrium_datetime(time_to_chrono_utc(value))
}

#[derive(Default)]
pub struct MusicFilter {
    pub kind: Option<String>,
    pub mbid: Option<String>,
    pub name: Option<String>,
    pub artist: Option<String>,
}

enum PostSelection<'a> {
    Feed {
        actor: Option<&'a str>,
        music: MusicFilter,
    },
    Single(&'a str),
    Replies(&'a str),
}

#[async_trait]
pub trait SocialRepo {
    async fn get_social_feed(
        &self,
        limit: Option<i32>,
        cursor: Option<&str>,
        viewer: Option<&str>,
        actor: Option<&str>,
        music: MusicFilter,
    ) -> anyhow::Result<Page<SocialPostView>>;
    async fn get_post(
        &self,
        uri: &str,
        viewer: Option<&str>,
    ) -> anyhow::Result<Option<SocialPostView>>;
    async fn get_post_replies(
        &self,
        uri: &str,
        limit: Option<i32>,
        cursor: Option<&str>,
        viewer: Option<&str>,
    ) -> anyhow::Result<Page<SocialPostView>>;
    async fn get_post_likes(
        &self,
        uri: &str,
        limit: Option<i32>,
        cursor: Option<&str>,
    ) -> anyhow::Result<Page<SocialActorActionView>>;
    async fn get_post_reposts(
        &self,
        uri: &str,
        limit: Option<i32>,
        cursor: Option<&str>,
    ) -> anyhow::Result<Page<SocialActorActionView>>;
    async fn get_actor_playlists(
        &self,
        actor: &str,
        limit: Option<i32>,
        cursor: Option<&str>,
    ) -> anyhow::Result<Page<SocialPlaylistView>>;
    async fn get_playlist(
        &self,
        uri: &str,
        limit: Option<i32>,
        cursor: Option<&str>,
    ) -> anyhow::Result<Option<(SocialPlaylistView, Page<SocialPlaylistItemView>)>>;
    async fn get_badge_catalog(
        &self,
        limit: Option<i32>,
        cursor: Option<&str>,
    ) -> anyhow::Result<Page<SocialBadgeView>>;
    async fn get_actor_badges(
        &self,
        actor: &str,
        limit: Option<i32>,
        cursor: Option<&str>,
    ) -> anyhow::Result<Page<SocialBadgeAssignmentView>>;
    async fn get_notifications(
        &self,
        actor: &str,
        limit: Option<i32>,
        cursor: Option<&str>,
    ) -> anyhow::Result<Page<SocialNotificationView>>;
}

#[async_trait]
impl SocialRepo for PgDataSource {
    async fn get_social_feed(
        &self,
        limit: Option<i32>,
        cursor: Option<&str>,
        viewer: Option<&str>,
        actor: Option<&str>,
        music: MusicFilter,
    ) -> anyhow::Result<Page<SocialPostView>> {
        let limit = normalize_limit(limit);
        let offset = decode_offset(cursor)?;
        let actor_did = match actor {
            Some(actor) => Some(resolve_actor_to_did(self, actor).await?),
            None => None,
        };
        let rows = fetch_posts(
            self,
            PostSelection::Feed {
                actor: actor_did.as_deref(),
                music,
            },
            limit,
            offset,
            viewer,
        )
        .await?;
        let cursor = page_cursor(&rows, limit, offset)?;
        let mut items: Vec<SocialPostView> = rows.into_iter().take(limit as usize).collect();
        enrich_posts(self, &mut items, viewer).await?;
        Ok(Page { items, cursor })
    }

    async fn get_post(
        &self,
        uri: &str,
        viewer: Option<&str>,
    ) -> anyhow::Result<Option<SocialPostView>> {
        let rows = fetch_posts(self, PostSelection::Single(uri), 1, 0, viewer).await?;
        let mut items: Vec<SocialPostView> = rows.into_iter().take(1).collect();
        enrich_posts(self, &mut items, viewer).await?;
        Ok(items.into_iter().next())
    }

    async fn get_post_replies(
        &self,
        uri: &str,
        limit: Option<i32>,
        cursor: Option<&str>,
        viewer: Option<&str>,
    ) -> anyhow::Result<Page<SocialPostView>> {
        let limit = normalize_limit(limit);
        let offset = decode_offset(cursor)?;
        let rows = fetch_posts(self, PostSelection::Replies(uri), limit, offset, viewer).await?;
        let cursor = page_cursor(&rows, limit, offset)?;
        let mut items: Vec<SocialPostView> = rows.into_iter().take(limit as usize).collect();
        enrich_posts(self, &mut items, viewer).await?;
        Ok(Page { items, cursor })
    }

    async fn get_post_likes(
        &self,
        uri: &str,
        limit: Option<i32>,
        cursor: Option<&str>,
    ) -> anyhow::Result<Page<SocialActorActionView>> {
        fetch_actions(self, "social_likes", uri, limit, cursor).await
    }

    async fn get_post_reposts(
        &self,
        uri: &str,
        limit: Option<i32>,
        cursor: Option<&str>,
    ) -> anyhow::Result<Page<SocialActorActionView>> {
        fetch_actions(self, "social_reposts", uri, limit, cursor).await
    }

    async fn get_actor_playlists(
        &self,
        actor: &str,
        limit: Option<i32>,
        cursor: Option<&str>,
    ) -> anyhow::Result<Page<SocialPlaylistView>> {
        let limit = normalize_limit(limit);
        let offset = decode_offset(cursor)?;
        let did = resolve_actor_to_did(self, actor).await?;
        let rows = fetch_playlists(
            self,
            "WHERE p.did = $3 OR $3 = ANY(p.authors) ORDER BY p.created_at DESC LIMIT $1 OFFSET $2",
            limit,
            offset,
            Some(&did),
        )
        .await?;
        let cursor = page_cursor(&rows, limit, offset)?;
        Ok(Page {
            items: rows.into_iter().take(limit as usize).collect(),
            cursor,
        })
    }

    async fn get_playlist(
        &self,
        uri: &str,
        limit: Option<i32>,
        cursor: Option<&str>,
    ) -> anyhow::Result<Option<(SocialPlaylistView, Page<SocialPlaylistItemView>)>> {
        let playlist = fetch_playlists(self, "WHERE p.uri = $3 LIMIT 1", 1, 0, Some(uri))
            .await?
            .into_iter()
            .next();
        let Some(playlist) = playlist else {
            return Ok(None);
        };

        let limit = normalize_limit(limit);
        let offset = decode_offset(cursor)?;
        let rows = sqlx::query_as::<
            _,
            (
                String,
                String,
                String,
                Value,
                Option<i32>,
                time::OffsetDateTime,
            ),
        >(
            r#"
                -- Anyone can publish an item that points at any playlist, so only
                -- items by the playlist's owner or a current collaborator count.
                SELECT i.uri, i.cid, i.did, i.track, i.item_order, i.created_at
                FROM social_playlist_items i
                JOIN social_playlists p ON p.uri = i.playlist_uri
                WHERE i.playlist_uri = $1
                  AND (i.did = p.did OR i.did = ANY(p.authors))
                ORDER BY i.item_order ASC NULLS LAST, i.created_at ASC
                LIMIT $2 OFFSET $3
            "#,
        )
        .bind(uri)
        .bind(limit + 1)
        .bind(offset)
        .fetch_all(&self.db)
        .await?;
        let cursor = page_cursor(&rows, limit, offset)?;
        let items = rows
            .into_iter()
            .take(limit as usize)
            .map(|row| SocialPlaylistItemView {
                uri: row.0,
                cid: row.1,
                author_did: row.2,
                track: row.3,
                order: row.4,
                created_at: dt(row.5),
            })
            .collect();

        Ok(Some((playlist, Page { items, cursor })))
    }

    async fn get_badge_catalog(
        &self,
        limit: Option<i32>,
        cursor: Option<&str>,
    ) -> anyhow::Result<Page<SocialBadgeView>> {
        let limit = normalize_limit(limit);
        let offset = decode_offset(cursor)?;
        let rows = fetch_badges(
            self,
            "WHERE $3::text IS NULL ORDER BY b.created_at DESC LIMIT $1 OFFSET $2",
            limit,
            offset,
            None,
        )
        .await?;
        let cursor = page_cursor(&rows, limit, offset)?;
        Ok(Page {
            items: rows.into_iter().take(limit as usize).collect(),
            cursor,
        })
    }

    async fn get_actor_badges(
        &self,
        actor: &str,
        limit: Option<i32>,
        cursor: Option<&str>,
    ) -> anyhow::Result<Page<SocialBadgeAssignmentView>> {
        let did = resolve_actor_to_did(self, actor).await?;
        let limit = normalize_limit(limit);
        let offset = decode_offset(cursor)?;
        let rows = sqlx::query_as::<
            _,
            (
                String,
                String,
                String,
                String,
                String,
                String,
                String,
                String,
                Option<Value>,
                String,
                String,
                String,
                time::OffsetDateTime,
                time::OffsetDateTime,
            ),
        >(
            r#"
                SELECT
                    a.uri, a.cid, a.assignee, a.assigner,
                    b.uri, b.cid, b.name, b.description, b.description_facets,
                    b.image_cid, b.creator, b.badge_type, b.created_at, a.created_at
                FROM social_badge_assignments a
                INNER JOIN social_badges b ON a.badge_uri = b.uri
                WHERE a.assignee = $1
                ORDER BY a.created_at DESC
                LIMIT $2 OFFSET $3
            "#,
        )
        .bind(did)
        .bind(limit + 1)
        .bind(offset)
        .fetch_all(&self.db)
        .await?;
        let cursor = page_cursor(&rows, limit, offset)?;
        let items = rows
            .into_iter()
            .take(limit as usize)
            .map(|row| SocialBadgeAssignmentView {
                uri: row.0,
                cid: row.1,
                assignee: row.2,
                assigner: row.3,
                badge: SocialBadgeView {
                    uri: row.4,
                    cid: row.5,
                    name: row.6,
                    description: row.7,
                    description_facets: row.8,
                    image_cid: row.9,
                    creator: row.10,
                    badge_type: row.11,
                    created_at: dt(row.12),
                },
                created_at: dt(row.13),
            })
            .collect();
        Ok(Page { items, cursor })
    }

    async fn get_notifications(
        &self,
        actor: &str,
        limit: Option<i32>,
        cursor: Option<&str>,
    ) -> anyhow::Result<Page<SocialNotificationView>> {
        let did = resolve_actor_to_did(self, actor).await?;
        let limit = normalize_limit(limit);
        let offset = decode_offset(cursor)?;
        let rows = sqlx::query_as::<
            _,
            (
                i64,
                String,
                String,
                String,
                Option<String>,
                time::OffsetDateTime,
                Option<String>,
                Option<String>,
                Option<String>,
                Option<String>,
            ),
        >(
            r#"
                SELECT
                    n.id, n.actor_did, n.reason, n.record_uri, n.subject_uri, n.created_at,
                    p.did, p.handle, p.display_name, p.avatar
                FROM social_notifications n
                LEFT JOIN profiles p ON n.actor_did = p.did
                WHERE n.recipient_did = $1
                ORDER BY n.created_at DESC, n.id DESC
                LIMIT $2 OFFSET $3
            "#,
        )
        .bind(did)
        .bind(limit + 1)
        .bind(offset)
        .fetch_all(&self.db)
        .await?;
        let cursor = page_cursor(&rows, limit, offset)?;
        let items = rows
            .into_iter()
            .take(limit as usize)
            .map(|row| SocialNotificationView {
                id: row.0,
                actor_did: row.1,
                actor: mini_profile(row.6, row.7, row.8, row.9),
                reason: row.2,
                record_uri: row.3,
                subject_uri: row.4,
                created_at: dt(row.5),
            })
            .collect();
        Ok(Page { items, cursor })
    }
}

async fn fetch_posts(
    repo: &PgDataSource,
    selection: PostSelection<'_>,
    limit: i64,
    offset: i64,
    viewer: Option<&str>,
) -> anyhow::Result<Vec<SocialPostView>> {
    let (mode, uri, actor, music) = match selection {
        PostSelection::Feed { actor, music } => ("feed", None, actor, music),
        PostSelection::Single(uri) => ("post", Some(uri), None, MusicFilter::default()),
        PostSelection::Replies(uri) => ("replies", Some(uri), None, MusicFilter::default()),
    };
    // Only feed pages include reposts. Collapse them by subject so a popular
    // song still has one conversation, attributed to the most recent sharer.
    let rows = sqlx::query_as!(PostRow,
        r#"
            SELECT
                share.did AS "reposted_by?",
                p.uri, p.cid, p.did, p.text, p.track, p.reply_root_uri, p.reply_parent_uri,
                p.reply_root_cid, p.reply_parent_cid, p.facets, p.langs, p.tags, p.created_at,
                profile.did AS "profile_did?",
                profile.handle AS profile_handle,
                profile.display_name AS profile_display_name,
                profile.avatar AS profile_avatar,
                COALESCE(c.like_count, 0) AS "like_count!",
                COALESCE(c.repost_count, 0) AS "repost_count!",
                COALESCE(c.reply_count, 0) AS "reply_count!",
                (
                    SELECT l.uri
                    FROM social_likes l
                    WHERE l.subject_uri = p.uri AND l.did = $4
                    LIMIT 1
                ) AS viewer_like,
                (
                    SELECT r.uri
                    FROM social_reposts r
                    WHERE r.subject_uri = p.uri AND r.did = $4
                    LIMIT 1
                ) AS viewer_repost
            FROM social_posts p
            LEFT JOIN profiles profile ON p.did = profile.did
            LEFT JOIN social_subject_counts c ON p.uri = c.subject_uri
            LEFT JOIN LATERAL (
                SELECT r.did, r.created_at FROM social_reposts r
                WHERE $6 = 'feed' AND $7::text IS NULL AND r.subject_uri = p.uri
                  AND ($5::text IS NULL OR r.did = $5)
                ORDER BY r.created_at DESC, r.uri DESC LIMIT 1
            ) share ON true
            CROSS JOIN LATERAL (
                SELECT coalesce(nullif(p.track->>'recordingMbId',''),nullif(p.track->>'trackMbId','')) AS recording
            ) identity
            CROSS JOIN LATERAL (
                SELECT EXISTS (
                    SELECT 1 FROM jsonb_array_elements(
                        CASE WHEN jsonb_typeof(p.track->'artists') = 'array' AND p.track->'artists' <> '[]'::jsonb
                             THEN p.track->'artists'
                             WHEN jsonb_typeof(p.track->'artistNames') = 'array' THEN p.track->'artistNames'
                             ELSE '[]'::jsonb END
                    ) WITH ORDINALITY AS credits(value, n)
                    CROSS JOIN LATERAL (SELECT
                        coalesce(value->>'artistName',value->>'name',value #>> '{}') AS artist_name,
                        coalesce(value->>'artistMbId',value->>'mbid',
                            CASE WHEN jsonb_typeof(value)='string' THEN p.track->'artistMbIds'->>(n::int-1) END) AS artist_id
                    ) details
                    WHERE CASE WHEN $7 = 'artist' AND $8::text IS NOT NULL AND nullif(artist_id,'') IS NOT NULL
                         THEN replace(lower(artist_id),'mbid:','') = $8
                         ELSE lower(artist_name) = lower(CASE WHEN $7 = 'artist' THEN $9::text ELSE $10::text END) END
                ) AS matches
            ) credit
            WHERE CASE $6
                WHEN 'post' THEN p.uri = $3
                WHEN 'replies' THEN p.reply_parent_uri = $3
                ELSE p.reply_parent_uri IS NULL AND ($5 IS NULL OR p.did = $5 OR share.did IS NOT NULL)
            END
            AND ($7 IS NULL OR (
                CASE $7
                  WHEN 'album' THEN
                    CASE WHEN $8::text IS NOT NULL AND nullif(p.track->>'releaseMbId','') IS NOT NULL
                      THEN replace(lower(p.track->>'releaseMbId'),'mbid:','') = $8
                      ELSE lower(p.track->>'releaseName') = lower($9) AND credit.matches END
                  WHEN 'track' THEN
                    CASE WHEN $8 IS NOT NULL AND identity.recording IS NOT NULL
                      THEN replace(lower(identity.recording),'mbid:','') = $8
                      ELSE lower(p.track->>'trackName') = lower($9) AND credit.matches END
                  ELSE credit.matches
                END
            ))
            ORDER BY CASE WHEN $6 = 'replies' THEN p.created_at END ASC,
                     greatest(p.created_at, share.created_at) DESC, p.uri DESC
            LIMIT $1 OFFSET $2
        "#,
        limit+1, offset, uri, viewer, actor, mode, music.kind, music.mbid, music.name, music.artist
    )
        .fetch_all(&repo.db)
        .await?;

    Ok(rows
        .into_iter()
        .map(|row| SocialPostView {
            uri: row.uri,
            cid: row.cid,
            author_did: row.did,
            reposted_by: row.reposted_by,
            text: row.text,
            track: row.track,
            reply_root_uri: row.reply_root_uri,
            reply_root_cid: row.reply_root_cid,
            reply_parent_uri: row.reply_parent_uri,
            reply_parent_cid: row.reply_parent_cid,
            facets: row.facets,
            langs: row.langs,
            tags: row.tags,
            created_at: dt(row.created_at),
            author: mini_profile(
                row.profile_did,
                row.profile_handle,
                row.profile_display_name,
                row.profile_avatar,
            ),
            like_count: row.like_count,
            repost_count: row.repost_count,
            reply_count: row.reply_count,
            viewer_like: row.viewer_like,
            viewer_repost: row.viewer_repost,
            reactions: Vec::new(),
            listen_context: None,
        })
        .collect())
}

/// Attach reaction summaries to every post and, for a signed-in viewer, how their circle
/// has been listening to each post's recording in the last 24 hours.
async fn enrich_posts(
    repo: &PgDataSource,
    posts: &mut [SocialPostView],
    viewer: Option<&str>,
) -> anyhow::Result<()> {
    if posts.is_empty() {
        return Ok(());
    }
    let uris: Vec<String> = posts.iter().map(|p| p.uri.clone()).collect();
    let mut reactions = repo.reaction_summaries(&uris, viewer).await?;
    for post in posts.iter_mut() {
        post.reactions = reactions.remove(&post.uri).unwrap_or_default();
    }

    let Some(viewer) = viewer else {
        return Ok(());
    };
    let recordings: Vec<Option<uuid::Uuid>> = posts
        .iter()
        .map(|p| parse_mbid(p.track.get("recordingMbId").and_then(Value::as_str)))
        .collect();
    if recordings.iter().all(Option::is_none) {
        return Ok(());
    }
    let authors: Vec<String> = posts.iter().map(|p| p.author_did.clone()).collect();
    let rows = sqlx::query_as::<_, (i64, i64, Vec<String>, i64, i64)>(
        r#"
            SELECT
                x.idx,
                (
                    SELECT COUNT(DISTINCT p.did) FROM plays p
                    JOIN social_follows f ON f.subject_did = p.did AND f.did = $1
                    WHERE p.recording_mbid = x.rec AND p.played_time >= NOW() - INTERVAL '24 hours'
                ),
                ARRAY(
                    SELECT DISTINCT p.did FROM plays p
                    JOIN social_follows f ON f.subject_did = p.did AND f.did = $1
                    WHERE p.recording_mbid = x.rec AND p.played_time >= NOW() - INTERVAL '24 hours'
                    LIMIT 3
                ),
                (SELECT COUNT(*) FROM plays p WHERE p.did = x.author AND p.recording_mbid = x.rec),
                (SELECT COUNT(*) FROM plays p WHERE p.did = $1 AND p.recording_mbid = x.rec)
            FROM unnest($2::uuid[], $3::text[]) WITH ORDINALITY AS x(rec, author, idx)
            WHERE x.rec IS NOT NULL
        "#,
    )
    .bind(viewer)
    .bind(&recordings)
    .bind(&authors)
    .fetch_all(&repo.db)
    .await?;

    let sample_dids: Vec<String> = rows.iter().flat_map(|r| r.2.clone()).collect();
    let profiles = mini_profiles(repo, &sample_dids).await?;
    for (idx, circle, sample, author_plays, viewer_plays) in rows {
        if let Some(post) = posts.get_mut(idx as usize - 1) {
            post.listen_context = Some(ListenContext {
                circle_listener_count: circle as i32,
                circle_sample: sample
                    .iter()
                    .filter_map(|did| profiles.get(did).cloned())
                    .collect(),
                author_play_count: author_plays as i32,
                viewer_play_count: viewer_plays as i32,
            });
        }
    }
    Ok(())
}

async fn fetch_actions(
    repo: &PgDataSource,
    table: &str,
    uri: &str,
    limit: Option<i32>,
    cursor: Option<&str>,
) -> anyhow::Result<Page<SocialActorActionView>> {
    let limit = normalize_limit(limit);
    let offset = decode_offset(cursor)?;
    let sql = format!(
        r#"
            SELECT a.uri, a.cid, a.did, a.created_at, p.did, p.handle, p.display_name, p.avatar
            FROM {table} a
            LEFT JOIN profiles p ON a.did = p.did
            WHERE a.subject_uri = $1
            ORDER BY a.created_at DESC
            LIMIT $2 OFFSET $3
        "#
    );
    let rows = sqlx::query_as::<
        _,
        (
            String,
            String,
            String,
            time::OffsetDateTime,
            Option<String>,
            Option<String>,
            Option<String>,
            Option<String>,
        ),
    >(&sql)
    .bind(uri)
    .bind(limit + 1)
    .bind(offset)
    .fetch_all(&repo.db)
    .await?;
    let cursor = page_cursor(&rows, limit, offset)?;
    let items = rows
        .into_iter()
        .take(limit as usize)
        .map(|row| SocialActorActionView {
            uri: row.0,
            cid: row.1,
            actor_did: row.2,
            created_at: dt(row.3),
            actor: mini_profile(row.4, row.5, row.6, row.7),
        })
        .collect();
    Ok(Page { items, cursor })
}

async fn fetch_playlists(
    repo: &PgDataSource,
    clause: &str,
    limit: i64,
    offset: i64,
    did_or_uri: Option<&str>,
) -> anyhow::Result<Vec<SocialPlaylistView>> {
    let sql = format!(
        r#"
            SELECT
                p.uri, p.cid, p.did, p.name, p.description, p.description_facets,
                p.authors, p.cover_cid, p.created_at,
                profile.did, profile.handle, profile.display_name, profile.avatar,
                (
                    SELECT COUNT(*)::INTEGER
                    FROM social_playlist_items i
                    WHERE i.playlist_uri = p.uri
                      AND (i.did = p.did OR i.did = ANY(p.authors))
                )
            FROM social_playlists p
            LEFT JOIN profiles profile ON p.did = profile.did
            {clause}
        "#
    );
    let rows = sqlx::query_as::<
        _,
        (
            String,
            String,
            String,
            String,
            Option<String>,
            Option<Value>,
            Vec<String>,
            Option<String>,
            time::OffsetDateTime,
            Option<String>,
            Option<String>,
            Option<String>,
            Option<String>,
            i32,
        ),
    >(&sql)
    .bind(limit + 1)
    .bind(offset)
    .bind(did_or_uri)
    .fetch_all(&repo.db)
    .await?;
    Ok(rows
        .into_iter()
        .map(|row| SocialPlaylistView {
            uri: row.0,
            cid: row.1,
            author_did: row.2,
            name: row.3,
            description: row.4,
            description_facets: row.5,
            authors: row.6,
            cover_cid: row.7,
            created_at: dt(row.8),
            author: mini_profile(row.9, row.10, row.11, row.12),
            item_count: row.13,
        })
        .collect())
}

async fn fetch_badges(
    repo: &PgDataSource,
    clause: &str,
    limit: i64,
    offset: i64,
    uri: Option<&str>,
) -> anyhow::Result<Vec<SocialBadgeView>> {
    let sql = format!(
        r#"
            SELECT
                b.uri, b.cid, b.name, b.description, b.description_facets,
                b.image_cid, b.creator, b.badge_type, b.created_at
            FROM social_badges b
            {clause}
        "#
    );
    let rows = sqlx::query_as::<
        _,
        (
            String,
            String,
            String,
            String,
            Option<Value>,
            String,
            String,
            String,
            time::OffsetDateTime,
        ),
    >(&sql)
    .bind(limit + 1)
    .bind(offset)
    .bind(uri)
    .fetch_all(&repo.db)
    .await?;
    Ok(rows
        .into_iter()
        .map(|row| SocialBadgeView {
            uri: row.0,
            cid: row.1,
            name: row.2,
            description: row.3,
            description_facets: row.4,
            image_cid: row.5,
            creator: row.6,
            badge_type: row.7,
            created_at: dt(row.8),
        })
        .collect())
}

pub(crate) async fn resolve_actor_to_did(
    repo: &PgDataSource,
    actor: &str,
) -> anyhow::Result<String> {
    if actor.starts_with("did:") {
        return Ok(actor.to_string());
    }

    if let Some(row) = sqlx::query_as::<_, (String,)>(
        "SELECT did FROM profiles WHERE LOWER(handle) = LOWER($1) LIMIT 1",
    )
    .bind(actor.trim_start_matches("at://"))
    .fetch_optional(&repo.db)
    .await?
    {
        return Ok(row.0);
    }

    anyhow::bail!("unknown indexed actor: {actor}")
}

#[cfg(test)]
mod tests {
    use super::normalize_limit;

    #[test]
    fn social_limits_are_bounded() {
        assert_eq!(normalize_limit(None), 50);
        assert_eq!(normalize_limit(Some(0)), 1);
        assert_eq!(normalize_limit(Some(250)), 100);
    }

    #[tokio::test]
    #[ignore = "requires DATABASE_URL pointing at migrated Postgres"]
    async fn filters_music_before_paging_and_attributes_reposts() -> anyhow::Result<()> {
        use super::{MusicFilter, PgDataSource, SocialRepo};
        use serde_json::json;
        use sqlx::{Postgres, QueryBuilder, postgres::PgPoolOptions};

        // A private connection shadows the two public tables for the duration of the test.
        let pool = PgPoolOptions::new()
            .max_connections(1)
            .connect(&std::env::var("DATABASE_URL")?)
            .await?;
        let repo = PgDataSource::new(pool.clone());
        for table in ["social_posts", "social_reposts"] {
            QueryBuilder::<Postgres>::new(format!(
                "CREATE TEMP TABLE {table} (LIKE public.{table} INCLUDING DEFAULTS)"
            ))
            .build()
            .execute(&pool)
            .await?;
        }
        let artist = "11111111-1111-1111-1111-111111111111";
        let recording = "22222222-2222-2222-2222-222222222222";
        let release = "33333333-3333-3333-3333-333333333333";
        let tracks = [
            json!({"trackName":"One", "recordingMbId":format!("mbid:{recording}"),
                "releaseMbId":release,"artists":[{"artistName":"Alias","artistMbId":artist}]}),
            json!({"trackName":"One","artistNames":["Band"],"releaseName":"Album"}),
            json!({"trackName":"One","artistNames":["Other band"],"releaseName":"Album"}),
            json!({"trackName":"One","recordingMbId":release, "releaseMbId":recording,
                "artists":[{"artistName":"Band","artistMbId":release}], "releaseName":"Album"}),
        ];
        let mut insert = QueryBuilder::<Postgres>::new(
            "INSERT INTO social_posts (uri, did, rkey, cid, text, track, created_at, record) ",
        );
        insert.push_values(tracks.iter().enumerate(), |mut b, (i, track)| {
            b.push_bind(format!("post-{i}"))
                .push_bind("did:plc:writer")
                .push_bind(i.to_string())
                .push_bind("cid")
                .push_bind("text")
                .push_bind(track)
                .push("now()")
                .push("'{}'");
        });
        insert.build().execute(&pool).await?;
        QueryBuilder::<Postgres>::new(
            "INSERT INTO social_reposts (uri,did,rkey,cid,subject_uri,subject_cid,created_at,record)
             VALUES ('share','did:plc:fan','1','cid','post-0','cid',now(),'{}')"
        ).build().execute(&pool).await?;

        for (kind, id, name) in [
            ("artist", artist, "Band"),
            ("track", recording, "One"),
            ("album", release, "Album"),
        ] {
            let filter = || MusicFilter {
                kind: Some(kind.into()),
                mbid: Some(id.into()),
                name: Some(name.into()),
                artist: Some("Band".into()),
            };
            let page = repo
                .get_social_feed(Some(1), None, None, None, filter())
                .await?;
            assert_eq!(page.items[0].uri, "post-1");
            let cursor = page.cursor.as_deref().expect("second page");
            let next = repo
                .get_social_feed(Some(1), Some(cursor), None, None, filter())
                .await?;
            assert_eq!(next.items[0].uri, "post-0");
            assert!(next.cursor.is_none());
        }
        let page = repo
            .get_social_feed(
                None,
                None,
                None,
                Some("did:plc:fan"),
                MusicFilter::default(),
            )
            .await?;
        assert_eq!(page.items.len(), 1);
        assert_eq!(page.items[0].reposted_by.as_deref(), Some("did:plc:fan"));
        assert_eq!(page.items[0].author_did, "did:plc:writer");
        Ok(())
    }
}
