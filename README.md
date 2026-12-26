<img src="web/public/favicon.svg" alt="rajikura のアイコン" width="96">

# rajikura（ラジクラ）

rajikura は、聴きたいラジオ番組を毎週録音して、自分のライブラリにまとめたい人のためのツールです。radiko（ネットでラジオを聴けるサービス）の番組を予約すると、放送のたびに自動で録音します。録音したファイルは、Jellyfin（自分で立てるメディアサーバー）などのライブラリに保存します。

放送済みの放送回は、タイムフリー（放送後に聴ける radiko の機能）から録ります。タイムフリーの対象外の放送回は、放送中にライブで録ります。毎週の予約に一致する放送回をタイムフリーから録るときは、放送後に録れるまで再試行します。録った音声は、長さを検証してから保存します。 <!-- 足したら直す: 録音の方式 -->

案内のサイト: [ラジオ番組を毎週録ってライブラリにまとめるツール](https://rajikura.tseki.net/)

操作は、ブラウザで開く画面（Web UI）でできます。次の画像のデータは、すべて架空のダミーです。

![番組表](docs/images/guide.png)

![ジョブ](docs/images/jobs.png)

![番組](docs/images/shows.png)

スマホで聴くなら、Android アプリの [kikidame](https://github.com/t-seki/kikidame) が、rajikura の保存の形を読めます。組み方は [kikidame で聴く](docs/kikidame.md) にあります。

## 利用範囲

- 個人の私的利用に限ります。録音した音声データを共有・再配布しないでください。
- radiko・NHK とは関係のない、非公式のツールです。
- radiko の利用規約を自分で読み、自分の責任で使ってください。
- エリア（radiko が放送局を聴ける範囲として分けている区切り）を偽装しません。エリアの外の局は、エリアフリー会員の正規の radiko のログインでだけ録ります。エリアフリーは、エリアの外の局も聴ける会員種別です。詳しくは [会員種別と radiko のログイン](docs/settings.md#会員種別と-radiko-のログインmembership) にあります。
- radiko の仕様が変わると、録れなくなることがあります。直す時期は約束しません。

公開の立場と理由は、[ADR 0028](docs/adr/0028-publish-as-oss-under-radiko-terms.md) にあります。ADR は、設計の決定を残した記録です。

ライセンスは、オープンソースのライセンスの AGPL-3.0 です（[LICENSE](LICENSE)）。以前は MIT で、AGPL-3.0 は、変えた後のソースから当てています。それより前に公開したソースは、MIT のままです。v0.45.0 までのリリースと、その後、ライセンスを変える前に main に入れた分が、これに当たります。理由は [ADR 0044](docs/adr/0044-relicense-to-agpl-3.0.md) にあります。

不具合は [Issues](https://github.com/t-seki/rajikura/issues) で受けます。要望と質問は [Discussions](https://github.com/t-seki/rajikura/discussions) で受けます。Pull Request は受けていません。書き方は [CONTRIBUTING.md](CONTRIBUTING.md) にあります。

## 動かせる条件

- 日本の、自分の radiko のエリアの回線から使ってください。
- radiko の会員種別は、非会員・エリアフリー・タイムフリー30・ダブルプランの 4 つです。設定 `membership` で選びます。非会員でなければ、radiko のアカウントのメールアドレスとパスワードが要ります。radiko のログインは、ダブルプランのアカウントでは動きます。ほかの会員種別（タイムフリー30 単体など）で動くかは、分かっていません。
- `serve`（rajikura を動かし続けるコマンド）は、HTTP だけで待ち受けます。LAN や VPN の内側で使う前提です。インターネットに出さないでください。ポートを開けたり、リバースプロキシ（外からの通信を中継するサーバー）で公開したりしないでください。

## 配布物

- コンテナ（動かす環境ごとまとめた形）のイメージ: `ghcr.io/t-seki/rajikura:vX.Y.Z`。x64 で動きます。
- バイナリ（そのまま実行できるファイル）: GitHub Release にあります。Windows は x64、Linux は x64 と arm64 です。`serve` と、手元で使う CLI（コマンドで操作するツール）は、同じバイナリです。

インストール方法は [はじめに](docs/getting-started.md) にあります。Windows の PC に常駐させるときは、[Windows のサービスとしてインストールする](docs/windows.md) を見てください。

## ドキュメント

### 使う人向け

- [はじめに](docs/getting-started.md): インストール方法と、初めて動かすときの手順
- [Windows のサービスとしてインストールする](docs/windows.md)
- [コマンド](docs/cli.md)
- [設定](docs/settings.md)
- [通知](docs/notifications.md)
- [Web UI](docs/web-ui.md)
- [番組とキーワード](docs/shows.md)
- [録音の流れ](docs/recording.md)
- [バックアップと戻し方](docs/backup.md)
- [kikidame で聴く](docs/kikidame.md)

### API を呼ぶ人向け

- [API](docs/api.md)

### コードを読む人・fork する人向け

- [開発ガイド](docs/development.md)
- [要件定義](docs/requirements.md)
- [用語集](GLOSSARY.md)
- [設計の決定（ADR）](docs/adr/)
