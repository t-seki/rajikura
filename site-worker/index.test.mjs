// 案内のサイトの Worker（index.js）の振る舞いのテスト。repo の根で `node --test site-worker/index.test.mjs`。
import assert from "node:assert/strict";
import { test } from "node:test";
import worker from "./index.js";

test("Given http://rajikura.tseki.net/images/card.png?v=1 への要求、When Worker が受ける、Then https の同じ URL へ 301 で送る", async () => {
  const env = { ASSETS: { fetch: () => assert.fail("http の要求でファイルを返さない") } };
  const res = await worker.fetch(new Request("http://rajikura.tseki.net/images/card.png?v=1"), env);
  assert.equal(res.status, 301);
  assert.equal(res.headers.get("location"), "https://rajikura.tseki.net/images/card.png?v=1");
});

for (const status of [200, 404]) {
  test(`Given https の要求、When Worker が受ける、Then ASSETS の応答（${status}）をそのまま返す`, async () => {
    const request = new Request("https://rajikura.tseki.net/images/card.png?v=1");
    const asset = new Response("body", { status });
    const env = {
      ASSETS: {
        fetch: (got) => {
          assert.equal(got, request);
          return Promise.resolve(asset);
        },
      },
    };
    assert.equal(await worker.fetch(request, env), asset);
  });
}
