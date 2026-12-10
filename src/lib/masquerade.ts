export const MASQUERADE_STASH_KEY = "khadayata_masquerade_admin_session";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUserId(value: string): boolean {
  return UUID_RE.test(value.trim());
}

export type MasqueradeStash = {
  adminUserId: string;
  targetUserId: string;
  targetLabel: string;
  masqueradeId: string;
  accessToken: string;
  refreshToken: string;
  stashedAt: string;
};

export type BannerState =
  | { active: false }
  | {
      active: true;
      adminUserId: string;
      targetUserId: string;
      targetLabel: string;
      masqueradeId: string;
    };

export type MasqueradeInvokeData = {
  masquerade_id?: string;
  token_hash?: string;
  error?: string;
  ok?: boolean;
} | null;

export type MasqueradeDeps = {
  getSession: () => Promise<{
    userId: string | null;
    accessToken: string | null;
    refreshToken: string | null;
  }>;
  invoke: (body: Record<string, unknown>) => Promise<{
    data: MasqueradeInvokeData;
    error: { message: string } | null;
  }>;
  verifyOtp: (args: { token_hash: string; type: "magiclink" }) => Promise<{
    error: { message: string } | null;
  }>;
  setSession: (tokens: { access_token: string; refresh_token: string }) => Promise<{
    error: { message: string } | null;
  }>;
  storage: Pick<Storage, "getItem" | "setItem" | "removeItem">;
  now?: () => string;
};

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function requiredUserId(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return isUserId(trimmed) ? trimmed : null;
}

function requiredToken(value: unknown): string | null {
  if (typeof value !== "string" || !value) return null;
  return value;
}

function requiredLabel(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

export function parseStash(raw: string | null): MasqueradeStash | null {
  if (!raw) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  const row = asRecord(parsed);
  if (!row) return null;
  const adminUserId = requiredUserId(row.adminUserId);
  const targetUserId = requiredUserId(row.targetUserId);
  const masqueradeId = requiredUserId(row.masqueradeId);
  const accessToken = requiredToken(row.accessToken);
  const refreshToken = requiredToken(row.refreshToken);
  const targetLabel = requiredLabel(row.targetLabel);
  const stashedAt = requiredToken(row.stashedAt);
  if (!adminUserId || !targetUserId || !masqueradeId || !accessToken || !refreshToken || !targetLabel || !stashedAt) {
    return null;
  }
  return {
    adminUserId,
    targetUserId,
    targetLabel,
    masqueradeId,
    accessToken,
    refreshToken,
    stashedAt,
  };
}

export function readStash(storage: Pick<Storage, "getItem">): MasqueradeStash | null {
  return parseStash(storage.getItem(MASQUERADE_STASH_KEY));
}

export function writeStash(storage: Pick<Storage, "setItem">, saved: MasqueradeStash): void {
  storage.setItem(MASQUERADE_STASH_KEY, JSON.stringify(saved));
}

export function clearStash(storage: Pick<Storage, "removeItem">): void {
  storage.removeItem(MASQUERADE_STASH_KEY);
}

export function resolveMasqueradeState(
  sessionUserId: string | null,
  saved: MasqueradeStash | null,
): { banner: BannerState; discardStash: boolean } {
  if (!saved) return { banner: { active: false }, discardStash: false };
  if (!sessionUserId || sessionUserId === saved.adminUserId || sessionUserId !== saved.targetUserId) {
    return { banner: { active: false }, discardStash: true };
  }
  return {
    banner: {
      active: true,
      adminUserId: saved.adminUserId,
      targetUserId: saved.targetUserId,
      targetLabel: saved.targetLabel,
      masqueradeId: saved.masqueradeId,
    },
    discardStash: false,
  };
}

export function syncMasqueradeState(
  sessionUserId: string | null,
  storage: Pick<Storage, "getItem" | "removeItem">,
): BannerState {
  const resolved = resolveMasqueradeState(sessionUserId, readStash(storage));
  if (resolved.discardStash) clearStash(storage);
  return resolved.banner;
}

export function masqueradeBannerCopy(targetLabel: string): { message: string; actionLabel: string } {
  const label = targetLabel.trim() || "this member";
  return {
    message: `You are acting as ${label}. Changes are saved as this member.`,
    actionLabel: "Switch back to admin",
  };
}

export function canOfferMasquerade(
  isGlobalAdmin: boolean,
  targetUserId: string | null | undefined,
  masqueradeActive: boolean,
): boolean {
  if (!isGlobalAdmin || masqueradeActive) return false;
  if (!targetUserId || !isUserId(targetUserId)) return false;
  return true;
}

export function logSafeMasqueradeSummary(saved: MasqueradeStash | null): {
  adminUserId: string | null;
  targetUserId: string | null;
  masqueradeId: string | null;
} {
  if (!saved) return { adminUserId: null, targetUserId: null, masqueradeId: null };
  return {
    adminUserId: saved.adminUserId,
    targetUserId: saved.targetUserId,
    masqueradeId: saved.masqueradeId,
  };
}

function invokeFailure(result: {
  data: MasqueradeInvokeData;
  error: { message: string } | null;
}): string | null {
  const bodyError = result.data && typeof result.data.error === "string" ? result.data.error : "";
  if (bodyError) return bodyError;
  return result.error?.message || null;
}

export async function beginMasquerade(
  deps: MasqueradeDeps,
  targetUserId: string,
  targetLabel: string,
): Promise<{ error: string | null }> {
  const trimmed = targetUserId.trim();
  if (!isUserId(trimmed)) return { error: "Enter a valid user id." };
  try {
    const session = await deps.getSession();
    if (!session.userId || !session.accessToken || !session.refreshToken) {
      return { error: "You need an active admin session to act as a member." };
    }
    if (session.userId === trimmed) {
      return { error: "You cannot act as your own account." };
    }
    const state = resolveMasqueradeState(session.userId, readStash(deps.storage));
    if (state.banner.active) {
      return { error: "Switch back to your admin account before acting as someone else." };
    }
    if (state.discardStash) clearStash(deps.storage);

    const invoked = await deps.invoke({ action: "start", target_user_id: trimmed });
    const failure = invokeFailure(invoked);
    if (failure) return { error: failure };

    const masqueradeId = (invoked.data?.masquerade_id ?? "").trim();
    const tokenHash = (invoked.data?.token_hash ?? "").trim();
    if (!isUserId(masqueradeId) || !tokenHash) {
      return { error: "Could not start masquerade." };
    }

    writeStash(deps.storage, {
      adminUserId: session.userId,
      targetUserId: trimmed,
      targetLabel: targetLabel.trim() || "this member",
      masqueradeId,
      accessToken: session.accessToken,
      refreshToken: session.refreshToken,
      stashedAt: (deps.now ?? (() => new Date().toISOString()))(),
    });

    const verified = await deps.verifyOtp({ token_hash: tokenHash, type: "magiclink" });
    if (verified.error) {
      clearStash(deps.storage);
      return { error: verified.error.message || "Could not switch into that account." };
    }
    return { error: null };
  } catch {
    clearStash(deps.storage);
    return { error: "Could not start masquerade." };
  }
}

export async function endMasquerade(deps: MasqueradeDeps): Promise<{ error: string | null }> {
  const saved = readStash(deps.storage);
  if (!saved) return { error: "No masquerade session to restore." };
  try {
    const restored = await deps.setSession({
      access_token: saved.accessToken,
      refresh_token: saved.refreshToken,
    });
    if (restored.error) {
      return { error: restored.error.message || "Could not switch back to your admin account." };
    }
    const stopped = await deps.invoke({ action: "stop", masquerade_id: saved.masqueradeId });
    clearStash(deps.storage);
    const failure = invokeFailure(stopped);
    if (failure) return { error: failure };
    return { error: null };
  } catch {
    return { error: "Could not switch back to your admin account." };
  }
}

export function discardMasqueradeOnSignOut(storage: Pick<Storage, "removeItem">): void {
  clearStash(storage);
}

export async function abandonOpenMasquerade(
  deps: Pick<MasqueradeDeps, "getSession" | "invoke" | "storage">,
  isGlobalAdmin: boolean,
): Promise<{ error: string | null }> {
  if (!isGlobalAdmin) return { error: null };
  try {
    const session = await deps.getSession();
    const state = resolveMasqueradeState(session.userId, readStash(deps.storage));
    if (state.banner.active) return { error: null };
    if (state.discardStash) clearStash(deps.storage);
    if (!session.userId) return { error: null };
    const result = await deps.invoke({ action: "abandon" });
    const failure = invokeFailure(result);
    if (failure) return { error: failure };
    return { error: null };
  } catch {
    return { error: "Could not close open masquerade sessions." };
  }
}
