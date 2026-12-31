import { useState, type FormEvent } from "react";
import { t } from "../i18n/index.ts";
import { api, pickFolder } from "../lib/api.ts";
import { linksIn } from "../lib/list.ts";
import { run, useStore } from "../lib/store.ts";
import type { Category, Item, ItemPatch } from "../lib/types.ts";
import { Check, Dialog, Field } from "./common.tsx";

/** An address with a range to write out: `file[001-100].zip`, `[a-z]`, `[1-10:2]`. */
const PATTERN = /^(?:https?|ftps?):\/\/\S*\[(?:\d+-\d+|[a-z]-[a-z])(?::\d+)?\]/i;

export function AddUrl({ initial, onClose }: { initial: string; onClose: () => void }) {
  const [url, setUrl] = useState(initial);
  const [login, setLogin] = useState(false);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [checksum, setChecksum] = useState("");
  const [invalid, setInvalid] = useState(false);
  const [expand, setExpand] = useState(true);
  const pattern = PATTERN.test(url.trim());

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (pattern && expand) {
      void run(api.batchFromText(url.trim())).then((ok) => ok && onClose());
      return;
    }
    const [link] = linksIn(url.trim());
    if (!link) {
      setInvalid(true);
      return;
    }
    void run(
      api.addUrl(
        link,
        login ? username : undefined,
        login ? password : undefined,
        checksum.trim() || undefined,
      ),
    ).then((ok) => ok && onClose());
  };

  return (
    <Dialog onClose={onClose} label={t("add.title")}>
      <form className="form" onSubmit={submit}>
        <h1>{t("add.title")}</h1>
        <Field label={t("add.url")}>
          <input autoFocus value={url} onChange={(e) => (setUrl(e.target.value), setInvalid(false))} />
        </Field>
        {invalid && <span className="error">{t("add.invalid")}</span>}
        {/* Off: the brackets are part of the file's own name. */}
        {pattern && <Check label={t("add.pattern")} checked={expand} onChange={setExpand} />}
        {!(pattern && expand) && (
          <>
            <Check label={t("add.login")} checked={login} onChange={setLogin} />
            {login && (
              <div className="inline">
                <Field label={t("add.username")}>
                  <input value={username} autoComplete="off" onChange={(e) => setUsername(e.target.value)} />
                </Field>
                <Field label={t("add.password")}>
                  <input type="password" value={password} autoComplete="off" onChange={(e) => setPassword(e.target.value)} />
                </Field>
              </div>
            )}
            <Field label={t("add.checksum")}>
              <input value={checksum} placeholder={t("add.checksumHint")} onChange={(e) => setChecksum(e.target.value)} />
            </Field>
          </>
        )}
        <div className="actions">
          <button type="button" className="button" onClick={onClose}>
            {t("common.cancel")}
          </button>
          <button className="button primary">{t("add.ok")}</button>
        </div>
      </form>
    </Dialog>
  );
}

export function DeleteDialog({ items, onClose }: { items: Item[]; onClose: () => void }) {
  const useTrash = useStore((s) => s.settings?.general.useTrash ?? true);
  const [files, setFiles] = useState(false);
  const [permanent, setPermanent] = useState(false);
  const inTrash = items.every((i) => i.trashed);
  return (
    <Dialog onClose={onClose} label={t("delete.title")}>
      <form
        className="form"
        onSubmit={(e) => {
          e.preventDefault();
          void run(api.deleteItems(items.map((i) => i.id), files, permanent || inTrash));
          onClose();
        }}
      >
        <h1>{t("delete.title")}</h1>
        <p>
          {items.length === 1
            ? t("delete.one", { name: items[0]!.fileName })
            : t("delete.many", { count: items.length })}
        </p>
        <Check label={t("delete.files")} checked={files} onChange={setFiles} />
        {useTrash && !inTrash && <Check label={t("delete.permanent")} checked={permanent} onChange={setPermanent} />}
        <div className="actions">
          <button type="button" className="button" onClick={onClose}>
            {t("common.cancel")}
          </button>
          <button className="button primary" data-autofocus>
            {t("toolbar.delete")}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

export function Properties({ item, onClose }: { item: Item; onClose: () => void }) {
  const [url, setUrl] = useState(item.url);
  const [fileName, setFileName] = useState(item.fileName);
  const [saveDir, setSaveDir] = useState(item.saveDir);
  const [connections, setConnections] = useState(item.connections);
  const [limit, setLimit] = useState(Math.round(item.speedLimit / 1024));
  const [description, setDescription] = useState(item.description);
  const [checksum, setChecksum] = useState(item.checksum ?? "");

  const save = (e: FormEvent) => {
    e.preventDefault();
    const patch: ItemPatch = {};
    if (url !== item.url) patch.url = url.trim();
    if (fileName !== item.fileName) patch.fileName = fileName;
    if (saveDir !== item.saveDir) patch.saveDir = saveDir;
    if (connections !== item.connections) patch.connections = connections;
    if (limit * 1024 !== item.speedLimit) patch.speedLimit = Math.max(0, limit) * 1024;
    if (description !== item.description) patch.description = description;
    if (checksum !== (item.checksum ?? "")) patch.checksum = checksum.trim() || null;
    void run(api.updateItem(item.id, patch)).then((ok) => ok && onClose());
  };

  return (
    <Dialog onClose={onClose} label={t("props.title")}>
      <form className="form" onSubmit={save}>
        <h1>{t("props.title")}</h1>
        <Field label={t("props.url")}>
          <input value={url} onChange={(e) => setUrl(e.target.value)} />
        </Field>
        <Field label={t("capture.saveAs")}>
          <input value={fileName} onChange={(e) => setFileName(e.target.value)} />
        </Field>
        <Field label={t("capture.folder")}>
          <div className="inline">
            <input value={saveDir} onChange={(e) => setSaveDir(e.target.value)} />
            <button
              type="button"
              className="button"
              onClick={() => void pickFolder(saveDir).then((d) => d && setSaveDir(d))}
            >
              {t("capture.browse")}
            </button>
          </div>
        </Field>
        <div className="inline">
          <Field label={t("props.connections")}>
            <input type="number" min={1} max={32} value={connections} onChange={(e) => setConnections(Number(e.target.value))} />
          </Field>
          <Field label={t("props.speedLimit")}>
            <input type="number" min={0} value={limit} onChange={(e) => setLimit(Number(e.target.value))} />
          </Field>
        </div>
        <Field label={t("props.description")}>
          <input value={description} onChange={(e) => setDescription(e.target.value)} />
        </Field>
        <Field label={t("props.checksum")}>
          <input value={checksum} placeholder={t("add.checksumHint")} onChange={(e) => setChecksum(e.target.value)} />
        </Field>
        <div className="actions">
          <button type="button" className="button" onClick={onClose}>
            {t("common.cancel")}
          </button>
          <button className="button primary">{t("common.save")}</button>
        </div>
      </form>
    </Dialog>
  );
}

export function CategoryDialog({ category, onClose }: { category: Category | null; onClose: () => void }) {
  const [name, setName] = useState(category?.name ?? "");
  const [extensions, setExtensions] = useState(category?.extensions.join(" ") ?? "");
  const [saveDir, setSaveDir] = useState(category?.saveDir ?? "");
  const count = useStore((s) => s.categories.length);
  return (
    <Dialog onClose={onClose} label={t("category.title")}>
      <form
        className="form"
        onSubmit={(e) => {
          e.preventDefault();
          if (!name.trim()) return;
          void run(
            api.upsertCategory({
              id: category?.id ?? crypto.randomUUID(),
              name: name.trim(),
              icon: category?.icon ?? "folder",
              extensions: extensions
                .split(/[\s,;]+/)
                .map((x) => x.replace(/^\./, "").toLowerCase())
                .filter(Boolean),
              saveDir: saveDir.trim() || null,
              builtin: category?.builtin ?? false,
              position: category?.position ?? count,
            }),
          ).then((ok) => ok && onClose());
        }}
      >
        <h1>{t("category.title")}</h1>
        <Field label={t("category.name")}>
          <input autoFocus required value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label={t("category.extensions")}>
          <textarea rows={3} value={extensions} onChange={(e) => setExtensions(e.target.value)} />
        </Field>
        <Field label={t("category.folder")}>
          <div className="inline">
            <input value={saveDir} onChange={(e) => setSaveDir(e.target.value)} />
            <button type="button" className="button" onClick={() => void pickFolder(saveDir).then((d) => d && setSaveDir(d))}>
              {t("capture.browse")}
            </button>
          </div>
        </Field>
        <div className="actions">
          {category && !category.builtin && (
            <button
              type="button"
              className="button start"
              onClick={() => {
                void run(api.deleteCategory(category.id));
                useStore.setState({ section: { kind: "all" } });
                onClose();
              }}
            >
              {t("category.delete")}
            </button>
          )}
          <button type="button" className="button" onClick={onClose}>
            {t("common.cancel")}
          </button>
          <button className="button primary">{t("common.save")}</button>
        </div>
      </form>
    </Dialog>
  );
}
