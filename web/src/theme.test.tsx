// 製品の主色と、暗い表示の紺の地（src/theme.ts）。Mantine が <style> に出す CSS 変数と、部品に付ける変数で確かめる。
// 画面に出る色そのもの（CSS の当たり方）は jsdom では分からないので、ダミーのデータの画面で目で確かめる。
import { Button, Checkbox, MantineProvider } from "@mantine/core";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { themeProps } from "./theme";

/** <style> に出た CSS 変数のうち、その配色（light か dark）の値。var() の参照は終わりまでたどる。 */
function cssVar(scheme: "light" | "dark", name: string): string {
  const css = [...document.querySelectorAll("style")].map((s) => s.textContent).join("\n");
  const block = (selector: RegExp) => [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => selector.test(m[1])).map((m) => m[2]);
  const decls = new Map<string, string>();
  for (const body of [...block(/^\s*:root(, :host)?\s*$/), ...block(new RegExp(`data-mantine-color-scheme="${scheme}"`))]) {
    for (const d of body.split(";")) {
      const i = d.indexOf(":");
      if (i > 0) decls.set(d.slice(0, i).trim(), d.slice(i + 1).trim());
    }
  }
  const resolve = (v: string): string => v.replace(/var\((--[\w-]+)\)/g, (_, n: string) => resolve(decls.get(n) ?? `(未定義 ${n})`));
  return resolve(`var(${name})`).toLowerCase();
}

function renderThemed(scheme: "light" | "dark") {
  render(
    // deduplicateCssVariables を切ると、Mantine の既定と同じ値の変数も <style> に出る。
    <MantineProvider {...themeProps} forceColorScheme={scheme} deduplicateCssVariables={false}>
      <Button>保存</Button>
      <Checkbox label="録る" defaultChecked />
    </MantineProvider>,
  );
  return screen.getByRole("button", { name: "保存" }).getAttribute("style") ?? "";
}

describe("製品の色", () => {
  it("Given 明るい表示、When 画面を開く、Then 塗りのボタンが #0050B3 の地に #FFFFFF の文字で出る", () => {
    const button = renderThemed("light");
    expect(button).toContain("--button-color: var(--mantine-primary-color-contrast)");
    // 色を指定しないボタンの地は、Mantine の CSS が --mantine-primary-color-filled にする。
    expect(cssVar("light", "--mantine-primary-color-filled")).toBe("#0050b3");
    expect(cssVar("light", "--mantine-primary-color-contrast")).toBe("#fff"); // #FFFFFF
    expect(cssVar("light", "--mantine-color-body")).toBe("#fff");
  });

  it("Given 暗い表示、When 画面を開く、Then 塗りのボタンが #8CC8FF の地に #0A2540 の文字、画面の地が #0A2540、部品の地が #103358 で出る", () => {
    renderThemed("dark");
    expect(cssVar("dark", "--mantine-primary-color-filled")).toBe("#8cc8ff");
    expect(cssVar("dark", "--mantine-primary-color-contrast")).toBe("#0a2540");
    expect(cssVar("dark", "--mantine-color-body")).toBe("#0a2540");
    expect(cssVar("dark", "--mantine-color-default")).toBe("#103358");
    expect(cssVar("dark", "--mantine-color-default-border")).toBe("#3f6186");
    expect(cssVar("dark", "--mantine-color-text")).toBe("#e8f1fb");
    expect(cssVar("dark", "--mantine-color-dimmed")).toBe("#a9c3de");
  });

  it("塗りのチェックの印は、塗りの上の文字の色にする", () => {
    renderThemed("dark");
    const root = screen.getByRole("checkbox", { name: "録る" }).closest(".mantine-Checkbox-root");
    expect(root?.getAttribute("style")).toContain("--checkbox-icon-color: var(--mantine-primary-color-contrast)");
  });

  it("状態の色（青）は主色に置き換えない", () => {
    renderThemed("dark");
    expect(cssVar("dark", "--mantine-color-blue-filled")).toBe("#1971c2");
    render(
      <MantineProvider {...themeProps}>
        <Button color="blue">青</Button>
      </MantineProvider>,
    );
    expect(screen.getByRole("button", { name: "青" }).getAttribute("style")).toContain("--button-color: var(--mantine-color-white)");
  });
});
