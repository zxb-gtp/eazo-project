"use client"

import { useTheme } from "next-themes"
import { Toaster as Sonner, type ToasterProps } from "sonner"
import { CircleCheckIcon, InfoIcon, TriangleAlertIcon, OctagonXIcon, Loader2Icon } from "lucide-react"

const Toaster = ({ ...props }: ToasterProps) => {
  const { theme = "system" } = useTheme()
  // B 方向固定深色 toast；调用方仍可通过 props 覆盖 theme。
  const resolved = (theme === "system" || !theme ? "dark" : theme) as ToasterProps["theme"]

  return (
    <Sonner
      theme={resolved}
      className="toaster group"
      icons={{
        success: (
          <CircleCheckIcon className="size-4 text-[var(--success)]" />
        ),
        info: (
          <InfoIcon className="size-4 text-[var(--accent)]" />
        ),
        warning: (
          <TriangleAlertIcon className="size-4 text-[var(--accent)]" />
        ),
        error: (
          <OctagonXIcon className="size-4 text-[var(--primary)]" />
        ),
        loading: (
          <Loader2Icon className="size-4 animate-spin" />
        ),
      }}
      style={
        {
          "--normal-bg": "var(--surface)",
          "--normal-text": "var(--ink)",
          "--normal-border": "var(--line)",
          "--border-radius": "var(--r-card)",
        } as React.CSSProperties
      }
      toastOptions={{
        classNames: {
          toast: "cn-toast pointer-events-auto",
        },
        style: {
          background: "var(--surface)",
          color: "var(--ink)",
          border: "1px solid var(--line)",
          borderLeft: "3px solid var(--primary)",
          borderRadius: "var(--r-card)",
          boxShadow: "var(--shadow)",
        },
      }}
      {...props}
    />
  )
}

export { Toaster }
