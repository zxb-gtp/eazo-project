import type { ReactNode } from "react";

import { LanguageSwitcher } from "@/components/i18n/language-switcher";
import { cn } from "@/utils/utils";

type ErrorPageShellProps = {
  children: ReactNode;
  className?: string;
};

/** Midnight Neon fallback shell: deep night surface + pink/violet aurora glow. */
export function ErrorPageShell({ children, className }: ErrorPageShellProps) {
  return (
    <div
      className={cn(
        "relative flex min-h-[100dvh] flex-col items-center justify-center overflow-hidden px-6 py-16 text-[var(--ink,#F7F4FF)]",
        className,
      )}
      style={{
        background:
          "radial-gradient(circle at 50% 0%, rgba(255,61,154,.22), transparent 48%), radial-gradient(900px 520px at 90% 100%, rgba(45,226,230,.12), transparent 55%), var(--bg,#070511)",
      }}
    >
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 opacity-[0.16]"
        style={{
          backgroundImage:
            "linear-gradient(rgba(255,255,255,.14) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,.14) 1px, transparent 1px)",
          backgroundSize: "32px 32px",
          maskImage: "radial-gradient(circle at 50% 42%, black, transparent 64%)",
          WebkitMaskImage: "radial-gradient(circle at 50% 42%, black, transparent 64%)",
        }}
      />

      <header className="absolute right-4 top-4 z-10 flex items-center gap-2">
        <LanguageSwitcher />
      </header>

      <div className="neon-panel relative z-[1] w-full max-w-md rounded-[28px] p-7">{children}</div>
    </div>
  );
}
