// "Download video": quality, format and options for a video page or a playlist.

import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { given, locale, t } from "../i18n/index.ts";
import { api, onCoreEvent, pickFolder } from "../lib/api.ts";
import { formatBytes } from "../lib/format.ts";
import { useStore } from "../lib/store.ts";
import type {
  Conflict,
  StartMode,
  ToolProgress,
  VideoChoice,
  VideoProbe,
  VideoRequest,
  VideoSettings,
} from "../lib/types.ts";
import {
  PLAYLIST_CHOICES,
  defaultVideo,
  formatClock,
  parseTime,
  splitChoices,
  splitLangs,
} from "../lib/video.ts";
import { Already, Check, Field } from "./common.tsx";

const close = () => void api.closeWindow();

const TOOL_NAMES: Record<string, string> = { ytdlp: "yt-dlp", deno: "Deno", ffmpeg: "ffmpeg", ffprobe: "ffprobe" };

export function VideoWindow({ id }: { id: string }) {
  const settings = useStore((s) => s.settings);
  const [request, setRequest] = useState<VideoRequest | null>(null);
  const [probe, setProbe] = useState<VideoProbe | null>(null);
  const [error, setError] = useState("");
  const [tool, setTool] = useState<ToolProgress | null>(null);
  const [already, setAlready] = useState<string | null>(null);
  /** The playlist's videos that are in the list. */
  const [listed, setListed] = useState<ReadonlySet<string>>(new Set());
  const cancel = () => void api.cancelVideo(id).then(close);

  const load = async () => {
    setError("");
    setTool(null);
    const found = await api.getVideo(id);
    if (!found) return close();
    setRequest(found);
    void api.alreadyListed([found.pageUrl]).then(([there]) => setAlready(there ?? null));
    try {
      const read = await api.probeVideo(found.pageUrl);
      if (read.kind === "playlist") {
        const urls = read.entries.map((e) => e.url);
        const there = await api.alreadyListed(urls);
        setListed(new Set(urls.filter((_, i) => there[i])));
      }
      setProbe(read);
    } catch (e) {
      setError(String(e));
    }
  };

  useEffect(() => {
    const listening = onCoreEvent((e) => e.type === "toolsProgress" && setTool(e.payload.done ? null : e.payload));
    const key = (e: KeyboardEvent) => e.key === "Escape" && cancel();
    window.addEventListener("keydown", key);
    void listening.then(load);
    return () => {
      window.removeEventListener("keydown", key);
      void listening.then((stop) => stop());
    };
  }, [id]);

  if (!request) return null;
  const warning = already && <Already id={already} onShown={cancel} />;
  if (probe && settings) {
    return (
      <Chooser request={request} probe={probe} prefs={settings.video} cancel={cancel} listed={listed} warning={warning} />
    );
  }

  const share = tool?.total ? Math.min(1, tool.downloaded / tool.total) : null;
  return (
    <div className="window form waiting">
      <div className="waiting-box">
        {error ? (
          <span className="error" role="alert">
            {error}
          </span>
        ) : (
          <>
            <strong role="status">{tool ? t("video.toolsTitle") : t("video.reading")}</strong>
            {tool && <span className="note">{t("video.toolsOnce")}</span>}
            <div className={`bar${share ? "" : " busy"}`}>
              <i style={{ width: share ? `${share * 100}%` : undefined }} />
            </div>
            {tool && (
              <div className="waiting-facts note">
                <span>{TOOL_NAMES[tool.tool] ?? tool.tool}</span>
                {tool.downloaded > 0 && (
                  <span>
                    {tool.total
                      ? t("update.progress", { done: formatBytes(tool.downloaded), total: formatBytes(tool.total) })
                      : formatBytes(tool.downloaded)}
                  </span>
                )}
              </div>
            )}
          </>
        )}
        <div className="note waiting-url" dir="ltr" title={request.pageUrl}>
          {request.pageUrl}
        </div>
        {warning}
        <div className="actions">
          <button type="button" className="button" onClick={cancel}>
            {t("common.cancel")}
          </button>
          {error && (
            <button type="button" className="button primary" onClick={() => void load()}>
              {t("video.tryAgain")}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function Chooser({
  request,
  probe,
  prefs,
  cancel,
  listed,
  warning,
}: {
  request: VideoRequest;
  probe: VideoProbe;
  prefs: VideoSettings;
  cancel: () => void;
  listed: ReadonlySet<string>;
  warning: ReactNode;
}) {
  const queues = useStore((s) => s.queues);
  const downloads = useStore((s) => s.settings?.downloads);
  const single = probe.kind === "video" ? probe : null;
  const playlist = probe.kind === "playlist" ? probe : null;
  const choices = useMemo(() => splitChoices(single ? single.choices : PLAYLIST_CHOICES), [probe]);
  const preselected = [...choices.video, ...choices.audio].find((c) => c.id === request.preselected);

  const [audioOnly, setAudioOnly] = useState(preselected ? preselected.kind === "audio" : prefs.audioOnly);
  const [videoId, setVideoId] = useState(
    preselected?.kind === "video" ? preselected.id : (defaultVideo(choices.video, prefs.preferredHeight)?.id ?? ""),
  );
  const [audioId, setAudioId] = useState(
    preselected?.kind === "audio"
      ? preselected.id
      : ((choices.audio.find((c) => c.audioFormat === prefs.audioFormat) ?? choices.audio[0])?.id ?? ""),
  );
  const [audioLang, setAudioLang] = useState("");
  const [picked, setPicked] = useState<ReadonlySet<string>>(
    () => new Set(playlist?.entries.map((e) => e.url).filter((url) => !listed.has(url)) ?? []),
  );
  const [oneAtATime, setOneAtATime] = useState(false);
  const [playlistFolder, setPlaylistFolder] = useState(prefs.playlistFolder);
  const [onlyPart, setOnlyPart] = useState(false);
  const [from, setFrom] = useState("0:00");
  const [to, setTo] = useState(single?.duration ? formatClock(single.duration) : "");
  const [typedName, setTypedName] = useState<string | null>(null);
  const [suggested, setSuggested] = useState("");
  const [saveDir, setSaveDir] = useState("");
  const [exists, setExists] = useState(false);
  const [conflict, setConflict] = useState<Conflict>(downloads?.conflict === "overwrite" ? "overwrite" : "rename");
  const [embedSubtitles, setEmbedSubtitles] = useState(prefs.embedSubtitles);
  const [writeSubtitles, setWriteSubtitles] = useState(prefs.writeSubtitles);
  const [subtitleFormat, setSubtitleFormat] = useState(prefs.subtitleFormat);
  const [subtitleLangs, setSubtitleLangs] = useState(prefs.subtitleLangs);
  const [autoSubtitles, setAutoSubtitles] = useState(prefs.autoSubtitles);
  const [embedThumbnail, setEmbedThumbnail] = useState(prefs.embedThumbnail);
  const [embedMetadata, setEmbedMetadata] = useState(prefs.embedMetadata);
  const [embedChapters, setEmbedChapters] = useState(prefs.embedChapters);
  const [sponsorblock, setSponsorblock] = useState(prefs.sponsorblock);
  const [queueId, setQueueId] = useState("main");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState("");

  const rows = audioOnly ? choices.audio : choices.video;
  const choice = rows.find((c) => c.id === (audioOnly ? audioId : videoId)) ?? rows[0];
  const title = single?.title || playlist?.title || request.title || t("video.untitled");
  const duration = single?.duration ?? null;
  const canCut = !!single && !single.isLive && !!duration && duration > 1;
  const start = parseTime(from);
  const end = parseTime(to);
  const cutting = canCut && onlyPart;
  const validPart = start !== null && end !== null && start < end && end <= Math.ceil(duration ?? 0);
  const languages = [...new Set((single?.subtitles ?? []).filter((s) => !s.auto).map((s) => s.lang))];

  const options = {
    container: prefs.container,
    audioFormat: choice?.audioFormat ?? "mp3",
    embedSubtitles: !cutting && embedSubtitles,
    writeSubtitles: !cutting && writeSubtitles,
    subtitleFormat,
    subLangs: splitLangs(subtitleLangs),
    autoSubtitles,
    embedThumbnail,
    embedMetadata,
    embedChapters: !cutting && embedChapters,
    sponsorblock: { mode: cutting ? "off" : sponsorblock, categories: ["sponsor", "selfpromo", "interaction"] },
  };

  // The name the core would give it, to show in the box and to warn about an existing file.
  useEffect(() => {
    if (!single || !choice) return;
    let live = true;
    void api.videoFileName(request.pageUrl, title, choice, options).then((n) => live && setSuggested(n));
    return () => {
      live = false;
    };
  }, [choice?.id, audioOnly, title]);

  const dot = suggested.lastIndexOf(".");
  const extension = dot > 0 ? suggested.slice(dot + 1) : "";
  const stem = typedName ?? (dot > 0 ? suggested.slice(0, dot) : suggested);
  const fileName = single && stem.trim() ? `${stem.trim()}.${extension}` : "";

  useEffect(() => {
    if (!fileName || cutting) return setExists(false);
    let live = true;
    const timer = setTimeout(() => {
      void api
        .videoFileExists(request.pageUrl, saveDir.trim() || null, fileName, audioOnly)
        .then((e) => live && setExists(e));
    }, 250);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [fileName, saveDir, audioOnly, cutting]);

  const ready = !!choice && !busy && (!playlist || picked.size > 0) && (!cutting || validPart) && !single?.hasDrm;

  const confirm = async (mode: StartMode) => {
    if (!choice || !ready) return;
    setBusy(true);
    setFailed("");
    try {
      await api.confirmVideo({
        captureId: request.id,
        pageUrl: request.pageUrl,
        choice: audioLang ? { ...choice, audioLang } : choice,
        options,
        ...(saveDir.trim() ? { saveDir: saveDir.trim() } : {}),
        title,
        ...(single?.thumbnail ? { thumbnail: single.thumbnail } : {}),
        ...(duration ? { duration } : {}),
        entries: playlist
          ? playlist.entries.flatMap((e, i) => (picked.has(e.url) ? [{ url: e.url, title: e.title, index: i + 1 }] : []))
          : [],
        mode,
        ...(playlist ? { oneAtATime, playlistFolder } : {}),
        ...(cutting && validPart ? { section: { start: start!, end: end! } } : {}),
        ...(typedName?.trim() && single ? { fileName: typedName.trim() } : {}),
        ...(exists ? { conflict } : {}),
      });
      // The window starts with these choices next time. A failure to save them is no reason to stay.
      await api
        .updateSettings({
          video: {
            audioOnly,
            ...(audioOnly
              ? { audioFormat: choice.audioFormat }
              : { preferredHeight: choice.id === choices.video[0]?.id ? 0 : (choice.height ?? 0) }),
            embedSubtitles,
            writeSubtitles,
            subtitleFormat,
            subtitleLangs,
            autoSubtitles,
            embedThumbnail,
            embedMetadata,
            embedChapters,
            sponsorblock,
            ...(playlist ? { playlistFolder } : {}),
          },
        })
        .catch(() => {});
      close();
    } catch (e) {
      setFailed(String(e));
      setBusy(false);
    }
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void confirm({ type: "now" });
  };

  const facts = [
    single ? (single.uploader ?? single.channel) : playlist?.uploader,
    duration ? formatClock(duration) : null,
    single?.isLive ? t("video.live") : null,
    playlist ? t("video.count", { count: playlist.entries.length }) : null,
    hostOf(request.pageUrl),
  ].filter(Boolean);

  return (
    <form className="window form" onSubmit={submit}>
      <div>
        <h1>{title}</h1>
        <span className="note">{facts.join(" · ")}</span>
      </div>
      {single?.hasDrm && (
        <span className="error" role="alert">
          {t("video.drm")}
        </span>
      )}
      {warning}

      {playlist && (
        <>
          <Check
            label={t("video.selected", { count: picked.size, total: playlist.entries.length })}
            checked={picked.size === playlist.entries.length}
            onChange={(on) => setPicked(new Set(on ? playlist.entries.map((e) => e.url) : []))}
          />
          <div className="choices playlist">
            {playlist.entries.map((e, i) => (
              <label key={e.url} className="check choice">
                <input
                  type="checkbox"
                  checked={picked.has(e.url)}
                  onChange={(x) => {
                    const next = new Set(picked);
                    if (x.target.checked) next.add(e.url);
                    else next.delete(e.url);
                    setPicked(next);
                  }}
                />
                <span className="grow">
                  {i + 1}. {e.title ?? e.url}
                </span>
                {listed.has(e.url) && <span className="warning">{t("batch.already")}</span>}
                <span className="note">{e.duration ? formatClock(e.duration) : ""}</span>
              </label>
            ))}
          </div>
        </>
      )}

      <div className="inline" role="radiogroup" aria-label={t("video.format")}>
        <label className="check">
          <input type="radio" name="kind" checked={!audioOnly} onChange={() => setAudioOnly(false)} />
          {t("video.video", { container: prefs.container.toUpperCase() })}
        </label>
        <label className="check">
          <input type="radio" name="kind" checked={audioOnly} onChange={() => setAudioOnly(true)} />
          {t("video.audioOnly")}
        </label>
      </div>
      <div className="choices" role="radiogroup" aria-label={audioOnly ? t("video.audioFormat") : t("video.quality")}>
        {rows.map((c) => (
          <label key={c.id} className="check choice">
            <input
              type="radio"
              name="choice"
              checked={c.id === choice?.id}
              onChange={() => (audioOnly ? setAudioId(c.id) : setVideoId(c.id))}
            />
            <span className="grow">{choiceLabel(c)}</span>
            <span className="note">{detail(c)}</span>
          </label>
        ))}
      </div>

      {(single?.audioLanguages?.length ?? 0) > 1 && (
        <Field label={t("video.audioLanguage")}>
          <select value={audioLang} onChange={(e) => setAudioLang(e.target.value)}>
            {single!.audioLanguages!.map((code, i) => (
              <option key={code} value={i ? code : ""}>
                {languageName(code)}
                {i ? "" : ` (${t("video.original")})`}
              </option>
            ))}
          </select>
        </Field>
      )}

      {single && (
        <Field label={t("capture.saveAs")}>
          <div className="inline">
            <input value={stem} onChange={(e) => setTypedName(e.target.value)} />
            <span className="note suffix">{extension && `.${extension}`}</span>
          </div>
        </Field>
      )}
      <Field label={t("capture.folder")}>
        <div className="inline">
          <input
            value={saveDir}
            placeholder={audioOnly ? t("video.musicFolder") : t("video.videoFolder")}
            onChange={(e) => setSaveDir(e.target.value)}
          />
          <button type="button" className="button" onClick={() => void pickFolder(saveDir).then((d) => d && setSaveDir(d))}>
            {t("capture.browse")}
          </button>
        </div>
      </Field>

      {playlist && (
        <>
          <Check label={t("video.oneAtATime")} checked={oneAtATime} onChange={setOneAtATime} />
          <Check label={t("video.playlistFolder")} checked={playlistFolder} onChange={setPlaylistFolder} />
        </>
      )}

      {canCut && (
        <div className="form-group">
          <Check label={t("video.onlyPart")} checked={onlyPart} onChange={setOnlyPart} />
          {onlyPart && (
            <div className="inline">
              <Field label={t("video.from")}>
                <input value={from} onChange={(e) => setFrom(e.target.value)} />
              </Field>
              <Field label={t("video.to")}>
                <input value={to} onChange={(e) => setTo(e.target.value)} />
              </Field>
              {single!.chapters.length > 0 && (
                <Field label={t("video.chapter")}>
                  <select
                    value=""
                    onChange={(e) => {
                      const c = single!.chapters[Number(e.target.value)];
                      if (!c) return;
                      setFrom(formatClock(c.start));
                      setTo(formatClock(c.end));
                    }}
                  >
                    <option value="">{t("video.pickChapter")}</option>
                    {single!.chapters.map((c, i) => (
                      <option key={i} value={i}>
                        {formatClock(c.start)} {c.title}
                      </option>
                    ))}
                  </select>
                </Field>
              )}
            </div>
          )}
          {cutting && <span className="note">{t("video.partNote")}</span>}
          {cutting && !validPart && <span className="warning">{t("video.badPart")}</span>}
        </div>
      )}

      <More summary={t("video.more")}>
        <Check label={t("video.embedSubtitles")} checked={embedSubtitles} onChange={setEmbedSubtitles} />
        <Check label={t("video.writeSubtitles")} checked={writeSubtitles} onChange={setWriteSubtitles} />
        {(embedSubtitles || writeSubtitles) && (
          <>
            <div className="inline">
              <Field label={t("video.subtitleLangs")}>
                <input value={subtitleLangs} onChange={(e) => setSubtitleLangs(e.target.value)} />
              </Field>
              {writeSubtitles && (
                <Field label={t("video.subtitleFormat")}>
                  <select value={subtitleFormat} onChange={(e) => setSubtitleFormat(e.target.value as "srt" | "original")}>
                    <option value="srt">SRT</option>
                    <option value="original">{t("video.asSite")}</option>
                  </select>
                </Field>
              )}
            </div>
            <Check label={t("video.autoSubtitles")} checked={autoSubtitles} onChange={setAutoSubtitles} />
            {single && (
              <span className="note">
                {languages.length
                  ? t("video.subtitlesThere", { langs: languages.slice(0, 12).join(", ") })
                  : t("video.noSubtitles")}
              </span>
            )}
          </>
        )}
        <Check label={t("video.thumbnail")} checked={embedThumbnail} onChange={setEmbedThumbnail} />
        <Check label={t("video.metadata")} checked={embedMetadata} onChange={setEmbedMetadata} />
        <Check label={t("video.chapters")} checked={embedChapters} onChange={setEmbedChapters} />
        <Field label={t("video.sponsorblock")}>
          <select value={sponsorblock} onChange={(e) => setSponsorblock(e.target.value as VideoSettings["sponsorblock"])}>
            <option value="off">{t("video.sponsorOff")}</option>
            <option value="mark">{t("video.sponsorMark")}</option>
            <option value="remove">{t("video.sponsorRemove")}</option>
          </select>
        </Field>
      </More>

      {exists && (
        <div className="inline warning">
          <span>{t("capture.exists")}</span>
          <select value={conflict} style={{ width: "auto" }} onChange={(e) => setConflict(e.target.value as Conflict)}>
            <option value="rename">{t("capture.rename")}</option>
            <option value="overwrite">{t("capture.overwrite")}</option>
          </select>
        </div>
      )}
      {failed && (
        <span className="error" role="alert">
          {failed}
        </span>
      )}

      <div className="actions">
        <button type="button" className="button start" onClick={cancel}>
          {t("common.cancel")}
        </button>
        {queues.length > 1 && (
          <select value={queueId} style={{ width: "auto" }} aria-label={t("capture.queue")} onChange={(e) => setQueueId(e.target.value)}>
            {queues.map((q) => (
              <option key={q.id} value={q.id}>
                {given(q.name)}
              </option>
            ))}
          </select>
        )}
        <button type="button" className="button" disabled={!ready} onClick={() => void confirm({ type: "queue", queueId })}>
          {t("capture.queue")}
        </button>
        <button type="button" className="button" disabled={!ready} onClick={() => void confirm({ type: "later" })}>
          {t("capture.later")}
        </button>
        <button className="button primary" disabled={!ready}>
          {t("capture.start")}
        </button>
      </div>
    </form>
  );
}

function More({ summary, children }: { summary: string; children: ReactNode }) {
  return (
    <details className="more">
      <summary>{summary}</summary>
      <div className="form-group">{children}</div>
    </details>
  );
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

function languageName(code: string): string {
  try {
    return new Intl.DisplayNames([locale()], { type: "language" }).of(code) ?? code;
  } catch {
    return code;
  }
}

export function choiceLabel(c: VideoChoice): string {
  if (c.kind === "audio") return (c.audioFormat ?? "mp3").replace("opus", "Opus").replace(/^(mp3|m4a|flac)$/, (f) => f.toUpperCase());
  return c.id === "best" ? t("video.best") : c.label;
}

/** What the file will be like, and its estimated size when the site says enough. */
function detail(c: VideoChoice): string {
  // A video's subLabel already says its size.
  const size = c.estSize && (c.kind === "audio" || !c.subLabel.includes("~")) ? `~${formatBytes(c.estSize)}` : "";
  const what =
    c.kind === "video"
      ? c.subLabel
      : c.audioFormat === "flac"
        ? t("video.lossless")
        : c.audioBitrateKbps
          ? `${c.audioBitrateKbps} kbps`
          : t("video.asIs");
  return [what, size].filter(Boolean).join(" · ");
}
