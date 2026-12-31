//! Site Grabber projects: run crawls, persist results, queue selected files.

use super::Core;
use super::capture::{NewItem, StartMode};
use super::jobs;
use crate::events::CoreEvent;
use crate::grabber::{self, CancelFlag, FoundFile, GrabberConfig, GrabberEvent};
use crate::model::{DownloadItem, GrabberProject, now_ms};
use anyhow::{Result, anyhow, bail};
use std::path::PathBuf;
use tokio::sync::mpsc;

impl Core {
    /// The projects as the UI shows them: without their stored passwords and cookies.
    pub fn grabber_projects(&self) -> Vec<GrabberProject> {
        let mut projects = self.0.db.grabber_projects().unwrap_or_default();
        let st = self.0.state.lock();
        for p in &mut projects {
            redact(p);
            // Left "running" by a run that ended with the app.
            if !st.grabbers.contains_key(&p.id) && p.results["running"] == true {
                p.results["running"] = false.into();
            }
        }
        projects
    }

    fn stored_grabber_project(&self, id: &str) -> Option<GrabberProject> {
        let projects = self.0.db.grabber_projects().unwrap_or_default();
        projects.into_iter().find(|p| p.id == id)
    }

    /// Create (or re-run) a project and start crawling. Events stream as `CoreEvent::Grabber`.
    pub fn start_grabber(
        &self,
        project_id: Option<String>,
        name: String,
        mut config: GrabberConfig,
    ) -> Result<GrabberProject> {
        let _rt = crate::rt::enter();
        let start = url::Url::parse(config.start_url.trim())
            .ok()
            .filter(|u| matches!(u.scheme(), "http" | "https"))
            .ok_or_else(|| anyhow!("Enter the address of a web page (http or https)"))?;
        if let Some(old) = project_id
            .as_deref()
            .and_then(|id| self.stored_grabber_project(id))
            .and_then(|p| serde_json::from_value::<GrabberConfig>(p.config).ok())
        {
            keep_secrets(&mut config, old);
        }
        let settings = self.settings();
        let network = jobs::web_network(&settings, start.as_str())?;
        let mut run = config.clone();
        run.max_pages = settings.grabber.max_pages.max(1);
        run.concurrency = settings.grabber.concurrent_requests.clamp(1, 16);
        if run.user_agent.is_empty() {
            run.user_agent = settings.connection.user_agent.clone();
        }
        if config.depth > 20 {
            bail!("A depth of at most 20");
        }
        let now = now_ms();
        let project = GrabberProject {
            id: project_id.unwrap_or_else(|| uuid::Uuid::new_v4().simple().to_string()),
            name: if name.trim().is_empty() {
                start.host_str().unwrap_or("Grabber project").to_string()
            } else {
                name
            },
            config: serde_json::to_value(&config)?,
            results: serde_json::json!({"files": [], "pages": 0, "running": true}),
            created_at: now,
            updated_at: now,
        };
        self.0.db.upsert_grabber_project(&project)?;
        let cancel = CancelFlag::default();
        if let Some(old) = self
            .0
            .state
            .lock()
            .grabbers
            .insert(project.id.clone(), cancel.clone())
        {
            old.cancel();
        }
        let (tx, mut rx) = mpsc::unbounded_channel();
        tokio::spawn(grabber::crawl(
            run.clone(),
            network.clone(),
            cancel.clone(),
            tx,
        ));
        let core = self.clone();
        let pid = project.id.clone();
        let mut stored = project.clone();
        tokio::spawn(async move {
            let mut files: Vec<FoundFile> = Vec::new();
            let mut pages = 0u32;
            let mut cancelled = false;
            // A newer run of the project, or its deletion, takes it over.
            let current = |core: &Core| {
                let st = core.0.state.lock();
                st.grabbers.get(&pid).is_some_and(|f| f.same(&cancel))
            };
            while let Some(event) = rx.recv().await {
                match &event {
                    GrabberEvent::FileFound { file } => files.push(file.clone()),
                    GrabberEvent::PageVisited { pages: p, .. } => pages = *p,
                    // Told to the UI once the results are saved.
                    GrabberEvent::Finished { cancelled: c, .. } => {
                        cancelled = *c;
                        break;
                    }
                    GrabberEvent::PageError { .. } => {}
                }
                if !current(&core) {
                    return;
                }
                core.emit(CoreEvent::Grabber {
                    project_id: pid.clone(),
                    event,
                });
            }
            if run.fetch_sizes
                && !files.is_empty()
                && let Ok(start) = url::Url::parse(run.start_url.trim())
            {
                files = grabber::fetch_sizes(
                    files,
                    &network,
                    &run.user_agent,
                    &run.cookies,
                    &start,
                    &cancel,
                )
                .await;
            }
            stored.results = serde_json::json!({"files": files, "pages": pages, "running": false});
            stored.updated_at = now_ms();
            {
                let mut st = core.0.state.lock();
                if !st.grabbers.get(&pid).is_some_and(|f| f.same(&cancel)) {
                    return;
                }
                if let Err(e) = core.0.db.upsert_grabber_project(&stored) {
                    tracing::error!("save grabber project: {e}");
                }
                st.grabbers.remove(&pid);
            }
            core.emit(CoreEvent::Grabber {
                project_id: pid.clone(),
                event: GrabberEvent::Finished {
                    pages,
                    files: files.len() as u32,
                    cancelled,
                },
            });
        });
        let mut shown = project;
        redact(&mut shown);
        Ok(shown)
    }

    pub fn stop_grabber(&self, project_id: &str) {
        if let Some(flag) = self.0.state.lock().grabbers.get(project_id) {
            flag.cancel();
        }
    }

    pub fn delete_grabber_project(&self, project_id: &str) -> Result<()> {
        if let Some(flag) = self.0.state.lock().grabbers.remove(project_id) {
            flag.cancel();
        }
        self.0.db.delete_grabber_project(project_id)?;
        Ok(())
    }

    /// Queue the selected files of a project.
    pub fn download_grabbed(
        &self,
        project_id: &str,
        urls: &[String],
        save_dir: Option<PathBuf>,
        keep_structure: bool,
        mode: StartMode,
    ) -> Result<Vec<DownloadItem>> {
        let project = self
            .stored_grabber_project(project_id)
            .ok_or_else(|| anyhow!("unknown grabber project"))?;
        let files: Vec<FoundFile> =
            serde_json::from_value(project.results["files"].clone()).unwrap_or_default();
        let config: GrabberConfig =
            serde_json::from_value(project.config.clone()).unwrap_or_default();
        let wanted: std::collections::HashSet<&String> = urls.iter().collect();
        let start = url::Url::parse(config.start_url.trim()).ok();
        let entries = files
            .into_iter()
            .filter(|f| wanted.contains(&f.url))
            .map(|f| {
                // Keep the site's cookie and HTTP auth on the site's own hosts.
                let with_credentials = match (&start, url::Url::parse(&f.url).ok()) {
                    (Some(s), Some(u)) => grabber::credentials_allowed(s, &u),
                    _ => false,
                };
                let auth = with_credentials
                    .then(|| config.login.as_ref().filter(|l| l.form_url.is_none()))
                    .flatten();
                // Mirror the site's folder structure below the chosen directory.
                let dir = save_dir.as_ref().map(|base| {
                    if !keep_structure {
                        return base.clone();
                    }
                    let mut d = base.clone();
                    if let Ok(u) = url::Url::parse(&f.url) {
                        // A host is a folder name like the path's parts: `[::1]` has a `:`.
                        if let Some(host) = u.host_str() {
                            d.push(super::sanitize_name(host));
                        }
                        let segments: Vec<&str> =
                            u.path_segments().map(|s| s.collect()).unwrap_or_default();
                        for seg in segments.iter().take(segments.len().saturating_sub(1)) {
                            d.push(super::sanitize_name(
                                &percent_encoding::percent_decode_str(seg).decode_utf8_lossy(),
                            ));
                        }
                    }
                    d
                });
                NewItem {
                    url: f.url,
                    file_name: Some(f.file_name),
                    save_dir: dir,
                    referer: Some(f.referer),
                    size: f.size,
                    cookies: (!config.cookies.is_empty() && with_credentials)
                        .then(|| config.cookies.clone()),
                    username: auth.map(|l| l.username.clone()),
                    password: auth.map(|l| l.password.clone()),
                    grabber_project: Some(project_id.to_string()),
                    conflict: Some(crate::settings::ConflictAction::Rename),
                    ..Default::default()
                }
            })
            .collect();
        self.add_items(entries, mode)
    }
}

/// Without the stored password and cookies, saying only whether there is a password.
fn redact(p: &mut GrabberProject) {
    let Some(config) = p.config.as_object_mut() else {
        return;
    };
    config.insert("cookies".into(), "".into());
    if let Some(login) = config.get_mut("login").and_then(|l| l.as_object_mut()) {
        let saved = login
            .get("password")
            .and_then(|v| v.as_str())
            .is_some_and(|v| !v.is_empty());
        login.insert("password".into(), "".into());
        login.insert("hasPassword".into(), saved.into());
    }
}

/// The UI sends back no password or cookies (it never got them): the stored ones are taken, but
/// only while they would go to the same site and login form.
fn keep_secrets(config: &mut GrabberConfig, old: GrabberConfig) {
    let site = |u: &str| url::Url::parse(u.trim()).ok().map(|u| u.origin());
    if site(&config.start_url) != site(&old.start_url) {
        return;
    }
    if config.cookies.is_empty() {
        config.cookies = old.cookies;
    }
    if let (Some(new), Some(old)) = (&mut config.login, old.login)
        && new.password.is_empty()
        && new.username == old.username
        && new.form_url == old.form_url
    {
        new.password = old.password;
    }
}
