import type { ReactNode } from "react";

import { LanguageSwitcher } from "@/components/i18n/language-switcher";
import { cn } from "@/utils/utils";

type ErrorPageShellProps = {
  children: ReactNode;
  className?: string;
};

/** B 华为音乐深色沉浸风：深黑底 + 顶部红色氛围光 + 黑胶同心圆质感。 */
export function ErrorPageShell({ children, className }: ErrorPageShellProps) {
  return (
    <div
      className={cn(
        "relative flex min-h-[100dvh] flex-col items-center justify-center overflow-hidden px-6 py-16 text-[var(--ink,#FFFFFF)]",
        className,
      )}
      style={{
        background:
          "radial-gradient(circle at 50% 0%, rgba(230,0,18,.28), transparent 46%), radial-gradient(900px 520px at 14% -8%, #221014 0%, var(--bg,#0C0C0E) 68%), var(--bg,#0C0C0E)",
      }}
    >
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 opacity-[0.22]"
        style={{
          backgroundImage:
            "repeating-radial-gradient(circle at 50% 42%, rgba(255,255,255,.10) 0 1px, transparent 1px 7px)",
          maskImage: "radial-gradient(circle at 50% 42%, black, transparent 62%)",
          WebkitMaskImage: "radial-gradient(circle at 50% 42%, black, transparent 62%)",
        }}
      />
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 opacity-[0.4]"
        style={{
          backgroundImage: "repeating-linear-gradient(0deg, transparent 0 7px, rgba(230,0,18,.035) 8px 9px)",
        }}
      />

      <header className="absolute right-4 top-4 z-10 flex items-center gap-2">
        <LanguageSwitcher />
      </header>

      <div className="relative z-[1] w-full max-w-md">{children}</div>
    </div>
  );
}
