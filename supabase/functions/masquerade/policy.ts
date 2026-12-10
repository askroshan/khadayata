const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const GLOBAL_ADMIN_ONLY = "Only a Global Admin can masquerade.";

export function isMasqueradeUserId(value: string): boolean {
  return UUID_RE.test(value.trim());
}

export type MasqueradeDeny = { allow: false; status: number; error: string };

export type StartDecision =
  | MasqueradeDeny
  | { allow: true; action: "start"; targetUserId: string; targetEmail: string };

export type StopDecision =
  | MasqueradeDeny
  | { allow: true; action: "stop"; masqueradeId: string; alreadyEnded: boolean };

export type AbandonDecision = MasqueradeDeny | { allow: true; action: "abandon" };

export function decideMasqueradeAction(action: unknown): "start" | "stop" | "abandon" | null {
  if (action === "start" || action === "stop" || action === "abandon") return action;
  return null;
}

export function decideStart(input: {
  callerIsGlobalAdmin: boolean;
  callerUserId: string;
  targetUserId: string;
  targetExists: boolean;
  targetIsGlobalAdmin: boolean;
  targetEmail: string | null;
  hasOpenSession: boolean;
}): StartDecision {
  if (!input.callerIsGlobalAdmin) {
    return { allow: false, status: 403, error: GLOBAL_ADMIN_ONLY };
  }
  const targetUserId = input.targetUserId.trim();
  if (!isMasqueradeUserId(targetUserId)) {
    return { allow: false, status: 400, error: "Enter a valid user id." };
  }
  if (targetUserId === input.callerUserId.trim()) {
    return { allow: false, status: 400, error: "You cannot act as your own account." };
  }
  if (input.hasOpenSession) {
    return { allow: false, status: 409, error: "Switch back before acting as someone else." };
  }
  if (!input.targetExists) {
    return { allow: false, status: 404, error: "That user was not found." };
  }
  if (input.targetIsGlobalAdmin) {
    return { allow: false, status: 403, error: "You cannot act as another Global Admin." };
  }
  const targetEmail = (input.targetEmail ?? "").trim();
  if (!targetEmail) {
    return { allow: false, status: 400, error: "That account has no email address." };
  }
  return { allow: true, action: "start", targetUserId, targetEmail };
}

export function decideStop(input: {
  callerIsGlobalAdmin: boolean;
  callerUserId: string;
  masqueradeId: string;
  sessionFound: boolean;
  sessionAdminUserId: string | null;
  sessionOpen: boolean;
}): StopDecision {
  if (!input.callerIsGlobalAdmin) {
    return { allow: false, status: 403, error: GLOBAL_ADMIN_ONLY };
  }
  const masqueradeId = input.masqueradeId.trim();
  if (!isMasqueradeUserId(masqueradeId)) {
    return { allow: false, status: 400, error: "Enter a valid masquerade id." };
  }
  if (!input.sessionFound) {
    return { allow: false, status: 404, error: "That masquerade session was not found." };
  }
  if (input.sessionAdminUserId !== input.callerUserId) {
    return { allow: false, status: 403, error: "That masquerade session belongs to another admin." };
  }
  return {
    allow: true,
    action: "stop",
    masqueradeId,
    alreadyEnded: !input.sessionOpen,
  };
}

export function decideAbandon(callerIsGlobalAdmin: boolean): AbandonDecision {
  if (!callerIsGlobalAdmin) {
    return { allow: false, status: 403, error: GLOBAL_ADMIN_ONLY };
  }
  return { allow: true, action: "abandon" };
}

export function masqueradeSessionInsert(adminUserId: string, targetUserId: string): {
  admin_user_id: string;
  target_user_id: string;
} {
  return { admin_user_id: adminUserId, target_user_id: targetUserId };
}

export function masqueradeEndUpdate(
  nowIso: string,
  reason: "switch_back" | "abandon",
): { ended_at: string; end_reason: "switch_back" | "abandon" } {
  return { ended_at: nowIso, end_reason: reason };
}

export function publicStartResponse(masqueradeId: string, tokenHash: string): {
  masquerade_id: string;
  token_hash: string;
} {
  return { masquerade_id: masqueradeId, token_hash: tokenHash };
}
