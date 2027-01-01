"use client";

import { useTranslation } from "react-i18next";

/** Exact Demo <aside class="intro"> desktop side panel. */
export function DesktopIntro() {
  const { t } = useTranslation();

  const steps = [
    { num: 1, title: t("intro.guide1Title"), text: t("intro.guide1Text") },
    { num: 2, title: t("intro.guide2Title"), text: t("intro.guide2Text") },
    { num: 3, title: t("intro.guide3Title"), text: t("intro.guide3Text") },
    { num: 4, title: t("intro.guide4Title"), text: t("intro.guide4Text") },
  ];

  return (
    <aside className="intro" data-el="desktop-intro">
      <div className="intro-kicker"><i></i> INTERACTIVE DEMO · 2026</div>
      <h2><span>MIDNIGHT</span><span>NEON</span></h2>
      <p className="cn-title">{t("intro.cnTitle")}</p>
      <p className="lead">{t("intro.lead")}</p>
      <div className="feature-grid">
        <div className="feature-pill"><b>♫</b>{" "}{t("intro.feat1")}</div>
        <div className="feature-pill"><b>✦</b>{" "}{t("intro.feat2")}</div>
        <div className="feature-pill"><b>◎</b>{" "}{t("intro.feat3")}</div>
        <div className="feature-pill"><b>✎</b>{" "}{t("intro.feat4")}</div>
      </div>
      <div className="guide-card">
        <div className="guide-title">{t("intro.guideTitle")} <span>4 STEPS</span></div>
        <ol>
          {steps.map((s) => (
            <li key={s.num}>
              <b>{s.num}</b>
              <div><em>{s.title}</em>{s.text}</div>
            </li>
          ))}
        </ol>
        <div className="key-hints">
          <span>{t("intro.keys4Label") + " "}<kbd>D</kbd><kbd>F</kbd><kbd>J</kbd><kbd>K</kbd></span>
          <span>{t("intro.keys6Label") + " "}<kbd>S</kbd><kbd>D</kbd><kbd>F</kbd><kbd>J</kbd><kbd>K</kbd><kbd>L</kbd></span>
          <span>{t("intro.keys8Label") + " "}<kbd>A</kbd>…<kbd>;</kbd></span>
          <span>{t("intro.keysTouchLabel")}</span>
        </div>
        <p className="intro-note">{t("intro.note")}</p>
      </div>
    </aside>
  );
}
