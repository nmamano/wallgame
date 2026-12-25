/**
 * Send one video to TikTok as an inbox draft through the Content Posting API
 * "upload" flow. Nil finishes the post in the TikTok app.
 *
 * Read on developers.tiktok.com 2026-10-26:
 *   POST https://open.tiktokapis.com/v2/oauth/token/      refresh -> access token
 *   POST https://open.tiktokapis.com/v2/post/publish/inbox/video/init/
 *        {source_info: {source: FILE_UPLOAD, video_size, chunk_size,
 *        total_chunk_count}}                              -> publish_id, upload_url
 *   PUT  <upload_url>  the bytes, Content-Range bytes 0-N/size
 *   POST https://open.tiktokapis.com/v2/post/publish/status/fetch/
 *        {publish_id}  -> PROCESSING_UPLOAD, SEND_TO_USER_INBOX, FAILED, ...
 * Scope video.upload. 6 init requests and 30 status requests a minute per
 * token.
 *
 * WHY A DRAFT AND NOT A DIRECT POST (Nil, 2026-10-26, through Wall Game PM):
 * TikTok lets an unaudited client post only private videos, and it does not
 * audit tools that post to one's own account. The upload flow puts the video
 * in the creator's inbox; Nil opens the notification, pastes the caption and
 * taps Post. The upload carries no caption, so the ask shows it to him.
 *
 * ONE CHUNK. TikTok: a file under 5 MB must go as one chunk, and a chunk may
 * be up to 64 MB. A daily video is a few MB, so chunk_size = video_size and
 * total_chunk_count = 1; a file over 64 MB is refused here.
 *
 * THE REFRESH TOKEN ROTATES. It lasts 365 days, and a refresh "may" return a
 * new one, which must be used from then on. The first refresh token comes
 * from /daily/connect (connect.mjs); the token store keeps the newest one.
 * The app's environment holds only TIKTOK_CLIENT_SECRET; TIKTOK_CLIENT_KEY is
 * a constant in public-ids.mjs.
 */
import { NotPosted, PostFailed, ok, sha256 } from "./transport.mjs";

export const TIKTOK_SECRETS = ["TIKTOK_CLIENT_SECRET"];
export const TIKTOK_TOKEN_URL = "https://open.tiktokapis.com/v2/oauth/token/";
export const TIKTOK_INIT_URL =
  "https://open.tiktokapis.com/v2/post/publish/inbox/video/init/";
export const TIKTOK_STATUS_URL =
  "https://open.tiktokapis.com/v2/post/publish/status/fetch/";

export const TIKTOK_MAX_BYTES = 64 * 1024 * 1024;
/** 30 status requests a minute are allowed; one every 5 s is 12. */
const STATUS_POLL_MS = 5_000;
const STATUS_POLLS = 24;

export const DRY_RUN_TIKTOK = {
  TIKTOK_CLIENT_KEY: "<TIKTOK_CLIENT_KEY>",
  TIKTOK_CLIENT_SECRET: "<TIKTOK_CLIENT_SECRET>",
  refreshToken: "<refresh token from /daily/connect>",
};

export const tiktokDryRunReply = (req) => {
  if (req.url === TIKTOK_TOKEN_URL) {
    return {
      status: 200,
      json: {
        access_token: "DRY-RUN-ACCESS",
        expires_in: 86400,
        refresh_token: "<refresh token from /daily/connect>",
      },
    };
  }
  if (req.url === TIKTOK_INIT_URL) {
    return {
      status: 200,
      json: {
        data: {
          publish_id: "DRY-RUN-PUBLISH-ID",
          upload_url: "https://open-upload.tiktokapis.com/video/?upload_id=DRY",
        },
        error: { code: "ok" },
      },
    };
  }
  if (req.url === TIKTOK_STATUS_URL) {
    return {
      status: 200,
      json: { data: { status: "SEND_TO_USER_INBOX" }, error: { code: "ok" } },
    };
  }
  return { status: 201, json: null };
};

/**
 * An access token from the stored refresh token (TIKTOK_CLIENT_KEY,
 * TIKTOK_CLIENT_SECRET and refreshToken in `creds`). A refresh "may" return
 * a new refresh token: it goes to `onRefreshToken`, which must keep it.
 * Throws PostFailed("tiktok token", reply).
 */
export const tiktokAccessToken = async ({
  transport,
  creds,
  onRefreshToken,
}) => {
  const dry = transport.mode === "dry-run";
  const token = await transport.request({
    method: "POST",
    url: TIKTOK_TOKEN_URL,
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_key: creds.TIKTOK_CLIENT_KEY,
      client_secret: creds.TIKTOK_CLIENT_SECRET,
      grant_type: "refresh_token",
      refresh_token: creds.refreshToken,
    }).toString(),
    secretBody: !dry,
  });
  if (!ok(token) || !token.json?.access_token) {
    throw new PostFailed("tiktok token", token);
  }
  // A refresh "may" return a new token; keep it only when it does.
  const rotated = token.json.refresh_token;
  if (
    !dry &&
    typeof rotated === "string" &&
    rotated &&
    rotated !== creds.refreshToken
  ) {
    onRefreshToken(rotated, token.json.refresh_expires_in);
  }
  return token.json.access_token;
};

/**
 * Upload `video` (a Buffer) as a draft in the creator's inbox. `creds` holds
 * TIKTOK_CLIENT_KEY, TIKTOK_CLIENT_SECRET and refreshToken (live), or
 * DRY_RUN_TIKTOK. `onRefreshToken(token, expiresInSeconds)` keeps a rotated
 * refresh token; it runs before any other request, so a failed post still
 * keeps it.
 * Returns {postId, url: null, tiktokStatus}.
 *
 * `beforeCommit` runs just before the PUT of the bytes: an init without
 * bytes makes no draft.
 */
export const postToTiktok = async ({
  video,
  transport,
  creds,
  onRefreshToken,
  sleep,
  beforeCommit,
}) => {
  if (video.length > TIKTOK_MAX_BYTES) {
    throw new Error(
      `the video is ${video.length} bytes; one TikTok chunk holds 64 MB at most`,
    );
  }
  const dry = transport.mode === "dry-run";
  const accessToken = await tiktokAccessToken({
    transport,
    creds,
    onRefreshToken,
  });
  const bearer = dry
    ? "Bearer <access token from the step above>"
    : `Bearer ${accessToken}`;
  const api = (url, body) =>
    transport.request({
      method: "POST",
      url,
      headers: {
        authorization: bearer,
        "content-type": "application/json; charset=UTF-8",
      },
      body: JSON.stringify(body),
    });

  const init = await api(TIKTOK_INIT_URL, {
    source_info: {
      source: "FILE_UPLOAD",
      video_size: video.length,
      chunk_size: video.length,
      total_chunk_count: 1,
    },
  });
  const publishId = init.json?.data?.publish_id;
  const uploadUrl = init.json?.data?.upload_url;
  if (!ok(init) || !publishId || !uploadUrl) {
    throw new PostFailed("tiktok init", init);
  }

  await beforeCommit();

  const put = await transport.request({
    method: "PUT",
    url: uploadUrl,
    headers: {
      "content-type": "video/mp4",
      "content-length": String(video.length),
      "content-range": `bytes 0-${video.length - 1}/${video.length}`,
    },
    body: video,
    describe: { bytes: video.length, sha256: sha256(video) },
  });
  if (!ok(put)) throw new PostFailed("tiktok upload", put);

  // The draft reaches the inbox once TikTok has processed the upload. The
  // bytes are sent, so a refused status request (a 429, a 401) does not say
  // the draft was not made: it is a plain Error, and the post is uncertain.
  for (let i = 0; i < STATUS_POLLS; i++) {
    const status = await api(TIKTOK_STATUS_URL, { publish_id: publishId });
    if (!ok(status)) {
      throw new Error(
        `${new PostFailed("tiktok status", status).message}; the draft of ${publishId} may exist: look in the TikTok app before you post again`,
      );
    }
    const state = status.json?.data?.status;
    if (state === "FAILED") {
      throw new NotPosted(
        `tiktok processing failed: ${status.json?.data?.fail_reason ?? "no reason given"}`,
      );
    }
    if (state === "SEND_TO_USER_INBOX" || state === "PUBLISH_COMPLETE") {
      return { postId: publishId, url: null, tiktokStatus: state };
    }
    await sleep(STATUS_POLL_MS);
  }
  throw new Error(
    `tiktok: ${publishId} was not in the inbox after ${(STATUS_POLLS * STATUS_POLL_MS) / 1000} s; look in the TikTok app before you post again`,
  );
};

/** What a status read returns of TikTok's data: no token, no URL. */
const STATUS_FIELDS = [
  "status",
  "fail_reason",
  "uploaded_bytes",
  "downloaded_bytes",
  "publicaly_available_post_id",
];

/**
 * The reply's JSON with the post ids as strings: TikTok sends
 * publicaly_available_post_id as numbers of 19 digits, over 2^53, so
 * JSON.parse would change their last digits (the route gave
 * 7703997645387271000 for a post of 2026-11-03). The raw text is parsed
 * with each such number quoted first. A reply without text keeps its JSON.
 */
const ID_FIELD = /("publicaly_available_post_id"\s*:\s*)(\[[^\]]*\]|-?\d+)/g;
export const idsAsText = (reply) => {
  if (typeof reply.text !== "string" || !reply.text) return reply.json;
  try {
    return JSON.parse(
      reply.text.replace(
        ID_FIELD,
        (_, key, value) => key + value.replace(/-?\d+/g, (n) => `"${n}"`),
      ),
    );
  } catch {
    return reply.json;
  }
};

/**
 * TikTok's status of the upload `publishId` now (Wall Game PM,
 * 2026-11-02: a draft that TikTok called SEND_TO_USER_INBOX was not in the
 * app). One token refresh (`onRefreshToken` keeps a rotated token, as at a
 * post), then one status fetch. Returns {publishId, code, ...} with
 * TikTok's error code and only the STATUS_FIELDS that TikTok gives, under
 * TikTok's names. A refusal throws an Error that names the step, the HTTP
 * status and TikTok's error code, never the reply.
 */
export const tiktokPostStatus = async ({
  transport,
  creds,
  onRefreshToken,
  publishId,
}) => {
  let accessToken;
  try {
    accessToken = await tiktokAccessToken({ transport, creds, onRefreshToken });
  } catch (err) {
    if (!(err instanceof PostFailed)) throw err;
    throw new Error(`tiktok token: HTTP ${err.status}`);
  }
  const reply = await transport.request({
    method: "POST",
    url: TIKTOK_STATUS_URL,
    headers: {
      authorization:
        transport.mode === "dry-run"
          ? "Bearer <access token from the step above>"
          : `Bearer ${accessToken}`,
      "content-type": "application/json; charset=UTF-8",
    },
    body: JSON.stringify({ publish_id: publishId }),
  });
  const code = reply.json?.error?.code;
  const where = typeof code === "string" ? ` code ${code}` : "";
  if (!ok(reply))
    throw new Error(`tiktok status: HTTP ${reply.status}${where}`);
  const data = idsAsText(reply)?.data ?? {};
  return {
    publishId,
    code: typeof code === "string" ? code : null,
    ...Object.fromEntries(
      STATUS_FIELDS.filter((f) => data[f] !== undefined).map((f) => [
        f,
        data[f],
      ]),
    ),
  };
};
