// 案内のサイト（https://rajikura.tseki.net/）の Worker。設定は repo の根の wrangler.jsonc。
// http で来たら同じホスト・パス・クエリの https へ 301 で送り、それ以外は組み立てたファイル（ASSETS）の応答を返す。
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.protocol === "http:") {
      url.protocol = "https:";
      return Response.redirect(url.href, 301);
    }
    return env.ASSETS.fetch(request);
  },
};
