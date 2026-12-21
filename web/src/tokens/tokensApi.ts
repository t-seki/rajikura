// API トークンの API（internal/server/tokens.go）を呼ぶ。

import { apiErrorOf, apiFetch } from "../api";

export interface ApiToken {
  id: number;
  name: string;
  createdAt: string;
  /** 最後に使った日時。まだ使っていなければ null。 */
  lastUsedAt: string | null;
}

/** 発行直後の応答。token（トークンそのもの）はこの 1 回だけ得られる。 */
export interface CreatedApiToken extends ApiToken {
  token: string;
}

/** what は、失敗したときの 1 文目（「〜できませんでした。」）。サーバーが理由を返したら、その後ろに続ける。 */
async function call(method: string, url: string, what: string, body?: unknown): Promise<Response> {
  const res = await apiFetch(url, {
    method,
    credentials: "same-origin",
    ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
  });
  if (!res.ok) throw await apiErrorOf(res, what);
  return res;
}

export async function listTokens(): Promise<ApiToken[]> {
  return ((await (await call("GET", "/api/tokens", "API トークンを読めませんでした。")).json()) as { tokens: ApiToken[] }).tokens;
}

export async function createToken(name: string): Promise<CreatedApiToken> {
  return (await (await call("POST", "/api/tokens", "API トークンを発行できませんでした。", { name })).json()) as CreatedApiToken;
}

export async function deleteToken(id: number): Promise<void> {
  await call("DELETE", `/api/tokens/${id}`, "API トークンを失効できませんでした。");
}
