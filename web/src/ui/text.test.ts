import { describe, expect, it } from "vitest";
import { joinName } from "./text";

describe("joinName", () => {
  it("英字で終わる名前の後には半角スペースを挟む", () => {
    expect(joinName("Discord の Webhook の URL", "を削除")).toBe("Discord の Webhook の URL を削除");
    expect(joinName("FM FUJI", "だけを表示")).toBe("FM FUJI だけを表示");
  });

  it("数字で終わる名前の後には半角スペースを挟む", () => {
    expect(joinName("番組2", "の詳細")).toBe("番組2 の詳細");
  });

  it("日本語で終わる名前の後には挟まない", () => {
    expect(joinName("SMTP のパスワード", "を削除")).toBe("SMTP のパスワードを削除");
    expect(joinName("ニッポン放送", "を隠す")).toBe("ニッポン放送を隠す");
  });

  it("全角の英数字や記号で終わる名前の後には挟まない", () => {
    expect(joinName("番組Ａ", "の詳細")).toBe("番組Ａの詳細");
    expect(joinName("番組（再）", "を削除")).toBe("番組（再）を削除");
  });
});
