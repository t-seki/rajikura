package app

import (
	"errors"
	"fmt"
	"testing"

	"github.com/t-seki/rajikura/internal/domain"
	"github.com/t-seki/rajikura/internal/radiko"
)

func TestAttemptErrorText(t *testing.T) {
	t.Parallel()
	temporary := fmt.Errorf("%w: GET https://radiko.jp/x: status 503", radiko.ErrTemporary).Error()
	airing := "08:30 の放送回を取れない: "
	for _, tt := range []struct {
		stage domain.Stage
		raw   string
		want  string
	}{
		{domain.StageFetch, airing + temporary, "入手に失敗しました。08:30 の放送回を取る途中で、radiko との通信に失敗しました。"},
		{domain.StageFetch, airing + radiko.ErrNotAvailable.Error() + ": x", "入手に失敗しました。08:30 の放送回を取れませんでした。radiko がこの放送回を配信していません。"},
		{domain.StageFetch, airing + radiko.ErrOutOfArea.Error(), "入手に失敗しました。08:30 の放送回を取れませんでした。radiko がエリア外と判定しました。"},
		{domain.StageFetch, airing + radiko.ErrNotYetAvailable.Error(), "入手に失敗しました。08:30 の放送回を取れませんでした。radiko の配信がまだ始まっていません。"},
		{domain.StageFetch, airing + "boom", "入手に失敗しました。08:30 の放送回を取れませんでした。\n詳細: boom"},
		{domain.StageFetch, errAuthPrefix + temporary, "入手に失敗しました。radiko の認証ができませんでした。radiko との通信に失敗しました。"},
		{domain.StageFetch, errAuthPrefix + "boom", "入手に失敗しました。radiko の認証ができませんでした。\n詳細: boom"},
		{domain.StageFetch, errLiveNothing, "入手に失敗しました。ライブ録音で音声を何も取れませんでした。"},
		{domain.StageFetch, errLiveNothing + ": " + temporary, "入手に失敗しました。ライブ録音で音声を何も取れませんでした。radiko との通信に失敗しました。"},
		{domain.StageFetch, errLiveNothing + ": " + errAuthPrefix + temporary, "入手に失敗しました。ライブ録音で音声を何も取れませんでした。radiko の認証ができませんでした。radiko との通信に失敗しました。"},
		{domain.StageFetch, errLiveNothing + ": boom", "入手に失敗しました。ライブ録音で音声を何も取れませんでした。\n詳細: boom"},
		{domain.StageFetch, errPastDeadline, "録音期限を過ぎました。"},
		{domain.StageFetch, errPastDeadlinePart, "録音期限を過ぎ、録り直しで一部しか取れていません。"},
		{domain.StageVerify, "長さ 29m0s が #EXTINF の合計 30m0s と 1m0s ずれている", "検証に失敗しました。ファイルの長さが、入手した音声の長さとずれています。"},
		{domain.StageVerify, "media: duration: boom", "検証に失敗しました。\n詳細: media: duration: boom"},
		{domain.StageSave, errStationUnknown.Error(), "保存に失敗しました。局の一覧を取れていないので、保存先の局名を決められません。"},
		{domain.StageSave, errors.New("library: permission\ndenied").Error(), "保存に失敗しました。\n詳細: library: permission denied"},
	} {
		if got := attemptErrorText(tt.stage, tt.raw); got != tt.want {
			t.Errorf("attemptErrorText(%s, %q) = %q, want %q", tt.stage, tt.raw, got, tt.want)
		}
	}
}

func TestSyncErrorLine(t *testing.T) {
	t.Parallel()
	if got, want := syncErrorLine(fmt.Errorf("%w: GET x: status 503", radiko.ErrTemporary)), "\n直近のエラー: radiko との通信に失敗しました。"; got != want {
		t.Errorf("syncErrorLine = %q, want %q", got, want)
	}
	if got, want := syncErrorLine(errors.New("boom")), "\n詳細: boom"; got != want {
		t.Errorf("syncErrorLine = %q, want %q", got, want)
	}
}
