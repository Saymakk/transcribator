import { useEffect, useMemo, useState } from "react";
import {
  buildUnits,
  collectKept,
  CUE_RULE_KINDS,
  defaultSubTags,
  msLabel,
  newSubId,
  parseSubtitles,
  RULES_WITH_VALUE,
  serializeRebuilt,
  unitKept,
  unitTagIds,
  type CueRule,
  type CueRuleKind,
  type FilterMode,
  type SubDocument,
  type SubFormat,
  type SubTag,
  type TagOverrides,
} from "../shared/subtitleCues";
import { useLocale } from "../i18n/LocaleContext";

const TAGS_STORAGE_KEY = "transcribator.subTags";
const MAX_ROWS = 2000;

function loadTags(): SubTag[] {
  try {
    const raw = localStorage.getItem(TAGS_STORAGE_KEY);
    if (!raw) return defaultSubTags();
    const parsed = JSON.parse(raw) as SubTag[];
    return Array.isArray(parsed) ? parsed : defaultSubTags();
  } catch {
    return defaultSubTags();
  }
}

function electronPath(file: File): string | null {
  const p = (file as File & { path?: string }).path;
  return typeof p === "string" && p.length > 0 ? p : null;
}

function baseName(name: string): string {
  return name.replace(/\.[^.]+$/, "");
}

export function SubsRebuildPanel() {
  const { t } = useLocale();
  const [doc, setDoc] = useState<SubDocument | null>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [filePath, setFilePath] = useState<string | null>(null);
  const [tags, setTags] = useState<SubTag[]>(loadTags);
  const [overrides, setOverrides] = useState<TagOverrides>({});
  const [splitLines, setSplitLines] = useState(false);
  const [mode, setMode] = useState<FilterMode>("only");
  const [filterTags, setFilterTags] = useState<string[]>(["tag_upper"]);
  const [target, setTarget] = useState<SubFormat>("srt");
  const [applyMarks, setApplyMarks] = useState(false);
  const [search, setSearch] = useState("");
  const [onlyKeptRows, setOnlyKeptRows] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [editingTag, setEditingTag] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  useEffect(() => {
    localStorage.setItem(TAGS_STORAGE_KEY, JSON.stringify(tags));
  }, [tags]);

  const units = useMemo(() => (doc ? buildUnits(doc, splitLines) : []), [doc, splitLines]);

  const unitTags = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const unit of units) map.set(unit.id, unitTagIds(unit, tags, overrides));
    return map;
  }, [units, tags, overrides]);

  const tagCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const ids of unitTags.values()) for (const id of ids) counts[id] = (counts[id] ?? 0) + 1;
    return counts;
  }, [unitTags]);

  const filterOptions = useMemo(() => ({ mode, filterTags }), [mode, filterTags]);

  const keptCount = useMemo(
    () => units.filter((u) => unitKept(unitTags.get(u.id) ?? [], filterOptions)).length,
    [units, unitTags, filterOptions],
  );

  const output = useMemo(() => {
    if (!doc) return "";
    const kept = collectKept(doc, units, tags, overrides, {
      mode,
      filterTags,
      target,
      applyMarks,
    });
    return serializeRebuilt(doc, kept, target);
  }, [doc, units, tags, overrides, mode, filterTags, target, applyMarks]);

  const visibleUnits = useMemo(() => {
    const q = search.trim().toLocaleLowerCase();
    return units.filter((u) => {
      if (onlyKeptRows && !unitKept(unitTags.get(u.id) ?? [], filterOptions)) return false;
      if (!q) return true;
      return (
        u.plain.toLocaleLowerCase().includes(q) ||
        u.name.toLocaleLowerCase().includes(q) ||
        u.style.toLocaleLowerCase().includes(q)
      );
    });
  }, [units, search, onlyKeptRows, unitTags, filterOptions]);

  const loadText = (name: string, text: string, pathValue: string | null) => {
    const parsed = parseSubtitles(text, name);
    if (!parsed || parsed.cues.length === 0) {
      setError(t("subs.notSubtitles"));
      return;
    }
    setDoc(parsed);
    setFileName(name);
    setFilePath(pathValue);
    setTarget(parsed.format);
    setOverrides({});
    setSelected(new Set());
    setError(null);
    setStatus(t("subs.loaded", { name, n: String(parsed.cues.length) }));
  };

  const openFile = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await window.transcribator.openDocument();
      if (!res.ok) {
        if (!res.canceled) setError(res.error);
        return;
      }
      loadText(res.name, res.text, res.path);
    } finally {
      setBusy(false);
    }
  };

  const loadDropped = async (files: FileList) => {
    const file = files[0];
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      const extracted = await window.transcribator.extractDocument(
        file.name,
        await file.arrayBuffer(),
      );
      if (!extracted.ok) {
        setError(extracted.error);
        return;
      }
      loadText(file.name, extracted.text, electronPath(file));
    } finally {
      setBusy(false);
    }
  };

  const patchTag = (id: string, patch: Partial<SubTag>) =>
    setTags((prev) => prev.map((tag) => (tag.id === id ? { ...tag, ...patch } : tag)));

  const patchRule = (tagId: string, ruleId: string, patch: Partial<CueRule>) =>
    setTags((prev) =>
      prev.map((tag) =>
        tag.id === tagId
          ? { ...tag, rules: tag.rules.map((r) => (r.id === ruleId ? { ...r, ...patch } : r)) }
          : tag,
      ),
    );

  const addRule = (tagId: string) =>
    setTags((prev) =>
      prev.map((tag) =>
        tag.id === tagId
          ? {
              ...tag,
              rules: [...tag.rules, { id: newSubId("r"), kind: "contains", value: "", negate: false }],
            }
          : tag,
      ),
    );

  const removeRule = (tagId: string, ruleId: string) =>
    setTags((prev) =>
      prev.map((tag) =>
        tag.id === tagId ? { ...tag, rules: tag.rules.filter((r) => r.id !== ruleId) } : tag,
      ),
    );

  const addTag = () => {
    const tag: SubTag = {
      id: newSubId("tag"),
      name: t("subs.newTag"),
      color: "#5b9bd5",
      match: "all",
      rules: [],
      prefix: "",
      suffix: "",
    };
    setTags((prev) => [...prev, tag]);
    setEditingTag(tag.id);
  };

  const removeTag = (id: string) => {
    setTags((prev) => prev.filter((tag) => tag.id !== id));
    setFilterTags((prev) => prev.filter((x) => x !== id));
    if (editingTag === id) setEditingTag(null);
  };

  const resetTags = () => {
    setTags(defaultSubTags());
    setFilterTags(["tag_upper"]);
    setEditingTag(null);
  };

  const toggleFilterTag = (id: string) =>
    setFilterTags((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));

  const setOverride = (unitIds: string[], tagId: string, value: boolean | null) =>
    setOverrides((prev) => {
      const next = { ...prev };
      for (const id of unitIds) {
        const forUnit = { ...(next[id] ?? {}) };
        if (value === null) delete forUnit[tagId];
        else forUnit[tagId] = value;
        next[id] = forUnit;
      }
      return next;
    });

  const toggleUnitTag = (unitId: string, tagId: string) => {
    const has = (unitTags.get(unitId) ?? []).includes(tagId);
    setOverride([unitId], tagId, !has);
  };

  const toggleSelected = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const selectVisible = () => setSelected(new Set(visibleUnits.map((u) => u.id)));

  const suggestedName = () => {
    const base = fileName ? baseName(fileName) : "subtitles";
    const prefixed = base.startsWith("hard.") ? base : `hard.${base}`;
    return `${prefixed}.${target}`;
  };

  const saveAs = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await window.transcribator.savePlainText(suggestedName(), output);
      if (!res.ok) {
        if (!res.canceled) setError(res.error);
        return;
      }
      setStatus(t("subs.saved", { path: res.path }));
    } finally {
      setBusy(false);
    }
  };

  const saveInPlace = async () => {
    if (!filePath || !doc) return;
    if (!window.confirm(t("subs.overwriteConfirm", { name: fileName ?? filePath }))) return;
    setBusy(true);
    setError(null);
    try {
      const res = await window.transcribator.writeText(filePath, output);
      if (!res.ok) {
        if (!res.canceled) setError(res.error);
        return;
      }
      setStatus(t("subs.saved", { path: res.path }));
    } finally {
      setBusy(false);
    }
  };

  const tagById = (id: string) => tags.find((tag) => tag.id === id);
  const selectedIds = [...selected];

  return (
    <div className="subs-rebuild">
      <div className="tool-toolbar">
        <div className="row-actions">
          <button type="button" className="btn" disabled={busy} onClick={() => void openFile()}>
            {t("subs.open")}
          </button>
          <button
            type="button"
            className="btn"
            disabled={busy || !output}
            onClick={() => void navigator.clipboard.writeText(output)}
          >
            {t("subs.copy")}
          </button>
          <button
            type="button"
            className="btn primary"
            disabled={busy || !doc}
            onClick={() => void saveAs()}
          >
            {t("subs.saveAs")}
          </button>
          <button
            type="button"
            className="btn"
            disabled={busy || !filePath || !doc || target !== doc.format}
            onClick={() => void saveInPlace()}
            title={t("subs.saveInPlaceHint")}
          >
            {t("subs.saveInPlace")}
          </button>
        </div>
        <span className="hint">
          {doc
            ? t("subs.summary", {
                name: fileName ?? "",
                format: doc.format.toUpperCase(),
                total: String(units.length),
                kept: String(keptCount),
              })
            : t("subs.noFile")}
        </span>
      </div>

      {error && <p className="error-text">{error}</p>}
      {status && !error && <p className="hint">{status}</p>}

      <div className="tool-block subs-tags">
        <div className="subs-tags-head">
          <h3>{t("subs.tagsTitle")}</h3>
          <div className="row-actions">
            <button type="button" className="btn btn-sm" onClick={addTag}>
              {t("subs.addTag")}
            </button>
            <button type="button" className="btn btn-sm" onClick={resetTags}>
              {t("subs.resetTags")}
            </button>
          </div>
        </div>
        <p className="hint">{t("subs.tagsHint")}</p>
        <div className="subs-tag-list">
          {tags.map((tag) => (
            <div className="subs-tag" key={tag.id} style={{ borderColor: tag.color }}>
              <div className="subs-tag-row">
                <span className="subs-tag-dot" style={{ background: tag.color }} />
                <strong className="subs-tag-name">{tag.name}</strong>
                <span className="hint">{t("subs.tagCount", { n: String(tagCounts[tag.id] ?? 0) })}</span>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => setEditingTag(editingTag === tag.id ? null : tag.id)}
                >
                  {editingTag === tag.id ? t("subs.done") : t("subs.edit")}
                </button>
              </div>
              {editingTag === tag.id && (
                <div className="subs-tag-editor">
                  <div className="subs-tag-row">
                    <input
                      value={tag.name}
                      onChange={(e) => patchTag(tag.id, { name: e.target.value })}
                      aria-label={t("subs.tagName")}
                      placeholder={t("subs.tagName")}
                    />
                    <input
                      type="color"
                      value={tag.color}
                      onChange={(e) => patchTag(tag.id, { color: e.target.value })}
                      aria-label={t("subs.tagColor")}
                    />
                    <select
                      value={tag.match}
                      onChange={(e) => patchTag(tag.id, { match: e.target.value as SubTag["match"] })}
                    >
                      <option value="all">{t("subs.matchAll")}</option>
                      <option value="any">{t("subs.matchAny")}</option>
                    </select>
                    <button type="button" className="btn btn-sm" onClick={() => removeTag(tag.id)}>
                      {t("subs.deleteTag")}
                    </button>
                  </div>
                  {tag.rules.map((rule) => (
                    <div className="subs-tag-row subs-rule" key={rule.id}>
                      <select
                        value={rule.kind}
                        onChange={(e) =>
                          patchRule(tag.id, rule.id, { kind: e.target.value as CueRuleKind })
                        }
                      >
                        {CUE_RULE_KINDS.map((kind) => (
                          <option key={kind} value={kind}>
                            {t(`subs.rule_${kind}`)}
                          </option>
                        ))}
                      </select>
                      {RULES_WITH_VALUE.has(rule.kind) && (
                        <input
                          value={rule.value}
                          onChange={(e) => patchRule(tag.id, rule.id, { value: e.target.value })}
                          placeholder={t(`subs.ruleValue_${rule.kind}`)}
                          spellCheck={false}
                        />
                      )}
                      <label className="check-row">
                        <input
                          type="checkbox"
                          checked={rule.negate}
                          onChange={(e) => patchRule(tag.id, rule.id, { negate: e.target.checked })}
                        />
                        {t("subs.negate")}
                      </label>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => removeRule(tag.id, rule.id)}
                        title={t("subs.removeRule")}
                      >
                        ×
                      </button>
                    </div>
                  ))}
                  <div className="subs-tag-row">
                    <button type="button" className="btn btn-sm" onClick={() => addRule(tag.id)}>
                      {t("subs.addRule")}
                    </button>
                    <span className="hint">{t("subs.markText")}</span>
                    <input
                      className="subs-affix"
                      value={tag.prefix}
                      onChange={(e) => patchTag(tag.id, { prefix: e.target.value })}
                      placeholder={t("subs.prefix")}
                      spellCheck={false}
                    />
                    <input
                      className="subs-affix"
                      value={tag.suffix}
                      onChange={(e) => patchTag(tag.id, { suffix: e.target.value })}
                      placeholder={t("subs.suffix")}
                      spellCheck={false}
                    />
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      </div>

      <div className="tool-block subs-filter">
        <h3>{t("subs.rebuildTitle")}</h3>
        <div className="subs-tag-row">
          <select value={mode} onChange={(e) => setMode(e.target.value as FilterMode)}>
            <option value="only">{t("subs.modeOnly")}</option>
            <option value="exclude">{t("subs.modeExclude")}</option>
            <option value="all">{t("subs.modeAll")}</option>
          </select>
          {tags.map((tag) => (
            <label
              key={tag.id}
              className={`subs-chip${filterTags.includes(tag.id) ? " is-on" : ""}`}
              style={{ borderColor: tag.color }}
            >
              <input
                type="checkbox"
                checked={filterTags.includes(tag.id)}
                onChange={() => toggleFilterTag(tag.id)}
                disabled={mode === "all"}
              />
              {tag.name}
            </label>
          ))}
        </div>
        <div className="subs-tag-row">
          <label className="check-row">
            <input
              type="checkbox"
              checked={splitLines}
              onChange={(e) => {
                setSplitLines(e.target.checked);
                setOverrides({});
                setSelected(new Set());
              }}
            />
            {t("subs.splitLines")}
          </label>
          <label className="check-row">
            <input
              type="checkbox"
              checked={applyMarks}
              onChange={(e) => setApplyMarks(e.target.checked)}
            />
            {t("subs.applyMarks")}
          </label>
          <span className="pane-title">{t("subs.target")}</span>
          <select value={target} onChange={(e) => setTarget(e.target.value as SubFormat)}>
            <option value="srt">SRT</option>
            <option value="vtt">VTT</option>
            <option value="ass">ASS</option>
          </select>
        </div>
      </div>

      <div
        className={`convert-dropzone ${dragOver ? "is-dragover" : ""}`}
        onDragEnter={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={(e) => {
          if (e.currentTarget === e.target) setDragOver(false);
        }}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          void loadDropped(e.dataTransfer.files);
        }}
      >
        <p className="hint convert-drop-hint">{t("subs.dropHint")}</p>

        {doc && (
          <>
            <div className="markers-toolbar">
              <input
                className="markers-filter"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={t("subs.search")}
                spellCheck={false}
              />
              <label className="check-row">
                <input
                  type="checkbox"
                  checked={onlyKeptRows}
                  onChange={(e) => setOnlyKeptRows(e.target.checked)}
                />
                {t("subs.onlyKeptRows")}
              </label>
              <button type="button" className="btn btn-sm" onClick={selectVisible}>
                {t("subs.selectVisible")}
              </button>
              <button
                type="button"
                className="btn btn-sm"
                disabled={selected.size === 0}
                onClick={() => setSelected(new Set())}
              >
                {t("subs.clearSelection")}
              </button>
            </div>
            {selected.size > 0 && (
              <div className="subs-bulk">
                <span className="hint">{t("subs.selectedCount", { n: String(selected.size) })}</span>
                {tags.map((tag) => (
                  <span className="subs-bulk-tag" key={tag.id}>
                    <span className="subs-tag-dot" style={{ background: tag.color }} />
                    {tag.name}
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => setOverride(selectedIds, tag.id, true)}
                      title={t("subs.markSelected")}
                    >
                      +
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => setOverride(selectedIds, tag.id, false)}
                      title={t("subs.unmarkSelected")}
                    >
                      −
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => setOverride(selectedIds, tag.id, null)}
                      title={t("subs.autoSelected")}
                    >
                      ↺
                    </button>
                  </span>
                ))}
              </div>
            )}
            <div className="markers-table-wrap">
              <table className="markers-table subs-table">
                <thead>
                  <tr>
                    <th />
                    <th>#</th>
                    <th>{t("subs.colStart")}</th>
                    <th>{t("subs.colEnd")}</th>
                    <th>{t("subs.colText")}</th>
                    <th>{t("subs.colTags")}</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleUnits.slice(0, MAX_ROWS).map((unit) => {
                    const ids = unitTags.get(unit.id) ?? [];
                    const kept = unitKept(ids, filterOptions);
                    return (
                      <tr
                        key={unit.id}
                        className={`${kept ? "" : "is-dropped"}${
                          selected.has(unit.id) ? " is-selected" : ""
                        }`}
                      >
                        <td>
                          <input
                            type="checkbox"
                            checked={selected.has(unit.id)}
                            onChange={() => toggleSelected(unit.id)}
                          />
                        </td>
                        <td className="subs-num">
                          {unit.cueIndex + 1}
                          {unit.lineIndex !== null ? `.${unit.lineIndex + 1}` : ""}
                        </td>
                        <td className="subs-time">{msLabel(unit.startMs)}</td>
                        <td className="subs-time">{msLabel(unit.endMs)}</td>
                        <td className="subs-text">
                          {unit.name && <span className="subs-actor">{unit.name}: </span>}
                          {unit.plain}
                        </td>
                        <td className="subs-tags-cell">
                          {tags.map((tag) => {
                            const on = ids.includes(tag.id);
                            const forced = overrides[unit.id]?.[tag.id];
                            return (
                              <button
                                type="button"
                                key={tag.id}
                                className={`subs-tag-chip${on ? " is-on" : ""}${
                                  forced !== undefined ? " is-manual" : ""
                                }`}
                                style={on ? { background: tag.color, borderColor: tag.color } : { borderColor: tag.color }}
                                onClick={() => toggleUnitTag(unit.id, tag.id)}
                                title={forced !== undefined ? t("subs.manualMark") : t("subs.autoMark")}
                              >
                                {tagById(tag.id)?.name}
                              </button>
                            );
                          })}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {visibleUnits.length > MAX_ROWS && (
              <p className="hint">{t("subs.rowsCapped", { n: String(MAX_ROWS) })}</p>
            )}
          </>
        )}
      </div>

      {doc && (
        <details className="markers-raw">
          <summary>{t("subs.outputPreview")}</summary>
          <pre>{output}</pre>
        </details>
      )}
    </div>
  );
}
