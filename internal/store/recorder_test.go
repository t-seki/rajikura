package store

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/t-seki/rajikura/internal/domain"
)

// 再試行できないジョブがあれば、1 回の予約も足さない。
func TestCreateOncesRetryingRollsBack(t *testing.T) {
	ctx := context.Background()
	s, _ := openTemp(t)
	now := jst(2026, 10, 5, 12, 0)
	if err := s.CreateShow(ctx, domain.NewShow("A"), domain.BroadcastDayOf(time.Now())); err != nil {
		t.Fatal(err)
	}
	a := domain.Airing{StationID: "TBS", Start: jst(2026, 10, 5, 8, 0), End: jst(2026, 10, 5, 9, 0)}
	id, err := s.InsertJob(ctx, domain.Job{
		ShowName: "A", Day: a.Day(), State: domain.StateSkipped, Settled: true, Airings: []domain.Airing{a},
		NextAttemptAt: now, Deadline: now.Add(-time.Minute),
	})
	if err != nil {
		t.Fatal(err)
	}
	_, err = s.CreateOncesRetrying(ctx, "A", []domain.Once{{StationID: a.StationID, Start: a.Start}}, []int64{id}, now)
	if !errors.Is(err, ErrPastDeadline) {
		t.Fatalf("err = %v", err)
	}
	show, err := s.GetShow(ctx, "A")
	if err != nil || len(show.Onces) != 0 {
		t.Errorf("1 回の予約が残った: %+v %v", show.Onces, err)
	}
}

// ほかの番組の番組名の食い違いのジョブがある放送回に足した記録は、その番組の 1 回の予約がある間は録音予定、
// 予約を消せば外された。足した番組自身の録らないジョブなら、ジョブの状態で決める。
func TestRecordStateOnMismatchedAiring(t *testing.T) {
	r := KeywordAiring{StationID: "TBS", Start: jst(2026, 10, 5, 8, 0), ShowName: "特番"}
	job := func(show string) map[string]domain.Job {
		return map[string]domain.Job{r.Key(): {ShowName: show, State: domain.StateSkipped}}
	}
	once := map[string]bool{r.Key(): true}
	for _, c := range []struct {
		name  string
		jobs  map[string]domain.Job
		onces map[string]bool
		want  string
	}{
		{"展開の前", job("A"), once, KeywordAiringPlanned},
		{"予約を消した", job("A"), nil, KeywordAiringRemoved},
		{"自分の番組の録らない予定", job("特番"), nil, KeywordAiringSkipPlanned},
	} {
		if got := recordState(r, c.jobs, c.onces); got != c.want {
			t.Errorf("%s: %s, want %s", c.name, got, c.want)
		}
	}
}
