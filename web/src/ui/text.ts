// 画面の文に名前を差し込むときのつなぎ方。

/**
 * 名前 name の後に日本語の続き rest をつなぐ。name が半角の英字・数字で終わるときだけ半角スペースを挟む
 * （docs/development.md の「画面の文言の決まり」の「表記」。「Discord の Webhook の URL を削除」「ニッポン放送を隠す」）。
 */
export function joinName(name: string, rest: string): string {
  return /[A-Za-z0-9]$/.test(name) ? `${name} ${rest}` : `${name}${rest}`;
}
