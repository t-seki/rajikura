import { describe, expect, it } from "vitest";
import { navItems, routeOf } from "./Shell";

describe("routeOf", () => {
  it("Given ナビの各項目、When その path を開く、Then 項目の key の画面になる", () => {
    for (const item of navItems) {
      expect(routeOf(item.path)).toEqual({ page: item.key, param: null, known: true });
    }
  });

  it("Given ナビの項目、When key を見る、Then path と key の組が決めた値どおり", () => {
    expect(navItems.map((item) => [item.path, item.key])).toEqual([
      ["/", "guide"],
      ["/shows", "shows"],
      ["/keywords", "keywords"],
      ["/jobs", "jobs"],
      ["/notifications", "notifications"],
      ["/settings", "settings"],
      ["/tokens", "tokens"],
    ]);
  });

  it("Given 表示ラベルを別の文字列に変えた項目、When 各 path を開く、Then 開く画面は変わらない", () => {
    const renamed = navItems.map((item) => ({ ...item, label: `別の名前 ${item.key}` }));
    for (const item of renamed) {
      expect(routeOf(item.path, renamed)).toEqual(routeOf(item.path));
    }
  });

  it("Given 番組・ジョブの詳細の URL、When 開く、Then 一覧の画面と名前・id を返す", () => {
    expect(routeOf("/shows/%E3%83%86%E3%82%B9%E3%83%88")).toEqual({ page: "shows", param: "テスト", known: true });
    expect(routeOf("/jobs/12")).toEqual({ page: "jobs", param: "12", known: true });
  });

  it("Given トレイの連携の URL、When 開く、Then ナビに無い連携の画面になる", () => {
    expect(routeOf("/tray-link")).toEqual({ page: "tray-link", param: null, known: true });
  });

  it("Given 知らない URL、When 開く、Then 番組表を開き known は false", () => {
    expect(routeOf("/nothing")).toEqual({ page: "guide", param: null, known: false });
  });
});
