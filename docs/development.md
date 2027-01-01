# 開発ガイド

rajikura を手元でビルド・テストする手順、開発の決まり、用語集とコードの名前の対応、リリースの手順をまとめる。設計の背景は [要件定義](requirements.md)、用語は [GLOSSARY.md](../GLOSSARY.md)、決定の理由は [docs/adr/](adr/) にある。

- [手元でビルド・テストする](#手元でビルドテストする)
- [開発の決まり](#開発の決まり)
- [docs の書き方](#docs-の書き方)
- [画面の文言の決まり](#画面の文言の決まり)
- [ADR の決まり](#adr-の決まり)
- [コード上の名前](#コード上の名前)
- [足したら直す列挙](#足したら直す列挙)
- [リリース](#リリース)

このファイルの全体で、経緯と実例（「PR #… で起きた」の列挙、決まりの根拠にした実測の値など）は issue に置き、本文には決まりの 1 文と `（#N）` だけを書く。

## 手元でビルド・テストする

### Go

- Go の版は `go.mod` の `go` の行に書き、そこを正とする。構成は `cmd/rajikura`（入口）と `internal/...`（中身）。Windows のトレイは別の exe で、`cmd/rajikura-tray` に置く（`-H windowsgui` でビルドする。ほかの OS では起動しても止まるだけ）。

- Go の手順。CI が実行するのは `go vet`・`go test`・`gofmt -l` と、Windows の job だけで見る staticcheck の U1000（使われていない識別子）で、`go build` は手元で足す確かめ:

  ```bash
  go test ./...
  go vet ./...
  gofmt -l .      # 何も出なければよい
  # 使われていない識別子（U1000）。CI は Windows の job で、これと同じ呼び方をする
  printf 'windows: GOOS=windows\nlinux: GOOS=linux\n' | go run honnef.co/go/tools/cmd/staticcheck@v0.8.2 -matrix -checks U1000 ./...
  go build ./cmd/rajikura      # CI は実行しない。手元で足す
  ```

CI は `go vet`・`go test`・`gofmt -l` を Linux と Windows で実行し、Windows の job ではさらに staticcheck の U1000（使われていない識別子）を `-matrix` で GOOS=windows と GOOS=linux の両方のビルドについて実行する（全部の組み合わせで使われていないものだけが落ちる）。job は全部 GitHub-hosted の標準の runner（ubuntu-latest と windows-latest）で動く。細部は `.github/workflows/ci.yml` の冒頭に書いてある。

ffmpeg / ffprobe を使うテストは、見つからなければ `t.Skip` する。CI は Linux の ffmpeg を workflow の中で apt で入れて有ることを確かめ、Linux で skip されたテストがあれば失敗にする。Windows は skip を許す。

### フロントエンド（Web UI）

SPA は `web/` にある（TypeScript + React + Mantine、Vite、pnpm）。Node と pnpm の版は `mise.toml` で固定してある。作りは [ADR 0008](adr/0008-web-ui-shape.md)。Go だけを触る人は Node が要らない（`web/dist/.gitkeep` があるので `go build` と `go test` は通り、仮の画面が出る）。

共通の部品は `web/src/ui/` にある。成功の知らせは `notifySuccess`（`toast.ts`）で、操作の API が成功した直後にトーストに出す（そのあとの一覧の読み直しの失敗は別のエラー）。失敗は消えると読み逃すのでその画面の Alert に出す。表の見出しは `SortableTh` で並べ替える。

開発サーバー: 依存を入れ、`rajikura serve` を起動しておいて Vite の開発サーバーを `/api` の中継先につなぐ。初めて起動したときは、ログか `./data/setup-code.txt` のセットアップコードを画面に入力してパスワードを決める（[web-ui.md の「初めて開いたとき」](web-ui.md#初めて開いたとき)）。

```bash
mise install                  # mise.toml の Node と pnpm を入れる
cd web && pnpm install
cd ..
rajikura -data ./data serve   # 端末 1: API（既定の -listen は :8080）
cd web && pnpm dev            # 端末 2: http://localhost:5173。/api は :8080 に中継する
```

`serve` の `-listen` を変えているときは、環境変数 `RAJIKURA_API`（例: `http://localhost:9090`）で中継先を指す。セッションの cookie は `Secure` だが、`localhost` は例外として扱うブラウザが多い（Chrome で確かめた手順ではない。未確認）。

画面の操作を足すときは、API が断ったとき・失敗したときの画面の表示のテストも足す（成功の経路だけにしない）。

検査とビルド（CI の `web` の job と同じ）:

```bash
cd web
pnpm typecheck
pnpm test
pnpm build
```

ビルドと埋め込み:

- 出力先は `web/dist`。中身は `.gitignore` で外し、`.gitkeep` だけを入れてある（go:embed が通るように。`web/embed.go`）。
- Vite の `build.emptyOutDir` は `false`（`true` だと `.gitkeep` が消えて Node なしの `go build` が通らなくなる）。古い成果物は、`pnpm build` が先に `scripts/clean-dist.mjs` で消す（`vite build` だけでは消えない）。
- ビルドした後に `go build ./cmd/rajikura` すると、`web/dist` が埋め込まれる。
- コンテナイメージは、Dockerfile の Node の段で `web/` をビルドして埋め込む。Node の版は Dockerfile の `FROM node:...` の tag で指すので、`mise.toml` の `node` と揃える（ずれると CI の `web` の job が落ちる）。

### Windows のトレイを埋め込んでビルドする

`rajikura.exe` には Windows のトレイ（`rajikura-tray.exe`）を埋め込む。repo で自分でビルドするときは、トレイを先にビルドして `cmd/rajikura/traybin` に置いてから `rajikura.exe` をビルドすると、トレイが埋め込まれる（Release の `rajikura.exe` も、Dockerfile の中で同じ順にビルドする）。

```bash
CGO_ENABLED=0 GOOS=windows GOARCH=amd64 go build -ldflags "-H windowsgui" -o cmd/rajikura/traybin/rajikura-tray.exe ./cmd/rajikura-tray
CGO_ENABLED=0 GOOS=windows GOARCH=amd64 go build -o rajikura.exe ./cmd/rajikura
```

- 置かずにビルドした `rajikura.exe` の `service install` は、「この rajikura.exe にはトレイが入っていないので、トレイはインストールしない」と出して、トレイをインストールせずにサービスをインストールする。
- 置かずにビルドした `rajikura.exe` の `tray install` は、何もせずに「この rajikura.exe にはトレイが入っていない（Release の rajikura.exe には入っている）」と出して失敗する（終了コード 1）。
- トレイの exe だけを試すときは、1 行目で `cmd/rajikura/traybin` にできた `rajikura-tray.exe` をダブルクリックで起動する（ログイン時の起動は、トレイのメニューで登録する）。
- `-H windowsgui` でビルドするので、起動しても窓は出ず、端末にも何も出さない。出すものは [windows.md のトレイのログ](windows.md#トレイのログ)に書いてある。

`service install` は、トレイを差し替える前に、動いている前のトレイを次のとおり終わらせる。

- 差し替える前に、`service install` と同じセッション（端末を開いた画面）で動いている前のトレイに終了を頼み、終わるのを最大 10 秒待つ。
- 頼み方は、トレイのメニューの「終了」と同じ（トレイの隠れた窓に `WM_CLOSE` を送る）。fyne systray v1.12.2 のソースでは、それで通知領域のアイコンを消して終わる。外から送ったときの振る舞いは、動かして確かめていない（未確認）。
- 止めるのは、exe の名前が `rajikura-tray.exe` のトレイで、置き場所は問わない（`cmd/rajikura/traybin` から起動したトレイも止める）。終わったら「動いていた前のトレイを終了した」と出す。
- ほかのユーザーのセッションで動くトレイには頼まないので、そのトレイは前の版のまま動き続け、終了して起動し直すか、ログインし直すと新しい版になる。

### README のスクリーンショットを撮り直す

README の冒頭の画像（`docs/images/` の `guide.png`・`jobs.png`・`shows.png`。番組表・ジョブ・番組の PC 幅）と、案内のサイトがスマホの幅で出す番組表（`docs/images/guide-sp.png`。幅 375・高さ 812 を 2 倍の解像度で撮る）は、人の手で撮らず、次のコマンドで作り直す。画面を変えたら、気づいたときに撮り直す（撮り直しを強制する検査は無い）。

```bash
cd web
pnpm install
pnpm screenshots
```

- 画面に映るのは、`web/mock/data.ts` の架空のダミーのデータだけ（局・番組名・出演者・説明・画像のすべて）。radiko の実際の番組表は映さない（[ADR 0028](adr/0028-publish-as-oss-under-radiko-terms.md)）。
- `pnpm screenshots`（`web/scripts/screenshots.mjs`）は、ダミーのデータで `/api` に答える Vite の開発サーバー（`vite --mode mock`。`web/mock/plugin.ts`）を立て、ヘッドレスのブラウザで撮る。`rajikura serve` にも radiko にもつながらない。ブラウザの時計は `web/mock/data.ts` の `MOCK_NOW` に固定するので、何度流しても同じ画像になる（ブラウザの描画の違いは除く）。
- ブラウザは手元の Microsoft Edge（`playwright-core` の `channel: "msedge"`）。ブラウザは別に入れない。Chrome を使うなら環境変数 `SCREENSHOT_CHANNEL=chrome` を付ける。
- `guide.png` を撮り直して番組表の見た目が変わったら、案内のサイトの番号の丸の位置（`site/index.html` の `.pin`）も合わせ直す。
- PC 幅の画面の画像（`guide.png`・`jobs.png`・`shows.png`）を撮り直したら、X などのリンクのカードの画像 `docs/images/card.png` も作り直す。カードは元の HTML `web/scripts/card.html`（1200x630）を `web/scripts/card.mjs` で撮る。画面の画像と `web/public/favicon.svg` を直接読むので、コピーは持たない。書体 BIZ UDPGothic を Google Fonts から読むので、ネットにつながる状態で流す。CI や Workers Builds の中では撮らず、撮った PNG をコミットする。カードの表題欄にはライセンスの名前が出ているので、ライセンスが変わったときも、カードの画像を作り直す。

  ```bash
  cd web
  pnpm card
  ```

- ダミーの画面を自分で見るだけなら `pnpm dev:mock`（http://localhost:5173）。読み出しに答え、書き込みは番組表からの予約とその取り消し（番組の追加・差し替え・削除と、1 回の予約の追加・削除。開発サーバーを止めるまで覚える）だけを受け付け、ほかは 405 で断る（通知の画面が開くたびに呼ぶ `POST /api/notifications/read` は、何もせず成功で答える）。番組名の食い違う放送回は、土曜の「ほしぞらFM」の 16:00〜19:00 にある。
- ダミーのデータの口は `pnpm dev:mock` のときだけ効き、`pnpm build` の成果物（`serve` に埋め込む Web UI）には入らない（`web/vite.config.ts` が `--mode mock` のときだけプラグインを足し、プラグインは開発サーバーだけに効く）。
- 画面の型（`GuideAiring`・`JobSummary`・`Show`・`Keyword`・`KeywordAiring`・`ApiToken` など）を変えたら、`pnpm typecheck` が `web/mock/` の型の食い違いで落ちるので、ダミーのデータを直す。

## 開発の決まり

- SQLite のドライバは `modernc.org/sqlite`（cgo 不要）。マイグレーションは、埋め込んだ SQL を順に当てる仕組みを自前で書く。
- 時刻は日本時間で扱う。`time.LoadLocation("Asia/Tokyo")` を使い、`time/tzdata` を埋め込む（Windows とコンテナでも動かすため）。
- テストで radiko に実際につながない。`httptest` で偽のサーバーを立てる。
- radiko のタイムフリーのプレイリストは、自分のエリアの外の局を頼んだときも、トークンが無効なときも、同じ 403（本文 `forbidden`、ヘッダ `X-Radiko-Reject-Code: 113`）を返し、ステータス・本文・reject code のどれでも見分けられない（2026-11-07 に非会員の認証で 2 つの配信の候補から取って確かめた）。そのため、試行の失敗からはエリアの外かを決めず、エリアフリー・ダブルプランでない会員種別では展開で自分のエリアの外の局に予約を当てない（#32）。
- 設定（保存先、会員種別など）は DB に置き、人は Web UI で変える（[ADR 0015](adr/0015-settings-and-secrets-in-db.md)）。設定・番組を TOML で受け渡す口は無い（[ADR 0017](adr/0017-backup-by-db-copy.md)）。DB を開く前に要る起動の設定は、`serve` のフラグ `-data`・`-listen`・`-allowed-hosts` だけ。
- Web UI の画面の挙動（並び、知らせ方、入力の受け付け方など）を変えるときは、`docs/web-ui.md` のその画面の節を、番組・キーワード・設定の画面なら `docs/shows.md`・`docs/settings.md` のその箇所も、同じ PR で直す。API の挙動（`/api/` のルート、要求と応答の形、断るとき）を変えるときは、`docs/api.md` を同じ PR で直す。
- コミットは Conventional Commits。次の PR の決まり（`Closes #N`）は作者の開発の決まりで、外の人に求めるものではない（Pull Request は受けていない）。作者の PR は `Closes #N` を書く（Renovate の PR は issue を持たないので例外）。
- docs の地の文は用語集（`GLOSSARY.md`）の言葉で書く。Web UI の画面のラベルや文を引くところは、括弧か鉤括弧に入れ、用語集の言葉と画面の言葉が違うときだけ添える（例: 連結（画面では「パートを 1 つのファイルにつなぐ」））。
- シェルのテスト（`scripts/*_test.sh`）は、通った例ごとに `ok: <名前>` を出す（落ちた例は `FAIL:`、最後に `通った: N 件、失敗: M 件`）。テストを足したと書くときは、この出力に名前が出ていることを確かめる。
- コードのコメントとテスト名には、issue の決定の番号（「決定 4」）を書かず、中身で書く。引くなら issue の番号を付ける。
- docs と README.md と案内のサイトの HTML（`site/*.html`）と `GLOSSARY.md` の定義文に、`GLOSSARY.md` の `_Avoid_` の語を書かない（`scripts/check-glossary.sh` が CI の Linux で検査する。`docs/adr/` は対象外）。`_Avoid_` の行には語だけを書く。照合の細則、免除の書き方、`GLOSSARY.md` に求める書式はスクリプトの冒頭に書いてある。検査の正規表現を変えたら `scripts/check-glossary_test.sh` に例を足す。
- docs と README.md がバッククォートで名指しするコードのパス（`internal/…`・`cmd/…`）と `型.メソッド`（`Store.ListJobs` など）は、実在するものだけを書く（`scripts/check-code-refs.sh` が CI の Linux で検査する。`docs/adr/` も対象）。免除と細則はスクリプトの冒頭に書いてある。検査の形を変えたら `scripts/check-code-refs_test.sh` に例を足す。
- Go のコメントが名指しする `.go` のファイルは、実在するものだけを書く（`scripts/check-go-comment-refs.sh` が CI の Linux で検査する）。`internal/…`・`cmd/…` で始まるパスは repo root から、スラッシュの無い名前は同じディレクトリで照合する。別のパッケージのファイルはパスで書く。免除（コメント末尾の `code-ref-ok: 名指し`）と限界はスクリプトの冒頭に書いてある。検査の形を変えたら `scripts/check-go-comment-refs_test.sh` に例を足す。
- 置き換え済み（索引で `Obsoleted by 新`）の ADR を指す参照は、コードのコメントと docs に残さず、置き換え先へ向ける（`scripts/check-adr-refs.sh` が CI の Linux で検査する）。対象は `cmd/`・`internal/`・`web/src/`・`scripts/` のソースのコメントと、`docs/`（`docs/adr/` を除く）・`README.md`・`GLOSSARY.md`。`docs/adr/` の中は対象外で、`Updated by`（一部だけの更新）の ADR を指す参照は通す。参照の形・免除（決めた当時の文脈で古い ADR を指す行だけ）・細則はスクリプトの冒頭に書いてある。検査の形を変えたら `scripts/check-adr-refs_test.sh` に例を足す。
- 「足したら直す列挙」の印は、列挙の項の名前で書く（`scripts/check-fix-markers.sh` が CI の Linux で検査する。git が追うファイルが対象で、`docs/adr/` とこの docs の「足したら直す列挙」の節は対象外）。列挙のどれかの項の印が 1 つも無いか、列挙に無い名前の印があるか、Go・TS の行だけのコメントの印がコメントのブロックの途中（次の行が文字のある `//` の行）にあると落ちる。印の付け忘れは見つけない。細則はスクリプトの冒頭に書いてある。検査の形を変えたら `scripts/check-fix-markers_test.sh` に例を足す。
- docs の頭の目次（本文の `## ` の見出しへのリンクの箇条書き）は、本文の `## ` の見出しと順・数・アンカー・表示を合わせる（`scripts/check-toc.sh` が CI の Linux で検査する。`docs/*.md` が対象で、目次を持たない docs と `###` 以下の入れ子の項は見ない）。目次の作り直しはしない。細則はスクリプトの冒頭に書いてある。検査の形を変えたら `scripts/check-toc_test.sh` に例を足す。
- 案内のサイト（`site/`）は、`scripts/build-site.sh` で `site/` と `docs/images/` の画像とアイコン（`web/public/favicon.svg`）を 1 つのフォルダに組み立てて出す。CI と Workers Builds は同じこのスクリプトで組み立てる。Workers Builds は main への push で組み立てとデプロイを行い（設定は `wrangler.jsonc`、Worker のソースは `site-worker/index.js`）、`scripts/check-site.sh` の検査が通ったときだけデプロイする。本番以外のブランチの Preview は作らない。組み立てに要るファイルを `site/` の外に足したら、Workers Builds の build watch paths にも足す。組み立てた中身は、`index.html` が指す画像・CSS・アイコンが全部有ること、インストール方法のリンクが GitHub Release の最新（`releases/latest`）と `docs/getting-started.md`・`docs/windows.md` を指すこと、外の URL のスクリプトとアクセス解析が無いこと、ページを開くと外へつなぎに行く link（stylesheet・preconnect・dns-prefetch・preload・prefetch・modulepreload・icon・apple-touch-icon・manifest）が Google Fonts の分（`https://fonts.googleapis.com` の stylesheet と、そことhttps://fonts.gstatic.com への preconnect）を除いて外の URL を指さないこと（canonical・alternate の link と `<a href>` は外の URL でもよい）、`<style>` の中の外の `@import`・`url()` と、`<img>`・`<source>`（`src`・`srcset`）・`<iframe>`・`<video>`・`<audio>`（`src`。`<video>` は `poster` も）の外の URL と、style 属性の `url()` の外の URL と、`<style>` の中で文字列で書いた外の URL（`image-set` など）が無いこと、src の無いインラインの `<script>` の中の外の `import` が無いこと、OGP の meta（`og:title`・`og:description`・`og:image`）が有り、`og:image` が案内のサイトの URL からの絶対の URL で、組み立てた中にその画像が有ることを、`scripts/check-site.sh` が CI の Linux で検査する。細則はスクリプトの冒頭に書いてある。検査の形を変えたら `scripts/check-site_test.sh` に例を足す。

## docs の書き方

- 使う人向けの docs（`README.md`・`docs/getting-started.md`・`docs/cli.md`・`docs/settings.md`・`docs/notifications.md`・`docs/web-ui.md`・`docs/shows.md`・`docs/recording.md`・`docs/backup.md`・`docs/windows.md`・`docs/kikidame.md`）と、API を呼ぶ人向けの `docs/api.md` には、今どう動き、どう使うかだけを書く。理由と経緯は ADR に置き、リンクで指す。
- 使う人向けの docs に書かないもの:
  - 検証の記録（「実機」で確かめた話、「未確認」の書き方の多く）、計測値、テストファイルの名前、作者の機器、「人の経験による」の書き方。使う人の判断に効く制限だけを、事実の 1 文で残す。「確かめていない」「確かめたことはまだ無い」「未確認」「実機」「検証した」「動かして確かめ」と、年月日と「確かめ」「検証」「計測」「測定」が同じ行にある組は、`scripts/check-user-docs.sh` が CI の Linux で落とす
  - 実装の仕様（aria-label、localStorage のキー、内部の関数名・型名、送る周期、内部で叩く API の口など）。API を呼ぶ人に要るもの（API の口・欄・本文の例）は `docs/api.md` に置く。使う人向けの docs に rajikura の API のパス（`/api/…`）や、`docs/api.md` がバッククォートの中で挙げる欄の名前（camelCase の識別子。`{…}` の中も含む。`timeFree30Excluded`・`createdAt` など）や、スクリプトの一覧にある小文字 1 語の欄をバッククォートに入れた箇所（`switchable` など）を書くと、`scripts/check-user-docs.sh` が CI の Linux で落とす（外の URL の中の `/api/` と欄の名前は当てない。小文字 1 語の欄は、一覧にある名前だけを当て、地の文や一般の語（`kind`・`name` など）は当てない。`docs/api.md` に小文字 1 語の欄を足したら、`scripts/check-user-docs.sh` の一覧にも足す。足し忘れは検査で見つからないが、一覧の名前が `docs/api.md` から無くなれば落ちる。対象の一覧は上の項と揃え、どちらかを直したらもう一方も直す。例文テストは `scripts/check-user-docs_test.sh`）
  - 廃止したものの「無い」の文。新しい読者は、前にあったことを知らない
  - 決めた・確かめた日、「人が申告した」、設計の議論や PR の話。決まりの 1 文と ADR・issue へのリンクにする
- 1 段落は 1 つの事柄にし、目安は 200 字まで（検査にはしない）。箇条書きの 1 項目にも事柄を 1 つだけ書く。
- 100 行を超えるファイルは、冒頭に節の目次を置く。
- 案内のサイトと README とリリースノートの文は [public-writing.md](public-writing.md) に従う。この文書は作者のほかの製品と共通の写しなので、ここだけを直さない。README は、使う人向けの docs の決まりにも従う。

## 画面の文言の決まり

Web UI の画面に出る文言（ラベル、ボタン、説明、エラー、確認の文、トースト、`aria-label`、`title`、ページの `<title>` を全部含む）を書く・直すときの決まり（#201）。用語集の語は変えず、画面の呼び名だけをこの決まりで整える。

- 文体: ボタンとラベルは短い言い切り（「保存」「録音する」）。文は「です・ます」。
- 長さ: ラベルの補足は 1〜2 文で要点だけにし、字数では縛らない。知らないと困る警告（名前を変えるとファイルが移る、など）は、短くして文を残す。
- 操作の動詞:
  - 破壊的な操作は、ボタン「削除」、文「削除しますか」「削除しました」。API トークンだけ「失効」。
  - 入力を捨てて戻る操作は「キャンセル」、画面を閉じるだけの操作は「閉じる」。
  - 直前の操作を戻す操作（番組表のトーストなど）は「取り消す」。進行中の処理を止める操作は「中止」、選択や設定を外す操作は「解除」。
  - 1 回の予約をなくす操作は「削除」（予約そのものを消す操作なので）。「解除」は、選択や設定を外す操作だけに使う。
  - 「消す」「やめる」は使わない。
- 失敗: 「〜できませんでした。」の後に、原因に合った次の一手を書く。「通信を確かめてください」は通信が失敗したときだけ、認証が切れたときは「ログインし直してください」。入力の誤りと設定の不備は、原因を直接書く。HTTP ステータスなどの内部情報は本文に出さず、詳細として小さく添える。原因が分からない失敗の次の一手は「時間をおいて、もう一度お試しください。」に揃える。
- 空の表示: 一覧が空のときは「〜はありません。」。バッジなどの短い語は「なし」でよい。文では「無い」「ない」を使わない。選択式で何も選んでいない状態は「未選択」と言う。
- 進行中と成功: 進行中は「〜しています」、成功は「〜しました」。状態のバッジは用語集の語をそのまま使う。
- 内部名: 相手の画面と突き合わせる設定の項目名（IdP の `client secret` など）は残す。コマンド名とフラグは出さず、「サーバーの起動の設定」のように言う（用語集の語）。
- 用語集との関係: 用語集で「当たる」「足す」と言う場面も、画面では「対象になる」「追加」と言う。画面の語が用語集の語と違うときは、用語集のその項に「画面では〜」の注記を置く。
- 表記: 数字・英字と日本語の間は半角スペースを入れる（「1 つ」「API トークン」）。名前（画面が決めた項目名も、番組名・局名・トークン名・キーワードのような人や radiko が決めた名前も）を文に差し込むときは、`joinName`（`web/src/ui/text.ts`）でつなぎ、名前が英字・数字で終わるときだけ空ける（#248）。
- 数と単位: 数は半角数字で書き、数と単位の間も空ける（「5 分」「1 時間 30 分」「3 件」）。
- 句点: 文には付け（「保存しました。」）、ボタン・ラベル・バッジ・Alert の見出し・placeholder・モーダルの題には付けない。
- 確認ダイアログの題: 対象と動詞の言い切り（「番組を削除」）。「する」「しますか」は付けない。本文は「削除しますか？」と全角の「？」で聞き、後に文が続くときは「？」の後に半角スペースを 1 つ空ける（理由は t-seki/kikidame#106 の決定のとおり）。
- 通知種別のラベル: 名詞止めか事象を表す語（「期限間近」「スリープから起こせなかった」）にする。
- 「連携」: トレイと、IdP のアカウントの結びつけにだけ使う（用語集の「連携」はトレイの語なので、IdP で使う画面の語は、用語集のその項に「画面では〜」の注記を置く）。Jellyfin など別の対象には、「接続」のような動作の語か、対象を明示した語を使う。
- API の文字列: API が返した文字列をそのまま画面に出す箇所は、画面側で言い換えるか、API 側の文言も揃えるかを、見つけた箇所ごとに決める。
- 文言を変える PR は、同じ PR で `docs/web-ui.md`、用語集の「画面では〜」の注記、テストも直す。

## ADR の決まり

公開した後は、決定を変えるときに、古い ADR に注記を足さず、新しい ADR を書く。

1. 新しい ADR の決定の冒頭に、古い ADR との関係を書く。古い ADR の決定を全部書き直したときは「ADR N を置き換える。」、一部だけ変えたときは「ADR N の一部を更新する。変えるのは…」と書く。
2. 索引（`docs/adr/README.md`）では、古い ADR の題の後に、置き換えたら `（Obsoleted by 新しい番号）`、一部だけ更新したら `（Updated by 新しい番号）` と書く。
3. 「置き換える」と書くなら、残す決定も含めて全部を書き直す（新しい ADR に「ADR N のまま」を使わない）。残す決定があるなら、置き換えでなく一部の更新にする。過去の ADR の本文は直さない。

コードのコメントと docs は、`Obsoleted by` の ADR を指したままにしない（検査は「開発の決まり」にある）。

## コード上の名前

用語集には実装の話を書かない決まりなので、用語とコードで使う英語名の対応はここに置く。

| 用語 | コード |
| --- | --- |
| 番組 | `Show`（DB は `shows`、API は `/api/shows`） |
| 番組名 | `Airing.Title` |
| 放送回 | `Airing`（radiko の番組表の `Program` も放送回に当たる） |
| 放送日 | `BroadcastDay` |
| 休止回 | 状態としては持たない（当たらなくなった放送回をジョブから外す処理で表す） |
| 当たらない日 | domain の `UnmatchedDay`（求めるのは `domain.FindUnmatchedDays`）。DB は `unmatched_days`、API は `GET /api/shows` の `unmatched_days`、通知の種類は `unmatched_day` |
| 予約 | 総称の型は無い（`Weekly` と `Once`。総称の名前が要るときは `Schedule`） |
| 毎週 | `Weekly`（作るのは `NewWeekly`。DB・JSON は `weekly`） |
| 1 回 | `Once`（DB は `onces`、API は `/api/shows/{name}/onces`、JSON は `onces`） |
| キーワード | `Keyword`（domain の `domain.Keyword`。DB は `keywords`、API は `/api/keywords`） |
| 録音 | （一連の処理を指す型は無い） |
| 入手 | `Fetch`（試行の段階の値は `fetch`。画面では「入手」） |
| タイムフリーからの録音 | （方式を表す型は無い。`Job.Live` が false のジョブ。入手は radiko の `Client.FetchTimefree`） |
| ライブ録音 | domain の `Job.Live`（判定は `domain.LiveAirings`）。拾うのは `Store.ClaimDueLive` と `Store.ClaimDueLiveSave`（録音期限を過ぎた、保存だけのやり直し）（途中で止まったものは `Store.RunningLive`）、録るのは app の `internal/app/live.go`、入手は radiko の `Client.FetchLive`。ジョブの API の JSON は `live`（画面では「ライブ録音」） |
| タイムフリーの対象外 | domain の `Airing.TimeFreeExcluded`（値は、`Airing.OutOfArea` が立っていなければ `TimeFreeFlags.InNG`、立っていれば `TimeFreeFlags.OutNG`。radiko の番組表の `ts_in_ng`・`ts_out_ng`、`Program.TSInNG`・`Program.TSOutNG`。DB は `job_airings.ts_in_ng`・`job_airings.ts_out_ng`）。番組表の API の JSON は `notAvailable`（画面では「ライブで録る」）。フラグの読み方は #27 |
| 自分のエリア | radiko の `Token.AreaID`（認証の応答のエリア ID）。最後に見た値は DB の `app_state` のキー `own_area`（読み書きは `Store.OwnArea`・`Store.SetOwnArea`）。比べるのは app の `App.SeeOwnArea`（番組表の画面の認証は `RadikoAreaGuide.OnArea` から）、変わったときの付け直しは `internal/app/own_area.go`。通知の種類は `area_changed` |
| 全国の検索 | 番組表の API の `GET /api/guide/search?scope=all`（server の `guideScope`、応答の JSON は `scope`・`failedStations`・`stationAreaName`・`stationAreaId`）。探すのは app の `RadikoAreaGuide.NationwideAirings`（app の `NationwideGuide` を満たす。`internal/app/nationwide.go`）、裏の取り込みは `App.runNationwide`（`RadikoAreaGuide.PrefetchNationwide`）、全国の分を捨てるのは `RadikoAreaGuide.DropNationwide`（radiko の `Client.DropStationPrograms`）。取り直しを緩めて読むのは radiko の `Client.ProgramsRelaxed`。画面の URL は `?scope=all`（[ADR 0035](adr/0035-nationwide-search-from-prefetched-station-guides.md)） |
| 自分のエリアの外の局 | domain の `Airing.OutOfArea`（DB は `job_airings.out_of_area`）。決めるのは、展開では app の `App.markOutOfArea`（エリアフリー・ダブルプランでないときに、その局に番組の予約を当てないか（#32）は `App.unrecordableOutOfArea` で、当てないなら `domain.WithoutStation` でその局の予約を外して展開する）、番組表の画面では `RadikoAreaGuide.AreaAiringsOf`（自分のエリアの局一覧に無い局で立てる）、キーワードの照合（`App.keywordHits`）とプレビュー（server の `previewKeyword`）では app の `OutOfAreaKeywordStations`（名指しした局のうち、自分のエリアの局一覧に無い局の番組表を足して引いて立てる）。局の一覧の API の JSON は `outOfArea`（server の `ownStations` で決める） |
| ジョブ | `Job` |
| 再試行待ち | domain の `StateRetrying`（DB と JSON は `retrying`）。録音か検証に失敗したジョブの状態で、画面では「録音予定（再試行待ち）」。人は手動再試行で戻せる（CLI は `retry`） |
| 期限切れ | domain の `StateExpired`（DB と JSON は `expired`）。録音期限までに録音できなかったジョブの状態で、画面では「録音できなかった」 |
| 録音予定 | DB には持たず、読むときに決める。番組表の API とキーワードの API の `state` は `planned`（決め方は `internal/server/guide.go` の冒頭と store の `recordState`。キーワードの側の定数は `KeywordAiringPlanned`） |
| 録らない予定 | 状態は `StateSkipped`（DB と JSON は `skipped`）で、確定の前（`Job.Settled` が false。DB は `jobs.settled` が 0、JSON は `settled` が `false`、番組表の API の `state` は `skip_planned`）。放送回をそうするかは `Show.Hit`（`HitSkip`）。人が決めたものは `Job.ByPerson`（DB は `jobs.by_person`、JSON は `byPerson`。操作は `Store.SkipByPerson`・`Store.RecordByPerson`、API は `POST /api/jobs/{id}/skip`・`record`）。通知の種類は `skip_planned`・`unskipped` |
| 録らなかった | 「録らない予定」と同じ状態で、確定した後（`Job.Settled` が true。DB は `jobs.settled` が 1、JSON は `settled` が `true`）。確定させるのは domain の `Expand`（最初の試行の時刻を過ぎた展開）と `Store.SettleSkipped` |
| 録り直し | 受け付けるかは domain の `domain.CheckRerecord`、操作は `Store.Rerecord`、前の保存先の上書きは library の `StoreOver`。API は `/api/jobs/{id}/rerecord`、JSON は `rerecordable`、CLI は `rerecord`（[ADR 0036](adr/0036-rerecord-deadline-follows-current-membership-and-own-area.md)） |
| 試行 | `Attempt` |
| 進捗 | app の `app.Progress`（serve のメモリにジョブごとに持ち、読むのは `App.JobProgress`。DB には持たない）。server が読む口は `server.Progresses`（`UI.Recorder` が満たせば使う）。ジョブの API の JSON は `progress`（`stage`・`fetchedSeconds`・`totalSeconds`）。タイムフリーの入手でチャンクを書くたびに呼ぶ口は、radiko の `Client.FetchTimefree` の引数 `onChunk` |
| 録音期限 | `Deadline` |
| 会員種別 | `Membership`（設定のキーは `membership`。保存したときにまだ終わっていないジョブの録音期限を付け直すのは `Store.ReviseDeadlines`（録音期限を求めるのは `domain.ReviseJobDeadline`）、保存を受けて展開役に頼むのは app の `App.SettingsApplied`。自分のエリアが変わったときも同じ付け直しを通る） |
| radiko のログイン | radiko の `Client.Authenticate` の中で行う（`internal/radiko/login.go`。セッションを捨てるのは `Client.ResetLogin`、会員種別かログイン情報を保存する前に試すのは `Client.TryLogin`、そのとき通ったセッションを持たせるのは `Client.AdoptLogin`、結果は `radiko.LoginEvent` で、サービスの異常を書くのは app の `App.LoginResult`）。サービスの異常の種類は `login` |
| ログイン情報 | 設定のキーは `radiko.mail` と秘密の `radiko.password`（`config.Config` の `RadikoMail`・`RadikoPassword`）。radiko に渡す形は `radiko.Account`（作るのは app の `Settings.RadikoAccount`） |
| タイムフリー30 の対象外 | domain の `domain.ExcludedFromTimeFree30`（値は、`Airing.OutOfArea` が立っていなければ `TimeFreeFlags.PlusInNG`、立っていれば `TimeFreeFlags.PlusOutNG`。radiko の番組表の `tsplus_in_ng`・`tsplus_out_ng`、`Program.TSPlusInNG`・`Program.TSPlusOutNG`。DB は `job_airings.tsplus_in_ng`・`job_airings.tsplus_out_ng`）。番組表の API の JSON は `timeFree30Excluded`（会員種別がタイムフリー30・ダブルプランのときだけ立つ。画面では「タイムフリー30 の対象外」） |
| 分割番組 | domain の `Show.Split`（型は `SplitMode`。値は `SplitNone`・`SplitJoin`・`SplitSeparate`、JSON のキーは `split` で値は `"none"`・`"join"`・`"separate"`。分割番組かは `Show.IsSplit`）、library の `Input.Split`。DB は `shows.split` と `shows.join_airings` の 2 つの列 |
| 無効な番組 | domain の `Show.Disabled`（JSON は `enabled` が `false`、DB は `shows.enabled` が 0） |
| 連結 | domain の `Show.Joins`（`Show.Split` が `SplitJoin`）。DB は `shows.join_airings` |
| パート | `Part` |
| 欠落 | `Missing` |
| チャプター | radiko から取るのは radiko の `Client.Chapters`（型は `radiko.Chapter`）。ファイルに入れる形は media の `media.Chapter` で、書くのは `Tools.RemuxWithChapters`・`Builtin.RemuxWithChapters`（形は `internal/media/chapter.go`）。保存したファイルのチャプターだけを書き直すのは `Tools.WriteChapters`・`Builtin.WriteChapters`（音声のサンプルが元と同じかの確かめは `SameAudio`、ファイルの置き換えは library の `library.Rewrite`）。保存の試行で取るのは app の `App.fetchChapters`。設定のキーは `chapters`（`config.Config` の `Chapters`）。入ったかの値は domain の `domain.Chapters`（`Job.Chapters`。値は `added`・`waiting`・`not_added`、値なしは空。DB は `jobs.chapters`、ジョブの API（一覧と詳細）の JSON は `chapters`。[ADR 0027](adr/0027-chapters-refetched-by-rerecording.md)・[ADR 0038](adr/0038-chapter-write-not-made-worse-by-transient-failure.md)） |
| チャプターの取り直し | 保存のときに待つかを決めるのは `domain.ChaptersAfterSave`、API を引いた後に決めるのは `domain.CheckChapters`（間隔は `domain.ChapterCheckInterval`、打ち切りは `domain.ChapterCheckFor` と `Job.ChapterCutoff`）。待っているジョブの API を引くのは app の `App.checkChapters`、保存したファイルに書き込むのは `App.writeChapters`。DB は `jobs.chapters_check_at`（`Job.ChapterCheckAt`）と `job_airings.chapter_wait`（`Job.ChapterWaits`）。読むのは `Store.DueChapterChecks`、書くのは `Store.UpdateChapterWait`・`Store.FinishChapterWrite`。書き込みの前の引き直しで一時的に取れないときの判定は `domain.DecideChapterWrite`（書き込みのやり直しの上限は `Job.ChapterRetryLimit`、次に引く時刻は `domain.NextChapterRetry`）。チャプターの書き込みの履歴は `domain.ChapterWrite`（DB は `chapter_writes`、読むのは `Store.ChapterWrites`、ジョブの詳細の API の JSON は `chapterWrites`）。連結したファイルのパートの長さは DB の `job_part_lengths`（書くのは `Store.SetPartLengths`、読むのは `Store.PartLengths`、残っていないときに番組表で代えるのは `domain.ChapterParts`）。前の版の取り直しの試行の印 `jobs.chapters_refetch` は読み書きしない（[ADR 0027](adr/0027-chapters-refetched-by-rerecording.md)・[ADR 0038](adr/0038-chapter-write-not-made-worse-by-transient-failure.md)） |
| チャプターの入れ直し | 受け付けるかは domain の `domain.CheckChapterRedo`（まとめてのときに当たるかは `domain.ChapterRedoInAll`）、頼みを書くのは `Store.RequestChapterRedo`・`Store.RequestChapterRedoAll`（DB は `jobs.chapters_redo_at`、`Job.ChapterRedoAt`）、録音のループで拾うのは app の `App.redoChapters`（読むのは `Store.DueChapterRedos`、書き込みはチャプターの取り直しと同じ `App.writeChapters`、結果を書くのは `Store.FinishChapterRedo`）。チャプターの書き込みの履歴の `by` は `redo`（`domain.ChapterWriteByRedo`）。API は `/api/jobs/{id}/chapters`・`/api/jobs/chapters`、JSON は `chaptersRedoable`・`chaptersRedoRequested`・`accepted`、CLI は `chapters`（[ADR 0038](adr/0038-chapter-write-not-made-worse-by-transient-failure.md)） |
| 保存先の移し | 名前の変更で頼みを書くのは `Store.ReplaceShow`、人の頼みを受け付けるかは domain の `domain.CheckOutputMove`、頼みを書くのは `Store.RequestOutputMove`（DB は `jobs.move_requested_at`、`Job.MoveRequestedAt`）。録音のループで拾うのは app の `App.moveOutputs`（読むのは `Store.DueOutputMoves`、結果を書くのは `Store.FinishOutputMove`）。移し先を組むのは library の `library.MovedPath`、移すのは `library.Move`（大文字・小文字だけの違いで元を退避する名前は `library.AsidePath`）、移し先の控えを書くのは `Store.SetOutputMoveTo`（DB は `jobs.move_to`、`Job.MoveTo`）、控えのあるジョブの回復は `library.RecoverMove`、古いフォルダの片付けは `library.TidyOldFolder`、`album` のタグの書き換えは `Tools.RewriteAlbum`・`Builtin.RewriteAlbum`。移しの履歴は `domain.OutputMove`（DB は `output_moves`、読むのは `Store.OutputMoves`、ジョブの詳細の API の JSON は `outputMoves`）。API は `/api/jobs/{id}/move`、JSON は `movable`・`moveRequested`、CLI は `move`（[ADR 0039](adr/0039-saved-files-follow-show-rename.md)） <!-- 足したら直す: CLI のサブコマンド --> |
| 設定 | config の `config.Config`（変え方は `config.Patch`。DB は `settings`、API は `/api/settings`、DB の正本と写しの差し替えは app の `app.Settings`） |
| 起動の設定 | config の `config.Boot`（`serve` のフラグ `-data`・`-listen`・`-allowed-hosts`。許すホスト名は `Boot.AllowedHosts`） |
| データのフォルダ | `Boot.DataDir`（`serve` のフラグ `-data`） |
| バックアップ | 作るのは `Store.Backup`（ファイルの名前は store の `store.BackupFileName`。API は `/api/backup`、CLI は `rajikura backup`）。`serve` が自動で取るのは `App.BackupIfDue`（設定は `backup_dir`・`backup_keep`、前に取れた日時は `Store.LastBackupAt`） <!-- 足したら直す: CLI のサブコマンド --> |
| 秘密 | 名前は `config.SecretNames`（`PATCH /api/settings` の本文のキーを `.` でつないだもの）。DB は `secrets`、暗号化は `internal/secret`（鍵のファイルは `rajikura.key`） |
| セットアップコード | server の `server.SetupCode`（作るのは `server.NewSetupCode`。ファイルはデータのフォルダの `setup-code.txt`、API は `/api/setup`） |
| IdP | 設定は config の `config.IdP`（確かめるのは `config.NormalizeIdP`、戻り先の URL は `IdP.RedirectURL`）。DB は `app_state` のキー `idp_settings`（読み書きは `Store.IdPSettings`・`Store.SaveIdPSettings`）、client secret は `secrets` の `idp.client_secret`（`config.SecretIdPClientSecret`。`config.SecretNames` には入れず、`GET /api/settings` に出さない）。API は `/api/idp`（server の `internal/server/idp.go`。セッションでだけ通すのは `UI.sessionOnly`）（[ADR 0042](adr/0042-idp-binding-shows-preferred-username.md)） |
| IdP のログイン | server の `internal/server/idp.go`（始めるのは `UI.startIdPLogin`、戻り先は `UI.idpCallback`、ID トークンの検証は `UI.verifyIdP`。ログインの途中の状態は `idpFlows`、state の cookie は `rajikura_idp_state`）。API は `/api/idp/login`・`/api/idp/callback`・`/api/idp/login-option` |
| 紐づけ | DB は `app_state` のキー `idp_binding`（読み書きは `Store.IdPBinding`・`Store.SetIdPBinding`・`Store.DeleteIdPBinding`。`serve -reset-password` の `Store.ResetPassword` も消す）。API は `/api/idp/link`、JSON は `binding`（[ADR 0041](adr/0041-first-password-by-setup-code-and-reset-clears-binding.md)） |
| トレイ | `cmd/rajikura-tray`（exe は `rajikura-tray.exe`。接続先とトークンのファイルは `tray.toml` で、読み書きはトレイと `rajikura` の `service install`・`tray install` が共有する `internal/trayconf`。アイコンの状態は `iconState`）。インストール・アンインストールするのは `cmd/rajikura/tray_windows.go`（`service` と `tray` が共有する処理）と `cmd/rajikura/tray_command_windows.go`（`tray` のサブコマンド） |
| 連携 | トレイの受け口は `cmd/rajikura-tray/link.go`（`startLink`、`POST /callback`）、Web UI の画面は `web/src/tray/TrayLinkPage.tsx`（URL は `/tray-link`）。発行するトークンの名前は「トレイ（<name>）」 |

## 足したら直す列挙

処理・DB の表・待ち受ける口・データのフォルダに置くもの・通知の種類・サービスの異常・CLI のサブコマンドは、コメントと docs に散文で列挙してあり、用語とコードの名前の対応は「コード上の名前」の表にある。機械では漏れを見つけにくいので、足したりやめたりしたときは同じ PR で次を直す。直す場所には、項ごとの名前を付けた印（`足したら直す: <項の名前>`）を、その場所のコメント（Go・TS は `//`、Dockerfile は `#`、md は行末の `<!-- -->`。表の行では最後のセルの中に置き、コードブロックの中や表の見出しの行のように行末に置けない・表を壊しうる場所では、その直前の行や段落に置く）に置いてある。列挙の項に当たる場所を足したら、その場所に印を付ける。Go・TS では、印をコメントのブロックの最後の行に置くか、`//` だけの行で区切った段落に置き、文の間や箇条の途中に挟まない。md の同じ行に `<!-- glossary-ok: … -->` か `<!-- code-ref-ok: … -->` を置くときは、印をそれらより前に置く。過去の ADR（`docs/adr/`）には印を置かず、直さない。印のほかの言及は、「探す語」で repo 全体を grep して探す。

- 保存の後の処理を足す・順番を変える: 印 `足したら直す: 保存の後の処理` を repo 全体で grep する。
- 用語集（`GLOSSARY.md`）に、コードに型・DB の表・JSON のキー・API を持つ語を足す: この docs の「コード上の名前」の表に行を足す。
- DB の表を足す: 印 `足したら直す: DB の表` を repo 全体で grep する。
- `-listen` で待ち受ける口（`/healthz`・`/metrics`・Web UI・API）を足す・やめる: 印 `足したら直す: 待ち受ける口` を repo 全体で grep する。探す語: `/healthz`。
- データのフォルダに置くファイル・フォルダ（`rajikura.db`・`rajikura.key`・`work`・`setup-code.txt`・`logs` など）を足す・やめる: 印 `足したら直す: データのフォルダ` を repo 全体で grep する（この docs の「リリース」の節の `/data` の行には、コンテナに置かない `logs` などは書かない）。探す語: 置くものの名前と「データのフォルダ」。
- 通知の種類を足す・やめる、または既にある種類を送る時期や作る者を変える: 印 `足したら直す: 通知の種類` を repo 全体で grep する。通知の源の数や作り手を変えるなら、`internal/app/notify.go` の package doc も直す。探す語: 既にある種類の定数（`KindSkipped` など）と日本語の言い方（「録らなかった」など）。
- サービスの異常を足す・やめる、または既にある異常の始まり・復旧を書く時期や作る者を変える（上の項も直す）: 印 `足したら直す: サービスの異常` を repo 全体で grep する。探す語: 既にある異常の定数（`KindOutOfArea` など）と日本語の言い方（「エリア外」など）。
- CLI のサブコマンド（`jobs`・`retry`・`skip`・`record`・`rerecord`・`chapters`・`move`・`backup`・`service`・`tray` など）を足す・やめる: 印 `足したら直す: CLI のサブコマンド` を repo 全体で grep する。探す語: 既にあるサブコマンドの名前の並び（`jobs・retry` や `retry`・`skip`）と `rajikura <名前>`。
  - `serve` の API を呼ばないサブコマンド（`version`・`licenses` と、Windows だけの `service`・`tray`）は、`-url`/`-token` の説明・`client_commands.go`・`internal/client/client.go` の列挙には入れない。`service` の操作（`install`・`uninstall`）を足す・やめるとき、`service` とトレイをインストール・アンインストールする振る舞いを変えるとき、`tray` の操作（`install`・`uninstall`）を足す・やめるときは、印 `足したら直す: service の操作` を repo 全体で grep する（`tray` の操作を並べる場所にも、この印を置く）。
- 録音の方式（入手の経路、録る時刻、再試行の有無）を足す・変える・やめる: サービスが何をするかの 1 文を、印 `足したら直す: 録音の方式` の場所（repo 全体で grep する）で揃える。探す語: 「録音」「タイムフリー」「ライブ」「再試行」。過去の ADR は直さない。
- ジョブの状態の移り方（どの失敗で retrying・expired にするか、起動時の回復、手動再試行を受け付ける条件、作業用フォルダを残すか消すか）を変える: 印 `足したら直す: ジョブの状態の移り方` を repo 全体で grep する。散文で機械では食い違いが見つからない。探す語: 「retrying」「expired」「再試行」「作業用フォルダ」。過去の ADR は直さない。
- 機能を足す・変える・やめる: 案内のサイト（`site/index.html`）の売りの文と動かせる条件も見て直す（macOS への対応など。[ADR 0045](adr/0045-landing-site-on-own-domain-and-announce-by-hand.md)）。
- 機能をやめる: やめた機能の名前（型名・関数名・docs の言葉）で repo 全体を grep し、コメントと docs に残った言及を直す。


## リリース

main で `vX.Y.Z` のタグを打つと、`.github/workflows/release.yml` がイメージを `ghcr.io/t-seki/rajikura:vX.Y.Z` に push し、Windows（x64）・Linux（x64・arm64）のバイナリと `SHA256SUMS` を付けた GitHub Release を作る。細部は `release.yml` の冒頭に書いてある。コンテナで動かす手順は [getting-started.md](getting-started.md#コンテナで動かす)。

タグは署名付きの annotated タグで打つ。owner の git の設定は `tag.gpgsign true` なので、メッセージ無しの `git tag vX.Y.Z` は `fatal: no tag message?` で失敗する。メッセージはタグ名と同じにする。

```bash
git tag -m vX.Y.Z vX.Y.Z <sha>
git push origin vX.Y.Z
```

利用者から見える変更があるリリースでは、GitHub Release ができた後に、自動で並ぶ PR の一覧の上へ、変わったことを数行の「です・ます」で手で足す。利用者から見える変更が無いリリースには足さない。

署名付きの annotated タグで `release.yml` が動くことは、v0.38.0 の run で確かめた。`release.yml` はタグ名しか見ないので、署名なしの軽いタグでも動く見込みだが、軽いタグで動いた run は無く、未確認。

配布物（Windows・Linux のバイナリ。Linux は x64 と arm64）とコンテナイメージのバイナリには、含むソフトウェア（Go の依存の module と Web UI の依存）のライセンスの文と NOTICE の一覧を埋め込み、`rajikura licenses` で出す。一覧はビルドのたびに Dockerfile の中で作り（Go の分は `scripts/gen-licenses.sh`、Web UI の分は Vite の `build.license`）、repo には置かないので、依存を更新しても一覧を直す手間は無い。手元の `go build` には一覧が入らない（`rajikura licenses` はそのことを出す）。細部は `release.yml` と Dockerfile の冒頭に書いてある。イメージには OCI のラベル（`org.opencontainers.image.source`・`org.opencontainers.image.licenses`・`org.opencontainers.image.description`）を付ける。

コンテナの置き場所（uid/gid 1000 の root でないユーザーで動く）:

| パス | 用途 |
| --- | --- |
| `/data` | データのフォルダ（DB の `rajikura.db`、秘密の鍵のファイル `rajikura.key`、作業用フォルダ `work`、Web UI のパスワードが決まるまでの間だけセットアップコードのファイル `setup-code.txt`） <!-- 足したら直す: データのフォルダ --> |
| `/library` | ライブラリ（設定の `library` を `/library` にする） |

既定の引数は `-data /data serve`。設定は DB に置く（[settings.md](settings.md)）。
