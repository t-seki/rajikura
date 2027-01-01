package server

import (
	"context"
	"slices"
	"testing"
	"time"

	"github.com/t-seki/rajikura/internal/app"
	"github.com/t-seki/rajikura/internal/domain"
)

// 放送回を録る番組（ADR 0047）を 1 回の予約の API で確かめる。A は毎週の予約を持つ「別の番組」、B は毎週の予約を持たない「特番」。

const (
	// weeklyToday は今日（水曜）の 13:00 の毎週の予約。番組表の番組名は「すっぴん」。
	weeklyToday = `{"station":"TBS","weekday":3,"start":"13:00"}`
	// weeklyYesterday は昨日（火曜）からの 13:00 の毎週の予約。番組名が食い違えば、昨日の放送回は確定した録らなかったになる。
	weeklyYesterday = `{"station":"TBS","weekday":2,"start":"13:00","from":"2026-10-06"}`
)

// recorderUI は、A（weekly の毎週の予約。名前は name）と B（特番）を作った UI を返す。
func recorderUI(t *testing.T, name, weekly string) (*showsEnv, *fakeAreaGuide) {
	t.Helper()
	e, area := newOnceUI(t)
	e.call("POST", "/api/shows", `{"name":"`+name+`","weekly":[`+weekly+`]}`, 201, nil)
	e.call("POST", "/api/shows", `{"name":"特番","weekly":[]}`, 201, nil)
	e.waitingShows() // A のジョブを先に作る
	return e, area
}

// jobsOf は、積まれている展開を終えた後の、番組 name のジョブ。
func (e *showsEnv) jobsOf(name string) []domain.Job {
	e.t.Helper()
	e.waitingShows()
	all, err := e.store.ListJobs(context.Background())
	if err != nil {
		e.t.Fatal(err)
	}
	var out []domain.Job
	for _, j := range all {
		if j.ShowName == name {
			out = append(out, j)
		}
	}
	return out
}

// oneJob は番組 name のただ 1 つのジョブ。
func (e *showsEnv) oneJob(name string) domain.Job {
	e.t.Helper()
	js := e.jobsOf(name)
	if len(js) != 1 {
		e.t.Fatalf("%s のジョブ = %+v", name, js)
	}
	return js[0]
}

// 番組名の食い違いで A の録らない予定の放送回に B の 1 回の予約を足すと受け付け（201）、展開の後に B の録音予定ジョブが
// でき、A のジョブから外れる（放送回が空になれば消える）。
func TestOnceOnMismatchedAiringByOtherShow(t *testing.T) {
	e, _ := recorderUI(t, "別の番組", weeklyToday)
	if j := e.oneJob("別の番組"); j.State != domain.StateSkipped || j.Settled {
		t.Fatalf("前提: %+v", j)
	}
	e.call("POST", osPath("特番"), airingsBody(13), 201, nil)
	if j := e.oneJob("特番"); j.State != domain.StateWaiting {
		t.Errorf("B: %+v", j)
	}
	if js := e.jobsOf("別の番組"); len(js) != 0 {
		t.Errorf("A のジョブが残った: %+v", js)
	}
}

// 番組名の食い違いで確定した A の録らなかった（録音期限まで）の放送回に B の 1 回の予約を足すと、B のジョブができ、
// A のジョブは録らなかったのまま残る。
func TestOnceOnSettledSkipByOtherShow(t *testing.T) {
	e, _ := recorderUI(t, "別の番組", weeklyYesterday)
	e.call("POST", osPath("特番"), pastBody(), 201, nil)
	if j := e.oneJob("特番"); j.State != domain.StateWaiting {
		t.Errorf("B: %+v", j)
	}
	if j := e.oneJob("別の番組"); j.State != domain.StateSkipped || !j.Settled {
		t.Errorf("A: %+v", j)
	}
}

// A が録音予定、または人が「録らない」を選んだ A の放送回に B の 1 回の予約を足すと断る（409 other_show）。
// 番組名の食い違う放送回に人が「録る」を選んだ A の放送回も同じ。
func TestOnceRefusedOnAiringOfWeeklyShow(t *testing.T) {
	refused := func(e *showsEnv, by string) {
		t.Helper()
		var c conflictResp
		e.call("POST", osPath("特番"), airingsBody(13), 409, &c)
		if c.Reason != "other_show" || c.ShowName != by {
			t.Errorf("%+v", c)
		}
	}
	e, _ := recorderUI(t, "すっぴん", weeklyToday)
	refused(e, "すっぴん")
	e.call("POST", "/api/jobs/"+idStr(e.oneJob("すっぴん").ID)+"/skip", "", 200, nil)
	refused(e, "すっぴん")

	e, _ = recorderUI(t, "別の番組", weeklyToday)
	e.call("POST", "/api/jobs/"+idStr(e.oneJob("別の番組").ID)+"/record", "", 200, nil)
	refused(e, "別の番組")
	if j := e.oneJob("別の番組"); j.State != domain.StateWaiting {
		t.Errorf("録ると選んだジョブ: %+v", j)
	}
}

// 番組名の食い違いで A の録らない予定の放送回に A の 1 回の予約を足すと受け付け（201）、A の録音予定になる。
func TestOnceOnMismatchedAiringBySameShow(t *testing.T) {
	e, _ := recorderUI(t, "別の番組", weeklyToday)
	e.call("POST", osPath("別の番組"), airingsBody(13), 201, nil)
	if j := e.oneJob("別の番組"); j.State != domain.StateWaiting {
		t.Errorf("A: %+v", j)
	}
}

// 番組名の食い違いで確定した A の録らなかった（録音期限まで）の放送回に A の 1 回の予約を足すと受け付け（201）、
// A のジョブが再試行待ちになる。後でその 1 回の予約を消しても、試行は止めない。
func TestOnceOnSettledSkipBySameShowRetries(t *testing.T) {
	e, _ := recorderUI(t, "別の番組", weeklyYesterday)
	var created createdResp
	e.call("POST", osPath("別の番組"), pastBody(), 201, &created)
	if j := e.oneJob("別の番組"); j.State != domain.StateRetrying || j.Attempts != 0 || !j.NextAttemptAt.Equal(e.ui.now()) {
		t.Fatalf("A: %+v", j)
	}
	e.call("DELETE", osPath("別の番組")+"/"+idStr(created.Onces[0].ID), "", 204, nil)
	if j := e.oneJob("別の番組"); j.State != domain.StateRetrying {
		t.Errorf("1 回の予約を消した後: %+v", j)
	}
}

// 放送回 2 つの A の確定した録らなかったで、片方を B が録る予定のとき、もう片方への A の 1 回の予約は断り（409
// other_show、B）、何も変えない。
func TestOnceRetryRefusedWhenOtherShowRecordsPart(t *testing.T) {
	e, area := newOnceUI(t)
	past := []domain.Airing{
		{StationID: "TBS", Start: jst(2026, 10, 6, 13, 0), End: jst(2026, 10, 6, 14, 0), Title: "特番 (1)"},
		{StationID: "TBS", Start: jst(2026, 10, 6, 14, 0), End: jst(2026, 10, 6, 15, 0), Title: "特番 (2)"},
	}
	e.guide.airings["TBS/2026-10-06"] = past
	area.stations["2026-10-06"] = []app.AreaStation{{ID: "TBS", Name: "TBSラジオ", Airings: past}}
	e.call("POST", "/api/shows", `{"name":"別の番組","split":"join","weekly":[`+weeklyYesterday+`,`+
		`{"station":"TBS","weekday":2,"start":"14:00","from":"2026-10-06"}]}`, 201, nil)
	e.call("POST", "/api/shows", `{"name":"特番","weekly":[]}`, 201, nil)
	e.waitingShows()
	body := func(h int) string {
		return `{"airings":[{"station":"TBS","start":"` + jst(2026, 10, 6, h, 0).Format(time.RFC3339) + `"}]}`
	}
	e.call("POST", osPath("特番"), body(13), 201, nil)
	before := e.oneJob("別の番組")
	if len(before.Airings) != 2 {
		t.Fatalf("前提: %+v", before)
	}

	var c conflictResp
	e.call("POST", osPath("別の番組"), body(14), 409, &c)
	if c.Reason != "other_show" || c.ShowName != "特番" {
		t.Fatalf("%+v", c)
	}
	if j := e.oneJob("別の番組"); j.State != domain.StateSkipped || !j.Settled || e.onceCount("別の番組") != 0 {
		t.Errorf("変わった: %+v", j)
	}
}

// B の 1 回の予約を足した直後（展開の前）でも、番組表の API はその放送回を B の録音予定として返す。
func TestGuideShowsOnceHolderBeforeExpand(t *testing.T) {
	for name, c := range map[string]struct{ weekly, day, body string }{
		"録らない予定": {weeklyToday, "2026-10-07", airingsBody(13)},
		"録らなかった": {weeklyYesterday, "2026-10-06", pastBody()},
	} {
		e, _ := recorderUI(t, "別の番組", c.weekly)
		e.ui.Expander = nil // 展開を頼まず、展開の前のままにする
		e.call("POST", osPath("特番"), c.body, 201, nil)
		var res struct {
			Stations []struct {
				Airings []guideAiringJSON `json:"airings"`
			} `json:"stations"`
		}
		e.call("GET", "/api/guide?day="+c.day, "", 200, &res)
		got := res.Stations[0].Airings[0]
		if got.State != statePlanned || got.ShowName != "特番" || got.JobID != 0 || got.SkipBy != "" || got.Skippable {
			t.Errorf("%s: %+v", name, got)
		}
	}
}

// Given 毎週の予約が当たる放送回と当たらない放送回、When 番組表の API を読む、Then 当たるものだけに weeklyShowName が付く。
// 番組名が食い違う放送回、ほかの番組の 1 回の予約が録る放送回、今日より前の放送日で開始日の無い毎週の予約だけが当たる放送回にも付く。
// 無効な番組の毎週の予約は数えない。
func TestGuideWeeklyShowName(t *testing.T) {
	// 昨日（火曜）の 13:00 の、開始日の無い毎週の予約。
	const noFrom = `{"station":"TBS","weekday":2,"start":"13:00"}`
	e, _ := recorderUI(t, "別の番組", weeklyToday+","+noFrom)
	e.call("POST", "/api/shows", `{"name":"無効","enabled":false,"weekly":[{"station":"TBS","weekday":3,"start":"14:00"}]}`, 201, nil)
	airings := func(day string) []guideAiringJSON {
		var res struct {
			Stations []struct {
				Airings []guideAiringJSON `json:"airings"`
			} `json:"stations"`
		}
		e.call("GET", "/api/guide?day="+day, "", 200, &res)
		return res.Stations[0].Airings
	}
	today := airings("2026-10-07")
	if got := []string{today[0].WeeklyShowName, today[1].WeeklyShowName, today[2].WeeklyShowName}; !slices.Equal(got, []string{"別の番組", "", ""}) {
		t.Errorf("今日の放送日: %q", got)
	}
	if got := airings("2026-10-06")[0]; got.State != stateNone || got.WeeklyShowName != "別の番組" {
		t.Errorf("昨日の放送日: %+v", got)
	}
	e.call("POST", osPath("特番"), airingsBody(13), 201, nil)
	if got := airings("2026-10-07")[0]; got.ShowName != "特番" || got.WeeklyShowName != "別の番組" {
		t.Errorf("ほかの番組の 1 回の予約: %+v", got)
	}
}
