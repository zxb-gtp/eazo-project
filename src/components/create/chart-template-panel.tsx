"use client";

import { useTranslation } from "react-i18next";
import type { ChartTemplateState, DemoChartMode, DemoNoteStyle } from "@/lib/tracks/demo-track";

interface ChartTemplatePanelProps {
  tpl: ChartTemplateState;
  onChange: (next: ChartTemplateState) => void;
  hidden?: boolean;
}

export function ChartTemplatePanel({ tpl, onChange, hidden = false }: ChartTemplatePanelProps) {
  const { t } = useTranslation();
  const modeName = tpl.mode === "lane" ? t("feed.modeLane") : tpl.mode === "trackless" ? t("feed.modeTrackless") : t("feed.modeRing");
  const styleLabel =
    tpl.noteStyle === "dot" ? t("feed.styleDot") : tpl.noteStyle === "hold" ? t("feed.styleHold") : t("feed.styleMixed");
  const laneText =
    tpl.mode === "lane"
      ? t("feed.laneCountLabel", { lanes: tpl.lanes })
      : tpl.mode === "trackless"
        ? t("feed.laneDirLabel")
        : t("feed.laneSectorLabel");

  const modeOpts: { value: DemoChartMode; label: string }[] = [
    { value: "lane", label: t("feed.modeLane") },
    { value: "trackless", label: t("feed.modeTrackless") },
    { value: "ring", label: t("feed.modeRing") },
  ];
  const laneOpts = [4, 6, 8];
  const styleOpts: { value: DemoNoteStyle; label: string }[] = [
    { value: "dot", label: t("feed.styleDot") },
    { value: "hold", label: t("feed.styleHold") },
    { value: "mixed", label: t("feed.styleMixed") },
  ];

  return (
    <div className="template-block" id="template-block" hidden={hidden} data-el="template-block">
      <div className="field-head" style={{ marginBottom: "0" }}>
        <span className="field-label">{t("create.tplLabel")}</span>
        <span className="template-summary" id="template-summary" data-el="template-summary">
          {t("create.tplSummary", { mode: modeName, lanes: laneText, style: styleLabel, difficulty: tpl.difficulty })}
        </span>
      </div>

      <div className="opt-row">
        <span>{t("create.optModeLabel")}</span>
        <div className="opt-pills" id="mode-pills">
          {modeOpts.map((opt) => (
            <button
              key={opt.value}
              type="button"
              data-mode={opt.value}
              className={tpl.mode === opt.value ? "active" : undefined}
              data-el={`tpl-mode-${opt.value}`}
              onClick={() => onChange({ ...tpl, mode: opt.value })}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      <div className="opt-row" id="lanes-row" hidden={tpl.mode !== "lane"}>
        <span>{t("create.optLanesLabel")}</span>
        <div className="opt-pills" id="lanes-pills">
          {laneOpts.map((lanes) => (
            <button
              key={lanes}
              type="button"
              data-lanes={lanes}
              className={tpl.lanes === lanes ? "active" : undefined}
              data-el={`tpl-lanes-${lanes}`}
              onClick={() => onChange({ ...tpl, lanes })}
            >
              {t("feed.laneCountLabel", { lanes })}
            </button>
          ))}
        </div>
      </div>

      <div className="opt-row">
        <span>{t("create.optNoteLabel")}</span>
        <div className="opt-pills" id="style-pills">
          {styleOpts.map((opt) => (
            <button
              key={opt.value}
              type="button"
              data-style={opt.value}
              className={tpl.noteStyle === opt.value ? "active" : undefined}
              data-el={`tpl-style-${opt.value}`}
              onClick={() => onChange({ ...tpl, noteStyle: opt.value })}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      <div className="opt-row">
        <span>{t("feed.diffWord") + " "}<b id="difficulty-val">{tpl.difficulty}</b></span>
        <input
          type="range"
          id="difficulty-range"
          min={1}
          max={12}
          value={tpl.difficulty}
          aria-label={t("create.diffRangeAria")}
          data-el="tpl-difficulty"
          onChange={(e) => onChange({ ...tpl, difficulty: Number(e.target.value) })}
        />
      </div>
    </div>
  );
}
