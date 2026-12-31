//! The download link checker: asks each download's server whether its link still works,
//! without downloading anything.

use super::{Core, jobs};
use crate::model::{DownloadItem, ItemKind};
use futures_util::StreamExt;
use serde::Serialize;
use std::time::Duration;
use tm_engine::EngineError;

/// Links asked at once.
const AT_ONCE: usize = 4;

const ANSWER_WITHIN: Duration = Duration::from_secs(20);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum LinkState {
    /// The server has the file.
    Ok,
    /// The server has a file of another size: it changed since it was added.
    Changed,
    /// The server asks for a user name and password.
    Login,
    /// The server has nothing at this address any more.
    Gone,
    /// The server refuses: an expired link, or one only a browser may use.
    Refused,
    Failed,
    /// Asking would use the link up, or there is no link to ask.
    NotChecked,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LinkCheck {
    pub id: String,
    pub file_name: String,
    pub state: LinkState,
    pub size: Option<u64>,
    /// What went wrong, in words.
    pub message: String,
}

impl Core {
    /// Asks the servers of these downloads, a few at a time; the answers are in the given order.
    pub async fn check_links(&self, ids: &[String]) -> Vec<LinkCheck> {
        let items: Vec<DownloadItem> = ids.iter().filter_map(|id| self.item(id)).collect();
        futures_util::stream::iter(items.into_iter().map(|item| {
            let core = self.clone();
            async move { core.check_link(item).await }
        }))
        .buffered(AT_ONCE)
        .collect()
        .await
    }

    async fn check_link(&self, item: DownloadItem) -> LinkCheck {
        let mut check = LinkCheck {
            id: item.id.clone(),
            file_name: item.file_name.clone(),
            state: LinkState::NotChecked,
            size: None,
            message: String::new(),
        };
        let request = match item.kind {
            ItemKind::Http | ItemKind::Ftp | ItemKind::Hls | ItemKind::Dash => {
                jobs::build_request(&item, &self.settings()).ok()
            }
            // Video pages, torrents and received files aren't one link to ask.
            ItemKind::Video | ItemKind::Torrent | ItemKind::Received => None,
        };
        let Some(req) = request.filter(|r| !tm_engine::one_request_only(&r.url)) else {
            return check;
        };
        match tokio::time::timeout(ANSWER_WITHIN, self.0.engine.probe(&req)).await {
            Ok(Ok(found)) => {
                check.size = found.size.filter(|s| *s > 0);
                let changed =
                    matches!((check.size, item.size), (Some(now), Some(then)) if now != then);
                check.state = if changed {
                    LinkState::Changed
                } else {
                    LinkState::Ok
                };
            }
            Ok(Err(e)) => {
                check.state = match e {
                    EngineError::AuthRequired | EngineError::Http { status: 401 } => {
                        LinkState::Login
                    }
                    EngineError::Http { status: 404 | 410 } => LinkState::Gone,
                    EngineError::LinkExpired
                    | EngineError::BrowserCheck
                    | EngineError::WebPage
                    | EngineError::Http { status: 403 } => LinkState::Refused,
                    _ => LinkState::Failed,
                };
                check.message = e.user_message();
            }
            Err(_) => {
                check.state = LinkState::Failed;
                check.message = "The server did not answer in time".into();
            }
        }
        check
    }
}
