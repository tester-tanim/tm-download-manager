export interface Line {
  heading: boolean;
  text: string;
}

/** The notes of `version` from CHANGELOG.md: headings, and one line for each point. */
export function sectionOf(changelog: string, version: string): Line[] {
  const lines = changelog.replace(/\r/g, "").split("\n");
  const start = lines.indexOf(`## ${version}`);
  if (start < 0) return [];
  const out: Line[] = [];
  for (const line of lines.slice(start + 1)) {
    if (line.startsWith("## ")) break;
    if (line.startsWith("### ")) out.push({ heading: true, text: line.slice(4) });
    else if (line.startsWith("- ")) out.push({ heading: false, text: `• ${line.slice(2)}` });
    // A point that goes on in the next line.
    else if (line.trim() && out.length) out[out.length - 1]!.text += ` ${line.trim()}`;
  }
  return out.map((l) => ({ ...l, text: l.text.replace(/`/g, "") }));
}
