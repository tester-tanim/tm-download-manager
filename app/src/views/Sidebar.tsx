import {
  Activity,
  ChartColumn,
  CheckCircle2,
  ChevronDown,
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
import { useMemo, useState, type ReactNode } from "react";
import { formatNumber, given, t, type Key } from "../i18n/index.ts";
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

const FOLDED = "tmdm.folded";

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
        {Boolean(counts.get(key)) && <span className="count">{formatNumber(counts.get(key)!)}</span>}
      </button>
    );
  };

  /** Sections folded away on this computer. */
  const [folded, setFolded] = useState<string[]>(() => JSON.parse(localStorage.getItem(FOLDED) ?? "[]") as string[]);
  const heading = (id: string, label: Key, add?: ReactNode) => (
    <h2>
      <button className="fold" aria-expanded={!folded.includes(id)}
        onClick={() => {
          const next = folded.includes(id) ? folded.filter((x) => x !== id) : [...folded, id];
          localStorage.setItem(FOLDED, JSON.stringify(next));
          setFolded(next);
        }}>
        <ChevronDown size={12} aria-hidden />
        {t(label)}
      </button>
      {add}
    </h2>
  );

  return (
    <nav className="sidebar" aria-label={t("side.all")}>
      {FIXED.map((f) => entry({ kind: f.kind }, f.icon, t(f.label)))}
      {heading("categories", "side.categories", (
        <button className="button quiet" title={t("side.newCategory")} aria-label={t("side.newCategory")} onClick={() => onCategory(null)}>
          <Plus size={14} />
        </button>
      ))}
      {!folded.includes("categories") && categories.map((c) => (
        <div key={c.id} style={{ display: "flex", alignItems: "center" }}>
          {entry({ kind: "category", id: c.id }, <CategoryIcon name={c.icon} />, given(c.name))}
          <button className="button quiet" aria-label={`${t("category.title")}: ${given(c.name)}`} onClick={() => onCategory(c)}>
            <Settings2 size={13} />
          </button>
        </div>
      ))}
      {heading("queues", "side.queues", (
        <button className="button quiet" title={t("side.newQueue")} aria-label={t("side.newQueue")} onClick={onNewQueue}>
          <Plus size={14} />
        </button>
      ))}
      {!folded.includes("queues") && queues.map((q) =>
        entry({ kind: "queue", id: q.id }, q.running ? <Play size={16} /> : <ListOrdered size={16} />, given(q.name)),
      )}
      {heading("tools", "side.tools")}
      {!folded.includes("tools") && TOOLS.map((tool) => (
        <button key={tool.tool} className="side-item" onClick={() => onTool(tool.tool)}>
          {tool.icon}
          <span>{t(tool.label)}</span>
        </button>
      ))}
    </nav>
  );
}
