/**
 * Deletes a login at Kinde, through its Management API:
 * https://docs.kinde.com/kinde-apis/management/ (read 2026-12-26).
 *
 * The key may only delete users, but it can delete every user that we have.
 */
const TIME_LIMIT_MS = 10_000;

/**
 * For each call. A redirect is never followed: the page at its end would count
 * as a yes of Kinde's, and the token call would send our secret there.
 *
 * And each call has a new connection. When a used one breaks, Bun sends the call
 * again by itself, also a DELETE (measured with 1.4.4 and 1.5.0, 2026-12-26).
 * Kinde would not know the user the second time, and we would not know why.
 */
const limits = (): RequestInit => ({
  redirect: "manual",
  keepalive: false,
  signal: AbortSignal.timeout(TIME_LIMIT_MS),
});

export type KindeAnswer =
  /** Kinde says that it deleted the login. */
  | "deleted"
  /** Kinde does not know it: an earlier call did it, or something is wrong. */
  | "unknown-user"
  /** A clear no: nothing was deleted. */
  | "refused"
  /** It may have worked. */
  | "unanswered";

const settings = () => {
  const domain = process.env.KINDE_DOMAIN;
  const id = process.env.KINDE_M2M_CLIENT_ID;
  const secret = process.env.KINDE_M2M_CLIENT_SECRET;
  return domain && id && secret ? { domain, id, secret } : null;
};

export const canDeleteAtKinde = (): boolean => settings() !== null;

/**
 * Asked for at the address where the players sign in, so a key of another
 * Kinde environment gets no token. Throws without one: nothing was deleted.
 */
export const getDeletionToken = async (): Promise<string> => {
  const key = settings();
  if (!key) throw new Error("No key for deletions at Kinde");
  const response = await fetch(`${key.domain}/oauth2/token`, {
    method: "POST",
    body: new URLSearchParams({
      grant_type: "client_credentials",
      client_id: key.id,
      client_secret: key.secret,
      audience: `${key.domain}/api`,
    }),
    ...limits(),
  });
  if (!response.ok) {
    throw new Error(`Kinde gave no token: ${response.status}`);
  }
  const { access_token: token } = (await response.json()) as {
    access_token?: unknown;
  };
  if (typeof token !== "string" || token === "") {
    throw new Error("Kinde gave no token");
  }
  return token;
};

/** Never throws: an error in the middle of the call is "unanswered". */
export const deleteAtKinde = async (
  token: string,
  authUserId: string,
): Promise<KindeAnswer> => {
  const query = new URLSearchParams({
    id: authUserId,
    is_delete_profile: "true",
  });
  try {
    const response = await fetch(
      `${process.env.KINDE_DOMAIN}/api/v1/user?${query.toString()}`,
      {
        method: "DELETE",
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "application/json",
        },
        ...limits(),
      },
    );
    if (response.ok) return "deleted";
    if (response.status >= 500) return "unanswered";
    // Kinde's words for a user that it does not know, also right after it has
    // deleted that user (measured in its test area, 2026-12-26). Its
    // description does not name them.
    const body = await response.text();
    if (response.status === 400 && body.includes('"USER_INVALID"')) {
      return "unknown-user";
    }
    console.error("[account-deletion] Kinde refused", {
      status: response.status,
      codes: body.match(/\b[A-Z]+(?:_[A-Z]+)+\b/g)?.slice(0, 3),
    });
    return "refused";
  } catch (error) {
    console.warn("[account-deletion] no answer from Kinde", {
      reason: error instanceof Error ? error.name : "unknown",
    });
    return "unanswered";
  }
};
