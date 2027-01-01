package app

import (
	"slices"
	"testing"

	"github.com/t-seki/rajikura/internal/domain"
	"github.com/t-seki/rajikura/internal/notify"
)

// B が番組名の食い違う放送回を 1 回の予約で録り終えて予約が消えた後にもう一度展開しても、A のジョブを作らず、
// A の通知も出さない。B の予約を足して A のジョブから外すときも、その放送回についての通知は出さない。
func TestNoNotificationForAiringRecordedByOtherShow(t *testing.T) {
	e := newEnv(t, beforeBroadcast)
	e.fake.setPrograms("TBS", day, flat1, news, flat2, special)
	e.putShows(suppinShow)
	e.sync()
	if j := e.job(suppinShow.Name); j.State != domain.StateSkipped {
		t.Fatalf("前提: %+v", j)
	}
	other := domain.NewShow("特番")
	e.putShows(suppinShow, other)
	if _, err := e.store.CreateOnce(e.ctx, other.Name, domain.Once{StationID: "TBS", Start: special.start}); err != nil {
		t.Fatal(err)
	}
	e.sync()
	e.clock.Set(afterBroadcast)
	if !e.runDue() {
		t.Fatal("B のジョブを実行しない")
	}
	if j := e.job(other.Name); j.State != domain.StateDone {
		t.Fatalf("B: %+v", j)
	}
	if s, err := e.store.GetShow(e.ctx, other.Name); err != nil || len(s.Onces) != 0 {
		t.Fatalf("1 回の予約が残った: %+v %v", s.Onces, err)
	}
	e.sync()

	if jobs := e.jobs(); len(jobs) != 1 || jobs[0].ShowName != other.Name {
		t.Errorf("jobs = %+v", jobs)
	}
	// 通知は、最初に A の録らない予定にしたときの 1 件だけ。
	if got := e.skipKinds(); !slices.Equal(got, []string{notify.KindSkipPlanned}) {
		t.Errorf("通知 = %v", got)
	}
}
