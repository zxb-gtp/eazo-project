"use client";

import { useTranslation } from "react-i18next";

interface GameToggleRowProps {
  value: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
}

/** "生成节奏游玩" switch (HTML blueprint #game-switch-row): gameEnabled is independent of vocals. */
export function GameToggleRow({ value, onChange, disabled = false }: GameToggleRowProps) {
  const { t } = useTranslation();
  return (
    <div className="game-switch-row" id="game-switch-row" data-el="game-switch-row">
      <div className="game-switch-text">
        <b>{t("create.lyricFlow.gameSwitchTitle")}</b>
        <small id="game-switch-desc">
          {value ? t("create.lyricFlow.gameSwitchDescOn") : t("create.lyricFlow.gameSwitchDescOff")}
        </small>
      </div>
      <button
        type="button"
        className={value ? "toggle-switch on" : "toggle-switch"}
        id="game-toggle"
        role="switch"
        aria-checked={value ? "true" : "false"}
        aria-label={t("create.lyricFlow.gameSwitchTitle")}
        data-el="game-toggle"
        disabled={disabled}
        onClick={() => onChange(!value)}
      >
        <span className="toggle-knob"></span>
      </button>
    </div>
  );
}
