import {
  Activity,
  ChartColumn,
  CheckCircle2,
  CircleDashed,
  Files,
  Globe,
  History,
  Inbox,
  ListOrdered,
  Play,
  Plus,
  Settings2,
  Shrink,
  Trash2,
  XCircle,
} from "lucide-react";
import { useMemo, type ReactNode } from "react";
import { t, type Key } from "../i18n/index.ts";
import { inSection, type Section } from "../lib/list.ts";
import { useStore } from "../lib/store.ts";
import type { Category } from "../lib/types.ts";
import { CategoryIcon } from "./common.tsx";

const FIXED: { kind: Exclude<Section["kind"], "category" | "queue">; label: Key; icon: ReactNode }[] = [
  { kind: "all", label: "side.all", icon: <Inbox size={16} /> },
  { kind: "unfinished", label: "side.unfinished", icon: <CircleDashed size={16} /> },
  { kind: "active", label: "side.active", icon: <Activity size={16} /> },
  { kind: "completed", label: "side.completed", icon: <CheckCircle2 size={16} /> },
  { kind: "recent", label: "side.recent", icon: <History size={16} /> },
  { kind: "failed", label: "side.failed", icon: <XCircle size={16} /> },
  { kind: "trash", label: "side.trash", icon: <Trash2 size={16} /> },
];

export type Tool = "batch" | "grabber" | "media" | "statistics";

const TOOLS: { tool: Tool; label: Key; icon: ReactNode }[] = [
  { tool: "batch", label: "tools.batch", icon: <Files size={16} /> },
  { tool: "grabber", label: "tools.grabber", icon: <Globe size={16} /> },
  { tool: "media", label: "tools.media", icon: <Shrink size={16} /> },
  { tool: "statistics", label: "tools.statistics", icon: <ChartColumn size={16} /> },
];

/** A section's key among all of them: a queue and a category may share an id. */
const keyOf = (s: Section) => ("id" in s ? `${s.kind}:${s.id}` : s.kind);

export function Sidebar({
  onCategory,
  onNewQueue,
  onTool,
}: {
  onCategory: (category: Category | null) => void;
  onNewQueue: () => void;
  onTool: (tool: Tool) => void;
}) {
  const items = useStore((s) => s.items);
  const categories = useStore((s) => s.categories);
  const queues = useStore((s) => s.queues);
  const section = useStore((s) => s.section);
  const counts = useMemo(() => {
    const now = Date.now();
    const sections: Section[] = [
      ...FIXED.map((f) => ({ kind: f.kind })),
      ...categories.map((c) => ({ kind: "category" as const, id: c.id })),
      ...queues.map((q) => ({ kind: "queue" as const, id: q.id })),
    ];
    const out = new Map<string, number>();
    for (const item of items.values()) {
      for (const s of sections) {
        if (inSection(item, s, now)) out.set(keyOf(s), (out.get(keyOf(s)) ?? 0) + 1);
      }
    }
    return out;
  }, [items, categories, queues]);

  const entry = (to: Section, icon: ReactNode, label: string) => {
    const key = keyOf(to);
    const current = section.kind === to.kind && (!("id" in to) || ("id" in section && section.id === to.id));
    return (
      <button
        key={key}
        className="side-item"
        aria-current={current}
        onClick={() => useStore.setState({ section: to, selected: new Set(), anchor: null })}
      >
        {icon}
        <span>{label}</span>
        {Boolean(counts.get(key)) && <span className="count">{counts.get(key)}</span>}
      </button>
    );
  };

  return (
    <nav className="sidebar">
      {FIXED.map((f) => entry({ kind: f.kind }, f.icon, t(f.label)))}
      <h2>
        {t("side.categories")}
        <button className="button quiet" title={t("side.newCategory")} aria-label={t("side.newCategory")} onClick={() => onCategory(null)}>
          <Plus size={14} />
        </button>
      </h2>
      {categories.map((c) => (
        <div key={c.id} style={{ display: "flex", alignItems: "center" }}>
          {entry({ kind: "category", id: c.id }, <CategoryIcon name={c.icon} />, c.name)}
          <button className="button quiet" aria-label={`${t("category.title")}: ${c.name}`} onClick={() => onCategory(c)}>
            <Settings2 size={13} />
          </button>
        </div>
      ))}
      <h2>
        {t("side.queues")}
        <button className="button quiet" title={t("side.newQueue")} aria-label={t("side.newQueue")} onClick={onNewQueue}>
          <Plus size={14} />
        </button>
      </h2>
      {queues.map((q) =>
        entry({ kind: "queue", id: q.id }, q.running ? <Play size={16} /> : <ListOrdered size={16} />, q.name),
      )}
      <h2>{t("side.tools")}</h2>
      {TOOLS.map((tool) => (
        <button key={tool.tool} className="side-item" onClick={() => onTool(tool.tool)}>
          {tool.icon}
          <span>{t(tool.label)}</span>
        </button>
      ))}
    </nav>
  );
}
