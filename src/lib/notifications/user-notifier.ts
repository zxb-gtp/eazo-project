import type { GenerationJobStatus } from "@/lib/db/schema/generation-jobs";

export type FinishedGenerationStatus = Extract<
  GenerationJobStatus,
  "succeeded" | "failed" | "canceled"
>;

/** Payload delivered through the platform-agnostic per-user notification port. */
export type UserNotificationPayload = {
  type: "generation_finished";
  jobId: string;
  status: FinishedGenerationStatus;
  errorCode: string | null;
};

/**
 * Per-user notification port (design: "应用内提醒 + 平台无关 notifyUser 端口").
 * V1 has no directed push channel: results stay queryable through
 * GET /api/generations/pending and are acknowledged by POST /api/generations/ack.
 * When the product moves to native Android/iOS, only this port gains a push
 * adapter (device tokens + FCM/APNs); the sweeper and generation routes stay
 * unchanged.
 */
export interface UserNotifier {
  notifyUser(userId: string, payload: UserNotificationPayload): Promise<void>;
}

export type UserNotifierLogger = (
  line: string,
  payload: UserNotificationPayload & { userId: string; emittedAt: string }
) => void;

export interface UserNotifierOptions {
  logger?: UserNotifierLogger;
  now?: () => number;
}

/**
 * V1 implementation: structured log only. In-app discovery is driven by the
 * pending/ack endpoints, so this port must never throw into generation flows.
 */
export function createUserNotifier(options: UserNotifierOptions = {}): UserNotifier {
  const now = options.now ?? (() => Date.now());
  const logger: UserNotifierLogger =
    options.logger ??
    ((line, payload) => {
      console.info(line, JSON.stringify(payload));
    });
  return {
    async notifyUser(userId, payload) {
      try {
        logger(`[user-notify] ${payload.type}`, {
          ...payload,
          userId,
          emittedAt: new Date(now()).toISOString(),
        });
      } catch {
        // Notification delivery is best-effort and must not break generation.
      }
    },
  };
}
