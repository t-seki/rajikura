package app

import (
	"regexp"
	"strings"

	"github.com/t-seki/rajikura/internal/domain"
	"github.com/t-seki/rajikura/internal/radiko"
)

// 通知の本文に出すエラーの言い換え（docs/notifications.md の「本文」、docs/development.md の「画面の文言の決まり」の
// 「API の文字列」）。期限間近と録音期限を過ぎた後の通知は、DB に保存した試行のエラーの文字列から作るので、errors.Is ではなく
// 文字列で見分ける。見分けに使う文字列を作る側（radiko・run.go・live.go）を変えるときは、ここも合わせる。
// ログ・ジョブの詳細・API に出すエラーは言い換えない。

// 試行のエラーのうち、通知の言い換えで見分けるものの頭と全体。
const (
	errAuthPrefix       = "認証できない: "
	errLiveNothing      = "ライブ録音でセグメントを 1 つも取れませんでした"
	errPastDeadline     = "録音期限を過ぎた"
	errPastDeadlinePart = "録音期限を過ぎ、録り直しで一部しか取れていない"
)

const radikoTemporaryText = "radiko との通信に失敗しました。"

// airingErrRe は「08:30 の放送回を取れない: 」の頭（run.go の attempt）。
var airingErrRe = regexp.MustCompile(`^(\d{2}:\d{2}) の放送回を取れない: `)

// radikoCause は、radiko のエラーを含む文字列を画面の文にする。見分けられなければ空。
func radikoCause(raw string) string {
	for _, c := range []struct {
		err  error
		text string
	}{
		{radiko.ErrNotAvailable, "radiko がこの放送回を配信していません。"},
		{radiko.ErrOutOfArea, "radiko がエリア外と判定しました。"},
		{radiko.ErrNotYetAvailable, "radiko の配信がまだ始まっていません。"},
		{radiko.ErrTemporary, radikoTemporaryText},
	} {
		if strings.Contains(raw, c.err.Error()) {
			return c.text
		}
	}
	return ""
}

// errorDetail は、言い換えられないエラーを、そのまま添える行（先頭の改行を含む）にする。
func errorDetail(raw string) string {
	return "\n詳細: " + oneLine(raw)
}

// attemptErrorText は、失敗した段階 stage の試行のエラー raw を通知の本文の文にする。言い換えられないものは、
// 2 行目に「詳細: 」として raw を添える。
func attemptErrorText(stage domain.Stage, raw string) string {
	raw = oneLine(raw)
	switch raw {
	case errPastDeadline:
		return "録音期限を過ぎました。"
	case errPastDeadlinePart:
		return "録音期限を過ぎ、録り直しで一部しか取れていません。"
	}
	switch stage {
	case domain.StageVerify:
		if strings.HasPrefix(raw, "長さ ") && strings.Contains(raw, "#EXTINF") {
			return "検証に失敗しました。ファイルの長さが、入手した音声の長さとずれています。"
		}
		return "検証に失敗しました。" + errorDetail(raw)
	case domain.StageSave:
		if raw == errStationUnknown.Error() {
			return "保存に失敗しました。局の一覧を取れていないので、保存先の局名を決められません。"
		}
		return "保存に失敗しました。" + errorDetail(raw)
	}
	return "入手に失敗しました。" + fetchErrorText(raw)
}

// fetchErrorText は、入手の段階のエラーの、段階の文に続ける部分。
func fetchErrorText(raw string) string {
	if m := airingErrRe.FindStringSubmatch(raw); m != nil {
		switch cause := radikoCause(raw); cause {
		case "":
			return m[1] + " の放送回を取れませんでした。" + errorDetail(raw[len(m[0]):])
		case radikoTemporaryText:
			return m[1] + " の放送回を取る途中で、" + cause
		default:
			return m[1] + " の放送回を取れませんでした。" + cause
		}
	}
	if rest, ok := strings.CutPrefix(raw, errAuthPrefix); ok {
		if cause := radikoCause(rest); cause != "" {
			return "radiko の認証ができませんでした。" + cause
		}
		return "radiko の認証ができませんでした。" + errorDetail(rest)
	}
	if rest, ok := strings.CutPrefix(raw, errLiveNothing); ok {
		const head = "ライブ録音で音声を何も取れませんでした。"
		rest = strings.TrimPrefix(rest, ": ")
		if rest == "" {
			return head
		}
		if strings.HasPrefix(rest, errAuthPrefix) {
			return head + fetchErrorText(rest)
		}
		if cause := radikoCause(rest); cause != "" {
			return head + cause
		}
		return head + errorDetail(rest)
	}
	if cause := radikoCause(raw); cause != "" {
		return cause
	}
	return errorDetail(raw)
}

// jobStateText は、期限間近の通知に出すジョブの状態（用語集の語）。期限間近になるのは、この 3 つだけ。
// 足したら直す: ジョブの状態の移り方
func jobStateText(s domain.State) string {
	switch s {
	case domain.StateWaiting:
		return "録音予定"
	case domain.StateRunning:
		return "録音中"
	case domain.StateRetrying:
		return "再試行待ち"
	}
	return string(s)
}
