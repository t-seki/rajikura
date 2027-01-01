package server

import (
	"context"
	"testing"

	"github.com/t-seki/rajikura/internal/domain"
)

// recordingExpander は、展開を頼まれた回数を数える。
type recordingExpander struct{ expands int }

func (r *recordingExpander) RequestExpand(...domain.Show) { r.expands++ }
func (r *recordingExpander) RequestKeywords()             {}

// weeklyBody は、局 TBS の木曜 00:00（放送日の時刻で 24:00）の毎週の予約を持つ番組の JSON。dates は開始日・終了日のキー。
func weeklyBody(name string, enabled bool, dates string) string {
	e := "true"
	if !enabled {
		e = "false"
	}
	return `{"name":"` + name + `","enabled":` + e + `,"weekly":[{"station":"TBS","weekday":4,"start":"00:00"` + dates + `}]}`
}

const overlapSaveError = "番組「A」の毎週の予約（TBS 木 24:00）と期間が重なるため、保存できませんでした。どちらかの開始日か終了日を直してください。"

func overlapUI(t *testing.T) (*showsEnv, *recordingExpander) {
	t.Helper()
	e := newShowsUI(t) // 今日の放送日は 2026-10-07
	x := &recordingExpander{}
	e.ui.Expander = x
	return e, x
}

func (e *showsEnv) wantShows(want int) {
	e.t.Helper()
	shows, err := e.store.ListShows(context.Background())
	if err != nil {
		e.t.Fatal(err)
	}
	if len(shows) != want {
		e.t.Errorf("番組の数 = %d, want %d: %+v", len(shows), want, shows)
	}
}

func TestShowsWeeklyOverlap(t *testing.T) {
	t.Run("Given 有効な番組 A の毎週の予約、When 重なる有効な番組 B を作る・B をそう置き換える、Then 409 で断り、何も保存しない", func(t *testing.T) {
		e, x := overlapUI(t)
		e.call("POST", "/api/shows", weeklyBody("A", true, ""), 201, nil)
		e.call("POST", "/api/shows", `{"name":"B","weekly":[]}`, 201, nil)
		before := x.expands
		want := map[string]any{"error": overlapSaveError, "reason": "weekly_overlap", "showName": "A",
			"station": "TBS", "weekday": float64(4), "start": "00:00"}
		for _, req := range [][2]string{{"POST", "/api/shows"}, {"PUT", showPath("B")}} {
			name := "B"
			if req[0] == "POST" {
				name = "C"
			}
			var got map[string]any
			e.call(req[0], req[1], weeklyBody(name, true, ""), 409, &got)
			if len(got) != len(want) {
				t.Errorf("%s: 本文 = %v", req[0], got)
			}
			for k, v := range want {
				if got[k] != v {
					t.Errorf("%s: %s = %v, want %v", req[0], k, got[k], v)
				}
			}
		}
		e.wantShows(2)
		if b, _ := e.store.GetShow(context.Background(), "B"); len(b.Weekly) != 0 {
			t.Errorf("B = %+v", b)
		}
		if x.expands != before {
			t.Errorf("断ったのに展開を頼んだ: %d → %d", before, x.expands)
		}
	})
	for _, tt := range []struct {
		scenario     string
		aDates       string
		aEnabled     bool
		bDates       string
		want, wanted int
	}{
		{"Given A の終了日が 12/24、When 開始日が 12/31 の B を保存する、Then 保存できる",
			`,"until":"2026-12-24"`, true, `,"from":"2026-12-31"`, 201, 2},
		{"Given A の終了日が 12/24、When 開始日が 12/24 の B を保存する、Then 409 で断る",
			`,"until":"2026-12-24"`, true, `,"from":"2026-12-24"`, 409, 1},
		{"Given A の終了日が今日の放送日より前、When 開始日の無い B を保存する、Then 保存できる",
			`,"until":"2026-10-06"`, true, "", 201, 2},
		{"Given A が無効、When 重なる毎週の予約を持つ B を保存する、Then 保存できる", "", false, "", 201, 2},
	} {
		t.Run(tt.scenario, func(t *testing.T) {
			e, _ := overlapUI(t)
			e.call("POST", "/api/shows", weeklyBody("A", tt.aEnabled, tt.aDates), 201, nil)
			e.call("POST", "/api/shows", weeklyBody("B", true, tt.bDates), tt.want, nil)
			e.wantShows(tt.wanted)
		})
	}
	t.Run("Given 重なる毎週の予約を持つ無効な A と有効な B、When A を有効に戻す、Then 409 で断り、A は無効のまま残る", func(t *testing.T) {
		e, x := overlapUI(t)
		e.call("POST", "/api/shows", weeklyBody("A", false, ""), 201, nil)
		e.call("POST", "/api/shows", weeklyBody("B", true, ""), 201, nil)
		before := x.expands
		var got weeklyOverlapJSON
		e.call("PUT", showPath("A")+"/enabled", `{"enabled":true}`, 409, &got)
		want := weeklyOverlapJSON{
			Error:  "番組「B」の毎週の予約（TBS 木 24:00）と期間が重なるため、有効にできませんでした。どちらかの開始日か終了日を直してください。",
			Reason: "weekly_overlap", ShowName: "B", Station: "TBS", Weekday: 4, Start: "00:00",
		}
		if got != want {
			t.Errorf("本文 = %+v", got)
		}
		if a, _ := e.store.GetShow(context.Background(), "A"); !a.Disabled {
			t.Error("A が有効になった")
		}
		if x.expands != before {
			t.Errorf("断ったのに展開を頼んだ: %d → %d", before, x.expands)
		}
	})
}
