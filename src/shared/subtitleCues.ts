/** Subtitle cue model for tagging, filtering and rebuilding SRT / VTT / ASS files. */

import { looksLikeAss, stripAssTags } from "./assToSrt";

export type SubFormat = "srt" | "vtt" | "ass";

export type SubCue = {
  index: number;
  startMs: number;
  endMs: number;
  /** Text as stored in the source format (keeps <i> / {\i1} tags; ASS uses \N). */
  raw: string;
  style: string;
  name: string;
  /** ASS only: Dialogue fields before Text, used to rebuild the line. */
  assFields?: string[];
  /** ASS only: index of the Dialogue line in `assLines`. */
  assLine?: number;
};

export type SubDocument = {
  format: SubFormat;
  cues: SubCue[];
  newline: "\n" | "\r\n";
  /** ASS only: all source lines, so untouched sections are written back verbatim. */
  assLines?: string[];
};

/** One evaluated piece: a whole cue, or a single line of it when lines are split. */
export type SubUnit = {
  id: string;
  cueIndex: number;
  lineIndex: number | null;
  startMs: number;
  endMs: number;
  raw: string;
  plain: string;
  style: string;
  name: string;
};

export type CueRuleKind =
  | "allCaps"
  | "musicNote"
  | "italic"
  | "contains"
  | "regex"
  | "style"
  | "actor"
  | "minDuration"
  | "maxDuration";

export type CueRule = {
  id: string;
  kind: CueRuleKind;
  value: string;
  negate: boolean;
};

export type SubTag = {
  id: string;
  name: string;
  color: string;
  match: "all" | "any";
  rules: CueRule[];
  /** Written around the cue text when marks are applied to the output. */
  prefix: string;
  suffix: string;
};

export const CUE_RULE_KINDS: CueRuleKind[] = [
  "allCaps",
  "musicNote",
  "italic",
  "contains",
  "regex",
  "style",
  "actor",
  "minDuration",
  "maxDuration",
];

export const RULES_WITH_VALUE = new Set<CueRuleKind>([
  "contains",
  "regex",
  "style",
  "actor",
  "minDuration",
  "maxDuration",
]);

const MUSIC_RE = /[♪♫♬♩🎵🎶]/u;

let seq = 0;
export function newSubId(prefix: string): string {
  seq += 1;
  return `${prefix}_${Date.now().toString(36)}_${seq.toString(36)}`;
}

export function defaultSubTags(): SubTag[] {
  return [
    {
      id: "tag_upper",
      name: "UPPER CASE",
      color: "#3db89a",
      match: "all",
      rules: [{ id: "r_upper", kind: "allCaps", value: "", negate: false }],
      prefix: "",
      suffix: "",
    },
    {
      id: "tag_music",
      name: "♪",
      color: "#d4a73c",
      match: "all",
      rules: [{ id: "r_music", kind: "musicNote", value: "", negate: false }],
      prefix: "",
      suffix: "",
    },
    {
      id: "tag_italic",
      name: "Italic",
      color: "#8a7fd6",
      match: "all",
      rules: [{ id: "r_italic", kind: "italic", value: "", negate: false }],
      prefix: "",
      suffix: "",
    },
  ];
}

/* ---------- time ---------- */

function parseClock(raw: string): number | null {
  const m = raw.trim().match(/^(?:(\d+):)?(\d{1,2}):(\d{2})[.,](\d{1,3})$/);
  if (!m) return null;
  const h = Number(m[1] ?? 0);
  const min = Number(m[2]);
  const sec = Number(m[3]);
  const frac = m[4].padEnd(3, "0").slice(0, 3);
  return ((h * 60 + min) * 60 + sec) * 1000 + Number(frac);
}

function splitMs(ms: number) {
  const total = Math.max(0, Math.round(ms));
  const h = Math.floor(total / 3_600_000);
  const min = Math.floor((total % 3_600_000) / 60_000);
  const sec = Math.floor((total % 60_000) / 1000);
  const milli = total % 1000;
  return { h, min, sec, milli };
}

const p2 = (n: number) => String(n).padStart(2, "0");

export function formatSrtTime(ms: number): string {
  const { h, min, sec, milli } = splitMs(ms);
  return `${p2(h)}:${p2(min)}:${p2(sec)},${String(milli).padStart(3, "0")}`;
}

export function formatVttTime(ms: number): string {
  const { h, min, sec, milli } = splitMs(ms);
  return `${p2(h)}:${p2(min)}:${p2(sec)}.${String(milli).padStart(3, "0")}`;
}

export function formatAssTime(ms: number): string {
  const { h, min, sec, milli } = splitMs(ms);
  return `${h}:${p2(min)}:${p2(sec)}.${p2(Math.floor(milli / 10))}`;
}

/* ---------- parsing ---------- */

export function detectSubFormat(text: string, fileName?: string | null): SubFormat | null {
  const ext = fileName?.split(".").pop()?.toLowerCase();
  if (ext === "ass" || ext === "ssa") return "ass";
  if (ext === "vtt") return "vtt";
  if (ext === "srt") return "srt";
  if (looksLikeAss(text)) return "ass";
  if (/^\uFEFF?WEBVTT/.test(text)) return "vtt";
  if (/\d{1,2}:\d{2}:\d{2}[,.]\d{1,3}\s*-->/.test(text)) return "srt";
  return null;
}

function parseTimedBlocks(text: string, format: "srt" | "vtt"): SubCue[] {
  const lines = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").split("\n");
  const cues: SubCue[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const arrow = line.indexOf("-->");
    if (arrow < 0) {
      i += 1;
      continue;
    }
    const start = parseClock(line.slice(0, arrow));
    const end = parseClock(line.slice(arrow + 3).trim().split(/\s+/)[0] ?? "");
    i += 1;
    const body: string[] = [];
    while (i < lines.length && lines[i].trim() !== "") {
      body.push(lines[i]);
      i += 1;
    }
    if (start === null || end === null) continue;
    cues.push({
      index: cues.length,
      startMs: start,
      endMs: end,
      raw: body.join("\n"),
      style: "",
      name: format === "vtt" ? vttVoice(body.join("\n")) : "",
    });
  }
  return cues;
}

function vttVoice(text: string): string {
  const m = text.match(/<v(?:\.[^\s>]*)?\s+([^>]+)>/);
  return m ? m[1].trim() : "";
}

function splitAssFields(line: string, count: number): string[] {
  const out: string[] = [];
  let rest = line;
  for (let k = 0; k < count - 1; k += 1) {
    const comma = rest.indexOf(",");
    if (comma < 0) break;
    out.push(rest.slice(0, comma));
    rest = rest.slice(comma + 1);
  }
  out.push(rest);
  return out;
}

function parseAssDocument(text: string): { cues: SubCue[]; lines: string[] } {
  const lines = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").split("\n");
  const cues: SubCue[] = [];
  let inEvents = false;
  let format: string[] = ["Layer", "Start", "End", "Style", "Name", "MarginL", "MarginR", "MarginV", "Effect", "Text"];
  lines.forEach((line, lineNo) => {
    const trimmed = line.trim();
    if (/^\[/.test(trimmed)) {
      inEvents = /^\[Events\]/i.test(trimmed);
      return;
    }
    if (!inEvents) return;
    const fm = trimmed.match(/^Format:\s*(.+)$/i);
    if (fm) {
      format = fm[1].split(",").map((s) => s.trim());
      return;
    }
    const dm = line.match(/^(\s*Dialogue:\s*)(.*)$/i);
    if (!dm) return;
    const fields = splitAssFields(dm[2], format.length);
    const col = (name: string) => {
      const idx = format.findIndex((f) => f.toLowerCase() === name.toLowerCase());
      return idx >= 0 ? (fields[idx] ?? "").trim() : "";
    };
    const textIdx = format.findIndex((f) => f.toLowerCase() === "text");
    const start = parseClock(col("Start"));
    const end = parseClock(col("End"));
    if (start === null || end === null) return;
    cues.push({
      index: cues.length,
      startMs: start,
      endMs: end,
      raw: textIdx >= 0 ? fields[textIdx] ?? "" : "",
      style: col("Style"),
      name: col("Name"),
      assFields: textIdx >= 0 ? fields.slice(0, textIdx) : fields,
      assLine: lineNo,
    });
  });
  return { cues, lines };
}

export function parseSubtitles(text: string, fileName?: string | null): SubDocument | null {
  const format = detectSubFormat(text, fileName);
  if (!format) return null;
  const newline: "\n" | "\r\n" = text.includes("\r\n") ? "\r\n" : "\n";
  if (format === "ass") {
    const { cues, lines } = parseAssDocument(text);
    return { format, cues, newline, assLines: lines };
  }
  return { format, cues: parseTimedBlocks(text, format), newline };
}

/* ---------- units & rules ---------- */

export function plainText(raw: string, format: SubFormat): string {
  if (format === "ass") return stripAssTags(raw);
  return raw.replace(/<[^>]+>/g, "").replace(/\{\\[^}]*\}/g, "").trim();
}

function rawLines(raw: string, format: SubFormat): string[] {
  return format === "ass" ? raw.split(/\\N/) : raw.split("\n");
}

export function buildUnits(doc: SubDocument, splitLines: boolean): SubUnit[] {
  const units: SubUnit[] = [];
  for (const cue of doc.cues) {
    const base = {
      cueIndex: cue.index,
      startMs: cue.startMs,
      endMs: cue.endMs,
      style: cue.style,
      name: cue.name,
    };
    if (!splitLines) {
      units.push({
        ...base,
        id: String(cue.index),
        lineIndex: null,
        raw: cue.raw,
        plain: plainText(cue.raw, doc.format),
      });
      continue;
    }
    rawLines(cue.raw, doc.format).forEach((line, lineIndex) => {
      const plain = plainText(line, doc.format);
      if (!plain) return;
      units.push({ ...base, id: `${cue.index}:${lineIndex}`, lineIndex, raw: line, plain });
    });
  }
  return units;
}

export function isAllCaps(text: string): boolean {
  const letters = text.match(/\p{L}/gu);
  if (!letters || letters.length < 2) return false;
  const joined = letters.join("");
  return joined === joined.toLocaleUpperCase() && joined !== joined.toLocaleLowerCase();
}

function ruleMatches(rule: CueRule, unit: SubUnit): boolean {
  const value = rule.value.trim();
  switch (rule.kind) {
    case "allCaps":
      return isAllCaps(unit.plain);
    case "musicNote":
      return MUSIC_RE.test(unit.raw);
    case "italic":
      return /<i>|\{[^}]*\\i1/i.test(unit.raw);
    case "contains":
      return value !== "" && unit.plain.toLocaleLowerCase().includes(value.toLocaleLowerCase());
    case "regex":
      try {
        return value !== "" && new RegExp(value, "iu").test(unit.plain);
      } catch {
        return false;
      }
    case "style":
      return value !== "" && unit.style.toLocaleLowerCase() === value.toLocaleLowerCase();
    case "actor":
      return value !== "" && unit.name.toLocaleLowerCase().includes(value.toLocaleLowerCase());
    case "minDuration":
      return unit.endMs - unit.startMs >= Number(value.replace(",", ".")) * 1000;
    case "maxDuration":
      return unit.endMs - unit.startMs <= Number(value.replace(",", ".")) * 1000;
  }
}

export function tagMatches(tag: SubTag, unit: SubUnit): boolean {
  if (tag.rules.length === 0) return false;
  const results = tag.rules.map((r) => ruleMatches(r, unit) !== r.negate);
  return tag.match === "all" ? results.every(Boolean) : results.some(Boolean);
}

/** Manual overrides win over rule results: true = force on, false = force off. */
export type TagOverrides = Record<string, Record<string, boolean>>;

export function unitTagIds(unit: SubUnit, tags: SubTag[], overrides: TagOverrides): string[] {
  const forced = overrides[unit.id] ?? {};
  return tags
    .filter((tag) => (tag.id in forced ? forced[tag.id] : tagMatches(tag, unit)))
    .map((tag) => tag.id);
}

/* ---------- filter & rebuild ---------- */

export type FilterMode = "all" | "only" | "exclude";

export type RebuildOptions = {
  mode: FilterMode;
  /** Tag ids that the filter mode applies to (any of them). */
  filterTags: string[];
  target: SubFormat;
  /** Wrap kept text with each matched tag's prefix / suffix. */
  applyMarks: boolean;
};

export function unitKept(tagIds: string[], options: Pick<RebuildOptions, "mode" | "filterTags">) {
  if (options.mode === "all" || options.filterTags.length === 0) return true;
  const hit = tagIds.some((id) => options.filterTags.includes(id));
  return options.mode === "only" ? hit : !hit;
}

function textForTarget(unit: SubUnit, source: SubFormat, target: SubFormat): string {
  if (source === target || (source !== "ass" && target !== "ass")) return unit.raw;
  return unit.plain;
}

function joinForTarget(parts: string[], target: SubFormat): string {
  return target === "ass" ? parts.map((p) => p.replace(/\n/g, "\\N")).join("\\N") : parts.join("\n");
}

const ASS_EVENTS_FORMAT =
  "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text";

function minimalAssHeader(): string[] {
  return [
    "[Script Info]",
    "ScriptType: v4.00+",
    "WrapStyle: 0",
    "ScaledBorderAndShadow: yes",
    "",
    "[V4+ Styles]",
    "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
    "Style: Default,Arial,48,&H00FFFFFF,&H000000FF,&H00000000,&H64000000,0,0,0,0,100,100,0,0,1,2,1,2,20,20,30,1",
    "",
    "[Events]",
    ASS_EVENTS_FORMAT,
  ];
}

export type RebuiltCue = { cue: SubCue; text: string };

export function collectKept(
  doc: SubDocument,
  units: SubUnit[],
  tags: SubTag[],
  overrides: TagOverrides,
  options: RebuildOptions,
): RebuiltCue[] {
  const byCue = new Map<number, string[]>();
  for (const unit of units) {
    const ids = unitTagIds(unit, tags, overrides);
    if (!unitKept(ids, options)) continue;
    let text = textForTarget(unit, doc.format, options.target);
    if (options.applyMarks) {
      for (const tag of tags) {
        if (!ids.includes(tag.id)) continue;
        text = `${tag.prefix}${text}${tag.suffix}`;
      }
    }
    const list = byCue.get(unit.cueIndex) ?? [];
    list.push(text);
    byCue.set(unit.cueIndex, list);
  }
  return doc.cues
    .filter((cue) => byCue.has(cue.index))
    .map((cue) => ({ cue, text: joinForTarget(byCue.get(cue.index)!, options.target) }));
}

export function serializeRebuilt(doc: SubDocument, kept: RebuiltCue[], target: SubFormat): string {
  const nl = doc.newline;
  if (target === "srt") {
    return (
      kept
        .map(
          (k, i) =>
            `${i + 1}${nl}${formatSrtTime(k.cue.startMs)} --> ${formatSrtTime(k.cue.endMs)}${nl}${k.text.replace(/\n/g, nl)}`,
        )
        .join(nl + nl) + (kept.length ? nl : "")
    );
  }
  if (target === "vtt") {
    const blocks = kept.map(
      (k) =>
        `${formatVttTime(k.cue.startMs)} --> ${formatVttTime(k.cue.endMs)}${nl}${k.text.replace(/\n/g, nl)}`,
    );
    return ["WEBVTT", ...blocks].join(nl + nl) + nl;
  }

  if (doc.format === "ass" && doc.assLines) {
    const keptByLine = new Map<number, RebuiltCue>();
    for (const k of kept) if (k.cue.assLine !== undefined) keptByLine.set(k.cue.assLine, k);
    const dialogueLines = new Set(doc.cues.map((c) => c.assLine));
    const out: string[] = [];
    doc.assLines.forEach((line, lineNo) => {
      if (!dialogueLines.has(lineNo)) {
        out.push(line);
        return;
      }
      const k = keptByLine.get(lineNo);
      if (!k) return;
      const prefix = line.match(/^(\s*Dialogue:\s*)/i)?.[1] ?? "Dialogue: ";
      out.push(`${prefix}${[...(k.cue.assFields ?? []), k.text].join(",")}`);
    });
    return out.join(nl);
  }

  const events = kept.map(
    (k) =>
      `Dialogue: 0,${formatAssTime(k.cue.startMs)},${formatAssTime(k.cue.endMs)},${k.cue.style || "Default"},${k.cue.name},0,0,0,,${k.text}`,
  );
  return [...minimalAssHeader(), ...events].join(nl) + nl;
}

export function msLabel(ms: number): string {
  return formatVttTime(ms);
}
