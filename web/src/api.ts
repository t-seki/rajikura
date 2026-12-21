// rajikura serve の /api/ を呼ぶ。作りは docs/adr/0008-web-ui-shape.md と docs/adr/0041-first-password-by-setup-code-and-reset-clears-binding.md（IdP のログインは docs/adr/0042-idp-binding-shows-preferred-username.md）。

/**
 * ログインの状態。setup は、パスワードがまだ決まっていない（503。セットアップコードを入れてパスワードを決める）。
 * setupLocked は、セットアップコードを 5 回続けて間違えて、serve を起動し直すまで受け付けない。
 */
export type AuthState = "authenticated" | "unauthenticated" | "setup" | "setupLocked";

/**
 * API の呼び出しの失敗。message は画面に出す文で、HTTP ステータスや /api/... のパスは入れない。
 * detail は内部の情報（HTTP 500、通信の失敗の元の文）で、画面に出すかは画面が決める（出すなら Alert の下に小さく添える）。
 */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly detail?: string,
  ) {
    super(message);
  }
}

/** ログインが切れたとき（401）の文。 */
export const loggedOutMessage = "ログインが切れました。ログインし直してください。";
/** 通信の失敗（fetch が TypeError を投げた）の文。 */
export const networkMessage = "サーバーにつながりませんでした。通信を確かめてください。";
/** サーバーが原因の文を返さなかったとき（本文が JSON でない、error が空）の文。 */
export const serverFailedMessage = "サーバーが処理できませんでした。時間をおいて、もう一度お試しください。";

/** fetch を呼び、通信の失敗（TypeError）をブラウザの英語の文でなく、networkMessage の ApiError にする。 */
export async function apiFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  try {
    return await fetch(input, init);
  } catch (e) {
    if (e instanceof TypeError) throw new ApiError(networkMessage, e.message);
    throw e;
  }
}

/**
 * 失敗した応答（res.ok でない）の、画面に出す文と内部の情報。401 は loggedOutMessage。サーバーが error を返したら、what（「〜できませんでした。」
 * で終わる 1 文。無ければ付けない）の後ろに 2 文目として続ける。返さなかったら serverFailedMessage（what は付けない）。
 */
export async function failureOf(res: Response, what = ""): Promise<{ message: string; detail: string }> {
  const detail = `HTTP ${res.status}`;
  if (res.status === 401) return { message: loggedOutMessage, detail };
  const body = (await res.json().catch(() => ({}))) as { error?: unknown };
  const msg = typeof body.error === "string" ? body.error : "";
  return { message: msg === "" ? serverFailedMessage : `${what}${msg}`, detail };
}

/** failureOf の結果の ApiError。 */
export async function apiErrorOf(res: Response, what = ""): Promise<ApiError> {
  const { message, detail } = await failureOf(res, what);
  return new ApiError(message, detail);
}

/**
 * パスワードを続けて間違えたので、serve がログイン（と、パスワードを変えること）の受け付けを止めている（429）。
 * retryAfter は、受け付けを再び始めるまでの秒数。
 */
export class LoginLimitedError extends ApiError {
  constructor(readonly retryAfter: number) {
    super(`パスワードを続けて間違えたので、受け付けを止めています。あと ${retryAfter} 秒待ってから、もう一度お試しください。`);
  }
}

/** 429 の応答から、待つ秒数（本文の retry_after、無ければ Retry-After ヘッダ）を読んで LoginLimitedError にする。 */
async function limitedOf(res: Response): Promise<LoginLimitedError> {
  const body = (await res.json().catch(() => ({}))) as { retry_after?: unknown };
  let secs = typeof body.retry_after === "number" ? body.retry_after : Number(res.headers.get("Retry-After"));
  if (!Number.isFinite(secs) || secs < 0) secs = 0;
  return new LoginLimitedError(Math.ceil(secs));
}

async function stateOf(res: Response): Promise<AuthState | null> {
  if (res.status === 503) {
    const body = (await res.json().catch(() => ({}))) as { locked?: unknown };
    return body.locked === true ? "setupLocked" : "setup";
  }
  if (res.status === 401) return "unauthenticated";
  return null;
}

/** GET /api/me の応答の本文（200 のとき）。 */
export type MeBody = { version: string };

/** /api/me の結果。authenticated のときだけ rajikura の版（version）が付く。 */
export type Me = { state: AuthState; version: string };

export async function fetchMe(): Promise<Me> {
  const res = await apiFetch("/api/me", { credentials: "same-origin" });
  if (res.ok) {
    const body = (await res.json().catch(() => ({}))) as Partial<MeBody>;
    return { state: "authenticated", version: typeof body.version === "string" ? body.version : "" };
  }
  const s = await stateOf(res);
  if (s) return { state: s, version: "" };
  throw await apiErrorOf(res);
}

async function send(method: string, url: string, body: unknown): Promise<Response> {
  return apiFetch(url, {
    method,
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function errorOf(res: Response, fallback: string): Promise<string> {
  const body = (await res.json().catch(() => ({}))) as { error?: unknown };
  return typeof body.error === "string" && body.error !== "" ? body.error : fallback;
}

/**
 * パスワードでログインする。成功は authenticated、パスワード違いは unauthenticated。
 * 続けて間違えて受け付けを止めているとき（429）は LoginLimitedError を投げる。
 */
export async function login(password: string): Promise<AuthState> {
  const res = await send("POST", "/api/login", { password });
  if (res.ok) return "authenticated";
  if (res.status === 429) throw await limitedOf(res);
  const s = await stateOf(res);
  if (s) return s;
  throw await apiErrorOf(res, "ログインできませんでした。");
}

/**
 * セットアップコードの結果。ok ならパスワードが決まり、ログインした状態になる。
 * wrong はコードの間違い（remaining はあと何回間違えてよいか）、locked は serve を起動し直すまで受け付けない、
 * decided はパスワードがもう決まっている、invalid はパスワードが使えない（message に理由）。
 */
export type SetupResult =
  | { kind: "ok" }
  | { kind: "wrong"; remaining: number }
  | { kind: "locked" }
  | { kind: "decided" }
  | { kind: "invalid"; message: string };

/** セットアップコードを入れてパスワードを決める（POST /api/setup）。 */
export async function setupPassword(code: string, password: string): Promise<SetupResult> {
  const res = await send("POST", "/api/setup", { code, password });
  if (res.ok) return { kind: "ok" };
  if (res.status === 401) {
    const body = (await res.json().catch(() => ({}))) as { remaining?: unknown; locked?: unknown };
    if (body.locked === true) return { kind: "locked" };
    return { kind: "wrong", remaining: typeof body.remaining === "number" ? body.remaining : 0 };
  }
  if (res.status === 429) return { kind: "locked" };
  if (res.status === 409) return { kind: "decided" };
  if (res.status === 400) return { kind: "invalid", message: await errorOf(res, "このパスワードは使えません。") };
  throw await apiErrorOf(res, "パスワードを決められませんでした。");
}

/**
 * パスワードを変える（PUT /api/password）。今のパスワードが違うなどで変えられなければ、理由の文で ApiError を投げる。
 * 今のパスワードの間違いはログインと同じ数に入り、受け付けを止めているとき（429）は LoginLimitedError を投げる。
 */
export async function changePassword(current: string, password: string): Promise<void> {
  const res = await send("PUT", "/api/password", { current, password });
  if (res.ok) return;
  if (res.status === 429) throw await limitedOf(res);
  throw await apiErrorOf(res);
}

/** ログインの画面に出す IdP のログインの案内（GET /api/idp/login-option）。linked が false なら issuerHost は空。 */
export type IdpLoginOption = { linked: boolean; issuerHost: string };

/** 紐づけが済んでいるかを読む。読めない・503（パスワードがまだ無い）・想定外の形のときは、ボタンを出さない（linked: false）。 */
export async function fetchIdpLoginOption(): Promise<IdpLoginOption> {
  const none = { linked: false, issuerHost: "" };
  try {
    const res = await fetch("/api/idp/login-option", { credentials: "same-origin" });
    if (!res.ok) return none;
    const body = (await res.json().catch(() => ({}))) as { linked?: unknown; issuer_host?: unknown };
    if (body.linked !== true || typeof body.issuer_host !== "string") return none;
    return { linked: true, issuerHost: body.issuer_host };
  } catch {
    return none;
  }
}

export async function logout(): Promise<void> {
  const res = await apiFetch("/api/logout", { method: "POST", credentials: "same-origin" });
  // 401 はすでにログアウトしている
  if (!res.ok && res.status !== 401) throw await apiErrorOf(res, "ログアウトできませんでした。");
}
