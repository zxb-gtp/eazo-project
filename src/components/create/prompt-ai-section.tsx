"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { RefObject } from "react";
import { useTranslation } from "react-i18next";
import { expandPromptIdea } from "@/lib/api/text-assist";
import {
  buildPromptExpansion,
  buildSmartChips,
  type PromptChip,
  type PromptExpansion,
} from "@/lib/create/prompt-copilot";
import { showDemoToast } from "@/components/layout/demo-toast";
import { resolveGenerationErrorText } from "@/lib/create/gen-error-text";

interface PromptAiSectionProps {
  prompt: string;
  voice: "vocal" | "instrumental";
  demoMode: boolean;
  disabled?: boolean;
  promptRef: RefObject<HTMLTextAreaElement | null>;
  onApplyPrompt: (text: string) => void;
  onAdoptWithLyrics: (appliedText: string) => Promise<void> | void;
}

/**
 * Reference-aligned prompt copilot:
 * - Smart chips subhead (label + 换一批 ↻) and #example-chips (4 chips, refresh cycles).
 * - "✦ AI 补全灵感" opens #prompt-ai-preview (3 tabs, apply / apply+lyrics / undo).
 * - Demo mode builds the preview locally after 480 ms; production can use the text model.
 */
export function PromptAiSection({
  prompt,
  voice,
  demoMode,
  disabled = false,
  promptRef,
  onApplyPrompt,
  onAdoptWithLyrics,
}: PromptAiSectionProps) {
  const { t } = useTranslation();
  const [loading, setLoading] = useState(false);
  const [preview, setPreview] = useState<PromptExpansion | null>(null);
  const [activeIdx, setActiveIdx] = useState(0);
  const [undoState, setUndoState] = useState<{ backup: string; applied: string } | null>(null);
  const [aiChips, setAiChips] = useState<PromptChip[] | null>(null);
  const [aiChipsSource, setAiChipsSource] = useState("");
  const [chipsNav, setChipsNav] = useState<{ input: string; offset: number }>({ input: "", offset: 0 });

  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const seqRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      seqRef.current += 1;
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  const chips = useMemo(() => {
    const offset = chipsNav.input === prompt ? chipsNav.offset : 0;
    return buildSmartChips(prompt, offset, { voice, aiChips, aiChipsSource });
  }, [prompt, voice, aiChips, aiChipsSource, chipsNav]);

  const currentTab = preview ? preview.tabs[Math.min(activeIdx, preview.tabs.length - 1)] : null;
  const showUndo = Boolean(undoState && prompt === undoState.applied);
  const stale = Boolean(preview && prompt.trim() !== preview.sourceText);
  const canRun = prompt.trim().length >= 2 && !loading && !disabled;

  // After the preview appears, nudge the scroll container if it sits under the bottom nav.
  useEffect(() => {
    if (!preview) return;
    const handle = setTimeout(() => {
      const box = document.getElementById("prompt-ai-preview");
      const sc = document.getElementById("app-body");
      const nav = document.querySelector(".bottom-nav");
      if (!box || !sc) return;
      const r = box.getBoundingClientRect();
      const navRect = nav ? nav.getBoundingClientRect() : null;
      const safeBottom = (navRect ? navRect.top : window.innerHeight) - 10;
      if (r.bottom > safeBottom) sc.scrollBy({ top: r.bottom - safeBottom, behavior: "smooth" });
    }, 60);
    return () => clearTimeout(handle);
  }, [preview]);

  function handleExpand() {
    if (loading) return;
    const val = prompt.trim();
    if (val.length < 2) {
      showDemoToast(t("create.lyricFlow.promptTooShortToast"));
      promptRef.current?.focus();
      return;
    }
    const seq = ++seqRef.current;
    setLoading(true);
    setChipsNav({ input: prompt, offset: 0 });
    setAiChips(null);
    setAiChipsSource("");
    if (timerRef.current) clearTimeout(timerRef.current);

    const finish = (
      data: PromptExpansion,
      localChips: PromptChip[]
    ) => {
      if (!mountedRef.current || seq !== seqRef.current) return;
      setLoading(false);
      timerRef.current = null;
      setPreview(data);
      const rec = data.tabs.findIndex((tab) => tab.recommended);
      setActiveIdx(rec >= 0 ? rec : 0);
      setAiChips(localChips);
      setAiChipsSource(val);
    };

    if (demoMode) {
      timerRef.current = setTimeout(() => {
        const local = buildPromptExpansion(val, voice);
        finish(local, local.aiChips);
      }, 480);
      return;
    }

    void (async () => {
      try {
        const out = await expandPromptIdea({ prompt: val, makeInstrumental: voice !== "vocal" });
        if (!mountedRef.current || seq !== seqRef.current) return;
        const local = buildPromptExpansion(val, voice);
        if (!out.tabs.length) throw new Error("empty_tabs");
        finish(
          {
            sourceText: val,
            tabs: out.tabs.slice(0, 3).map((tab) => ({
              label: tab.label,
              recommended: tab.recommended,
              bpm: tab.bpm,
              badges: tab.badges,
              text: tab.text,
              tags: tab.tags,
            })),
            voiceSettingNote: out.voiceSettingNote || local.voiceSettingNote,
            aiChips: local.aiChips,
          },
          local.aiChips
        );
      } catch (err) {
        if (!mountedRef.current || seq !== seqRef.current) return;
        setLoading(false);
        const rawCode = err instanceof Error ? err.message : "";
        const code = rawCode.startsWith("text_ai_") ? rawCode : "text_ai_unavailable";
        showDemoToast(resolveGenerationErrorText(t, { code }));
      }
    })();
  }

  function closePreview() {
    setPreview(null);
  }

  function applyPromptPreview(withLyrics: boolean) {
    if (!preview) return;
    const cur = preview.tabs[Math.min(activeIdx, preview.tabs.length - 1)] || preview.tabs[0];
    if (!cur) return;
    const oldVal = prompt;
    const applied = cur.text.slice(0, 500);
    if (oldVal.trim() !== cur.text.trim()) {
      setUndoState({ backup: oldVal, applied });
    }
    seqRef.current += 1;
    if (timerRef.current) clearTimeout(timerRef.current);
    setLoading(false);
    setAiChips(null);
    setAiChipsSource("");
    setChipsNav({ input: applied, offset: 0 });
    setPreview(null);
    onApplyPrompt(applied);

    if (withLyrics) {
      void onAdoptWithLyrics(applied);
      return;
    }
    showDemoToast(t("create.lyricFlow.adoptToast"));
    requestAnimationFrame(() => promptRef.current?.focus({ preventScroll: true }));
  }

  function handleUndo() {
    if (!undoState) return;
    if (prompt !== undoState.applied) {
      showDemoToast(t("create.lyricFlow.undoBlockedToast"));
      setUndoState(null);
      return;
    }
    onApplyPrompt(undoState.backup);
    setUndoState(null);
    showDemoToast(t("create.lyricFlow.undoDoneToast"));
  }

  function handleChipClick(chip: PromptChip) {
    setAiChips(null);
    setAiChipsSource("");
    setUndoState(null);
    onApplyPrompt(chip.text);
    requestAnimationFrame(() => promptRef.current?.focus({ preventScroll: true }));
  }

  function handleRefreshChips() {
    const offset = chipsNav.input === prompt ? chipsNav.offset : 0;
    setAiChips(null);
    setAiChipsSource("");
    setChipsNav({ input: prompt, offset: offset + 1 });
  }

  return (
    <>
      <div className="prompt-ai-bar" data-el="prompt-ai-bar">
        <button
          type="button"
          className={loading ? "prompt-ai-btn loading" : "prompt-ai-btn"}
          id="prompt-ai-fill-btn"
          data-el="prompt-ai-expand"
          disabled={!canRun}
          title="先写至少两个字，再让 AI 补全"
          onClick={handleExpand}
        >
          {loading ? t("create.lyricFlow.promptExpanding") : t("create.lyricFlow.promptExpandBtn")}
        </button>
        {" "}
        <span className="prompt-ai-tip" id="prompt-ai-tip" hidden={showUndo}>
          {t("create.lyricFlow.promptTip")}
        </span>
        {" "}
        <button
          type="button"
          className="prompt-undo-btn"
          id="prompt-undo-btn"
          data-el="prompt-undo"
          hidden={!showUndo}
          onClick={handleUndo}
        >
          {t("create.lyricFlow.promptUndoBtn")}
        </button>
      </div>

      <div className="prompt-ai-preview" id="prompt-ai-preview" hidden={!preview || !currentTab} data-el="prompt-ai-preview">
        {preview && currentTab ? (
          <>
            <div className="pa-preview-head">
              <div className="pa-title">
                {t("create.lyricFlow.previewTitle")}
                <span>{t("create.lyricFlow.previewSub", { prompt: preview.sourceText.slice(0, 24) })}</span>
              </div>
              <button
                type="button"
                className="pa-close"
                data-pa-act="close"
                aria-label={t("create.lyricFlow.closePreviewAria")}
                onClick={closePreview}
              >
                ✕
              </button>
            </div>
            <div className="pa-tabs" role="tablist" aria-label={t("create.lyricFlow.previewTabsAria")}>
              {preview.tabs.map((tab, i) => (
                <button
                  key={`${tab.label}-${i}`}
                  type="button"
                  role="tab"
                  aria-selected={i === activeIdx ? "true" : "false"}
                  className={i === activeIdx ? "active" : undefined}
                  data-pa-tab={i}
                  onClick={() => setActiveIdx(i)}
                >
                  {tab.label}
                  {tab.recommended ? <i className="pa-rec">{t("create.lyricFlow.previewRecommended")}</i> : null}
                </button>
              ))}
            </div>
            <div className="pa-body">
              <div className="pa-badges">
                {currentTab.badges.map((b, i) => (
                  <span key={`${b}-${i}`}>{b}</span>
                ))}
              </div>
              <p className="pa-text" id="pa-current-text">{currentTab.text}</p>
              <p className="pa-foot">{t("create.lyricFlow.previewFoot", { voice: preview.voiceSettingNote })}</p>
            </div>
            <div className="pa-actions">
              <button
                type="button"
                className="pa-apply-primary"
                data-pa-act="apply"
                data-el="prompt-ai-apply"
                onClick={() => applyPromptPreview(false)}
              >
                {t("create.lyricFlow.adoptBtn")}
              </button>
              <button
                type="button"
                className="pa-apply-ghost"
                data-pa-act="apply-lyrics"
                data-el="prompt-ai-apply-lyrics"
                onClick={() => applyPromptPreview(true)}
              >
                {t("create.lyricFlow.adoptLyricsBtn")}
              </button>
            </div>
            <p className="pa-stale" id="prompt-ai-stale" hidden={prompt.trim() === preview.sourceText}>
              {t("create.lyricFlow.previewStale")}
            </p>
          </>
        ) : null}
      </div>

      <div className="chips-subhead">
        <span id="example-chips-label">{chips.label}</span>
        <button
          type="button"
          id="example-chips-refresh"
          aria-label="换一批灵感"
          onClick={handleRefreshChips}
        >
          {"换一批 ↻"}
        </button>
      </div>
      <div className="example-chips" id="example-chips">
        {chips.chips.map((chip, i) => (
          <button
            key={`${chip.label}-${i}`}
            type="button"
            className={chips.ai ? "ai-chip" : undefined}
            data-prompt={chip.text}
            title={chip.text}
            data-el={`prompt-example-${i + 1}`}
            onClick={() => handleChipClick(chip)}
          >
            {chip.label}
          </button>
        ))}
      </div>
    </>
  );
}
