"use client";

import { useRef, useState, useEffect } from "react";
import Image from "next/image";
import { LogOut, UserRound, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { auth } from "@eazo/sdk";
import { useEazo } from "@eazo/sdk/react";
import type { User } from "@eazo/sdk";

export function UserBadge() {
  const { t } = useTranslation();
  const user = useEazo((s) => s.auth.user);
  const loading = useEazo((s) => s.auth.loading);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handle(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", handle);
    return () => document.removeEventListener("mousedown", handle);
  }, []);

  if (loading) {
    return (
      <div className="flex h-9 items-center rounded-full border border-white/10 bg-white/[0.05] px-3">
        <div className="size-4 animate-spin rounded-full border-2 border-white/15 border-t-neon-pink" />
      </div>
    );
  }

  if (!user) {
    return (
      <button
        onClick={() => {
          auth.login().catch(() => undefined);
        }}
        className="flex h-9 items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.05] px-2.5 text-xs font-bold text-neon-ink transition-colors hover:border-[rgba(255,61,154,.4)] hover:bg-[rgba(255,61,154,.1)]"
        data-el="user-sign-in"
      >
        <UserRound className="h-3.5 w-3.5 shrink-0 text-neon-pink" aria-hidden />
        <span>{t("common.signIn")}</span>
      </button>
    );
  }

  return (
    <div ref={ref} className="relative">
      <BadgeTrigger user={user} onClick={() => setOpen((v) => !v)} open={open} />
      {open && (
        <DropdownPanel user={user} onClose={() => setOpen(false)} userIdLabel={t("common.userId")}>
          <button
            onClick={() => {
              auth.logout();
              setOpen(false);
            }}
            className="flex min-h-10 w-full items-center gap-2 rounded-xl px-2.5 py-2 text-xs font-semibold text-[var(--muted)] transition-colors hover:bg-white/[0.06] hover:text-neon-ink"
          >
            <LogOut className="h-3.5 w-3.5" />
            {t("common.signOut")}
          </button>
        </DropdownPanel>
      )}
    </div>
  );
}

function BadgeTrigger({ user, onClick, open }: { user: User; onClick: () => void; open: boolean }) {
  return (
    <button
      onClick={onClick}
      aria-expanded={open}
      className="flex h-9 items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.05] py-1 pl-1 pr-2.5 transition-colors hover:border-[rgba(45,226,230,.35)]"
      data-el="user-badge-trigger"
    >
      <Avatar user={user} size={24} />
      <span className="max-w-[68px] truncate text-xs font-bold text-neon-ink">
        {user.name ?? user.email ?? user.id}
      </span>
    </button>
  );
}

function DropdownPanel({
  user,
  onClose,
  userIdLabel,
  children,
}: {
  user: User;
  onClose: () => void;
  userIdLabel: string;
  children?: React.ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <div
      className="absolute right-0 top-full z-50 mt-2 w-64 overflow-hidden rounded-2xl border p-0 shadow-2xl backdrop-blur-xl"
      style={{ background: "var(--popover)", borderColor: "var(--line)", color: "var(--ink)" }}
    >
      <div className="flex items-start justify-between gap-3 px-4 py-4">
        <div className="flex min-w-0 items-center gap-3">
          <Avatar user={user} size={40} />
          <div className="min-w-0">
            <p className="truncate text-sm font-bold text-neon-ink">{user.name ?? "—"}</p>
            {user.email && (
              <p className="truncate text-xs text-[var(--muted)]">{user.email}</p>
            )}
          </div>
        </div>
        <button
          onClick={onClose}
          aria-label={t("common.close")}
          className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[var(--muted)] hover:bg-white/5 hover:text-neon-ink"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="border-t border-white/[0.07] px-4 py-3 text-xs text-[var(--muted)] space-y-1.5">
        <Row label={userIdLabel} value={user.id} mono />
      </div>

      {children && <div className="border-t border-white/[0.07] px-3 py-2">{children}</div>}
    </div>
  );
}

function Avatar({ user, size }: { user: User; size: number }) {
  if (user.avatarUrl) {
    const avatarSrc = user.avatarUrl.startsWith("//")
      ? `https:${user.avatarUrl}`
      : user.avatarUrl;
    return (
      <Image
        src={avatarSrc}
        alt={user.name ?? "avatar"}
        width={size}
        height={size}
        className="rounded-full object-cover ring-2 ring-white/15"
        style={{ width: size, height: size }}
      />
    );
  }
  return (
    <div
      className="flex shrink-0 items-center justify-center rounded-full font-bold"
      style={{
        width: size,
        height: size,
        fontSize: size * 0.42,
        background: "linear-gradient(135deg, rgba(255,61,154,.22), rgba(45,226,230,.22))",
        color: "#ff7ab8",
      }}
    >
      {(user.name ?? user.email ?? "?")[0].toUpperCase()}
    </div>
  );
}

function Row({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <span className="shrink-0 opacity-75">{label}</span>
      <span className={`truncate text-right text-neon-ink ${mono ? "font-mono" : ""}`}>
        {value}
      </span>
    </div>
  );
}
