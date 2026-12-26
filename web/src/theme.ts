// 製品の色（案内のサイト site/style.css と同じ組）。主色は明暗で別の色の組なので、virtualColor の brand にする。
// 状態の色（green・red・yellow・blue など）は Mantine の既定のまま。
import {
  createTheme,
  defaultVariantColorsResolver,
  virtualColor,
  Checkbox,
  type CSSVariablesResolver,
  type MantineColorsTuple,
  type VariantColorsResolver,
} from "@mantine/core";

// 塗りは、明るい表示が 6 番、暗い表示が 8 番（Mantine の既定の primaryShade）。
const brandLight: MantineColorsTuple = ["#E5F0FB", "#CCDFF5", "#9CBDE9", "#6A9ADD", "#4080D2", "#1F6DC9", "#0050B3", "#00469E", "#003C88", "#003070"];
// 暗い表示: 0 は淡い塗りの上の文字、4 はリンクと枠だけのボタン、8 は塗り、9 は塗りのボタンにマウスを載せたとき。
const brandDark: MantineColorsTuple = ["#E8F1FB", "#D6EAFF", "#BFDEFF", "#A8D3FF", "#8CC8FF", "#8CC8FF", "#8CC8FF", "#8CC8FF", "#8CC8FF", "#5A9FE0"];

// 暗い表示の地。Mantine は dark の組の 0 を文字、2 を補助の文字、4 を線、6 を部品の地、7 を画面の地に使う。
const dark: MantineColorsTuple = ["#E8F1FB", "#CFE3F7", "#A9C3DE", "#7F9FC1", "#3F6186", "#1C456F", "#103358", "#0A2540", "#081E35", "#05162A"];

// 塗りの上の文字。Mantine の塗りは既定で白なので、主色の塗りは配色ごとの文字色（--mantine-primary-color-contrast）にする。
const onPrimary = "var(--mantine-primary-color-contrast)";

const variantColorResolver: VariantColorsResolver = (input) => {
  const colors = defaultVariantColorsResolver(input);
  const primary = (input.color ?? input.theme.primaryColor) === input.theme.primaryColor;
  return input.variant === "filled" && primary ? { ...colors, color: onPrimary } : colors;
};

const theme = createTheme({
  primaryColor: "brand",
  colors: {
    brand: virtualColor({ name: "brand", light: "brandLight", dark: "brandDark" }),
    brandLight,
    brandDark,
    dark,
  },
  variantColorResolver,
  components: {
    Checkbox: Checkbox.extend({ defaultProps: { iconColor: onPrimary } }),
  },
});

const cssVariablesResolver: CSSVariablesResolver = () => ({
  variables: {},
  light: {},
  dark: {
    "--mantine-primary-color-contrast": "#0A2540",
    "--mantine-color-brand-contrast": "#0A2540",
    // 淡い塗り（ナビの選択、番組表で選んだ行）。brandDark の 9 から作る既定は、今の時刻の赤が沈むので、紺に寄せる。
    "--mantine-color-brand-light": "#1B456F",
    "--mantine-color-brand-light-hover": "#23548A",
  },
});

/** MantineProvider に渡す見た目の指定。 */
export const themeProps = { theme, cssVariablesResolver };
