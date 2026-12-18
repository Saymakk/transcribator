import { useState } from "react";
import type { AssSrtPrefs, Layout } from "../shared/types";
import { videoSupportHint } from "../shared/videoFormats";
import { useLocale } from "../i18n/LocaleContext";
import { ConvertPage } from "./ConvertPage";
import { MarkersPage } from "./MarkersPage";
import { SubsRebuildPanel } from "./SubsRebuildPanel";
import { VideoSubsPanel } from "./VideoSubsPanel";

type SubsTab = "rebuild" | "ass-srt" | "video" | "markers";

type Props = {
  layout: Layout;
  assSrtPrefs: AssSrtPrefs;
  onAssSrtPrefsChange: (prefs: AssSrtPrefs) => void;
};

export function SubtitlesPage({ layout, assSrtPrefs, onAssSrtPrefsChange }: Props) {
  const { t } = useLocale();
  const [tab, setTab] = useState<SubsTab>("rebuild");

  const tabs: { id: SubsTab; label: string }[] = [
    { id: "rebuild", label: t("subs.tabRebuild") },
    { id: "ass-srt", label: t("subs.tabAssSrt") },
    { id: "video", label: t("subs.tabVideo") },
    { id: "markers", label: t("subs.tabMarkers") },
  ];

  return (
    <div className="page">
      <div className="main-header">
        <div>
          <h2>{t("subs.title")}</h2>
          <p>
            {tab === "rebuild"
              ? t("subs.lead")
              : tab === "video"
                ? t("convert.videoLead", { formats: videoSupportHint() })
                : tab === "markers"
                  ? t("markers.title")
                  : t("convert.modeAssSrt")}
          </p>
        </div>
      </div>

      <div className="tool-toolbar">
        <div className="row-actions">
          {tabs.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`btn ${tab === item.id ? "active-forward" : ""}`}
              onClick={() => setTab(item.id)}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      <div hidden={tab !== "rebuild"}>
        <SubsRebuildPanel />
      </div>
      <div hidden={tab !== "ass-srt"}>
        <ConvertPage
          variant="subs"
          layout={layout}
          assSrtPrefs={assSrtPrefs}
          onAssSrtPrefsChange={onAssSrtPrefsChange}
        />
      </div>
      <div hidden={tab !== "video"}>
        <VideoSubsPanel />
      </div>
      <div hidden={tab !== "markers"}>
        <MarkersPage embedded />
      </div>
    </div>
  );
}
