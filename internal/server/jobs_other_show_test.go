package server

import (
	"context"
	"fmt"
	"net/http"
	"reflect"
	"testing"
	"testing/fstest"
	"time"

	"golang.org/x/crypto/bcrypt"

	"github.com/t-seki/rajikura/internal/domain"
	"github.com/t-seki/rajikura/internal/store"
)

// ほかの番組が録る放送回を持つ録らない予定・録らなかったのジョブは、「録る」と手動再試行を断る（ADR 0047）。

const refusedByB = `この回は、番組「B」で録音するため、受け付けられません。`

type otherShowEnv struct {
	t   *testing.T
	h   http.Handler
	st  *store.Store
	ck  *http.Cookie
	now time.Time
}

func newOtherShowEnv(t *testing.T) *otherShowEnv {
	t.Helper()
	_, st, _, now := newJobsUI(t)
	hash, err := bcrypt.GenerateFromPassword([]byte("secret"), bcrypt.MinCost)
	if err != nil {
		t.Fatal(err)
	}
	h := Handler(Health{LastPoll: time.Now}, &UI{
		Sessions: st, Jobs: st, Shows: st, Passwords: passwords(string(hash)),
		Files: fstest.MapFS{"index.html": {Data: []byte("x")}},
		Now:   func() time.Time { return now },
	})
	e := &otherShowEnv{t: t, h: h, st: st, ck: login(t, h), now: now}
	for _, name := range []string{"A", "B"} {
		if err := st.PutShow(context.Background(), domain.Show{Name: name}); err != nil {
			t.Fatal(err)
		}
	}
	return e
}

// airing は放送日 2026-10-11 の hour 時からの放送回。
func (e *otherShowEnv) airing(hour int) domain.Airing {
	start := time.Date(2026, 10, 11, hour, 0, 0, 0, domain.JST)
	return domain.Airing{StationID: "TBS", Start: start, End: start.Add(time.Hour), Title: "特番"}
}

// job は番組 show のジョブを作る。skipped は settled で確定を選ぶ。
func (e *otherShowEnv) job(show string, state domain.State, settled, byPerson bool, airings ...domain.Airing) int64 {
	e.t.Helper()
	return addJobOf(e.t, e.st, domain.Job{
		ShowName: show, Day: mustDay(e.t, "2026-10-11"), State: state, Settled: settled, ByPerson: byPerson,
		Airings: airings, NextAttemptAt: e.now.Add(time.Hour), Deadline: e.now.Add(24 * time.Hour),
	})
}

func (e *otherShowEnv) once(show string, a domain.Airing) {
	e.t.Helper()
	if _, err := e.st.CreateOnce(context.Background(), show, domain.Once{StationID: a.StationID, Start: a.Start}); err != nil {
		e.t.Fatal(err)
	}
}

// refused は、op（record か retry）が 409 と断りの文で断られ、ジョブ id が変わらないことを確かめる。
func (e *otherShowEnv) refused(id int64, op string) {
	e.t.Helper()
	before, err := e.st.GetJob(context.Background(), id)
	if err != nil {
		e.t.Fatal(err)
	}
	rec := do(e.h, "POST", fmt.Sprintf("/api/jobs/%d/%s", id, op), "", e.ck)
	var body struct {
		Error string `json:"error"`
	}
	decode(e.t, rec.Body.Bytes(), &body)
	if rec.Code != 409 || body.Error != refusedByB {
		e.t.Errorf("%s = %d %q, want 409 %q", op, rec.Code, body.Error, refusedByB)
	}
	after, err := e.st.GetJob(context.Background(), id)
	if err != nil || !reflect.DeepEqual(before, after) {
		e.t.Errorf("%s の後にジョブが変わった: %+v → %+v (%v)", op, before, after, err)
	}
}

// summaries は、詳細と、状態で絞った一覧の、ジョブ id の要約。
func (e *otherShowEnv) summaries(id int64) []jobSummary {
	e.t.Helper()
	var d jobDetail
	decode(e.t, do(e.h, "GET", fmt.Sprintf("/api/jobs/%d", id), "", e.ck).Body.Bytes(), &d)
	var list struct {
		Jobs []jobSummary `json:"jobs"`
	}
	decode(e.t, do(e.h, "GET", "/api/jobs?state=skipped", "", e.ck).Body.Bytes(), &list)
	for _, j := range list.Jobs {
		if j.ID == id {
			return []jobSummary{d.jobSummary, j}
		}
	}
	e.t.Fatalf("一覧にジョブ %d が無い: %+v", id, list.Jobs)
	return nil
}

func (e *otherShowEnv) heldByB(id int64) {
	e.t.Helper()
	for _, s := range e.summaries(id) {
		if s.Recordable || s.Retryable || s.RecordedByShowName != "B" {
			e.t.Errorf("recordable=%v retryable=%v recordedByShowName=%q", s.Recordable, s.Retryable, s.RecordedByShowName)
		}
	}
}

// Given A の録らなかったのジョブの放送回を B が録り終えている、When API で「録る」か手動再試行を頼む、
// Then 409 と断りの文で断られ、ジョブは変わらない。録音中・再試行待ち・録音予定・録音できなかった（期限切れ）も同じ。
func TestRecordRefusedWhenOtherShowHasJob(t *testing.T) {
	for _, state := range []domain.State{domain.StateDone, domain.StateRunning, domain.StateRetrying, domain.StateWaiting, domain.StateExpired} {
		t.Run(string(state), func(t *testing.T) {
			e := newOtherShowEnv(t)
			a := e.job("A", domain.StateSkipped, true, false, e.airing(13))
			e.job("B", state, false, false, e.airing(13))
			e.refused(a, "record")
			e.refused(a, "retry")
			e.heldByB(a)
		})
	}
}

// Given A の録らなかったのジョブの放送回に B の 1 回の予約がある、When API で「録る」を頼む、Then 409 で断られる。
// 確定の前（録らない予定）のジョブと、人が決めたジョブも同じ。
func TestRecordRefusedWhenOtherShowHasOnce(t *testing.T) {
	for _, tt := range []struct {
		name              string
		settled, byPerson bool
	}{{"録らなかった", true, false}, {"録らない予定", false, false}, {"人が録らないと決めた", true, true}} {
		t.Run(tt.name, func(t *testing.T) {
			e := newOtherShowEnv(t)
			a := e.job("A", domain.StateSkipped, tt.settled, tt.byPerson, e.airing(13))
			e.once("B", e.airing(13))
			e.refused(a, "record")
			e.heldByB(a)
		})
	}
}

// Given 複数の放送回を持つ A の録らなかったのジョブで、放送回の 1 つだけを B が録る、When API で「録る」を頼む、
// Then 409 で断られる。
func TestRecordRefusedWhenOtherShowRecordsOnePart(t *testing.T) {
	e := newOtherShowEnv(t)
	a := e.job("A", domain.StateSkipped, true, false, e.airing(13), e.airing(14))
	e.job("B", domain.StateDone, false, false, e.airing(14))
	e.refused(a, "record")
}

// Given B がその放送回を録らない（番組名の食い違いや人の判断で skipped、無効な番組の 1 回の予約）、
// When API で A の「録る」を頼む、Then 受け付ける。
func TestRecordAcceptedWhenOtherShowDoesNotRecord(t *testing.T) {
	for name, setup := range map[string]func(e *otherShowEnv){
		"番組名の食い違い": func(e *otherShowEnv) { e.job("B", domain.StateSkipped, true, false, e.airing(13)) },
		"人が録らない":   func(e *otherShowEnv) { e.job("B", domain.StateSkipped, true, true, e.airing(13)) },
		"無効な番組の予約": func(e *otherShowEnv) {
			e.once("B", e.airing(13))
			if err := e.st.SetShowEnabled(context.Background(), "B", false, mustDay(e.t, "2026-10-12")); err != nil {
				e.t.Fatal(err)
			}
		},
	} {
		t.Run(name, func(t *testing.T) {
			e := newOtherShowEnv(t)
			a := e.job("A", domain.StateSkipped, true, false, e.airing(13))
			setup(e)
			for _, s := range e.summaries(a) {
				if !s.Recordable || s.RecordedByShowName != "" {
					t.Errorf("recordable=%v recordedByShowName=%q", s.Recordable, s.RecordedByShowName)
				}
			}
			rec := do(e.h, "POST", fmt.Sprintf("/api/jobs/%d/record", a), "", e.ck)
			var s jobSummary
			decode(t, rec.Body.Bytes(), &s)
			if rec.Code != 200 || s.State != "retrying" {
				t.Errorf("record = %d %s", rec.Code, rec.Body)
			}
		})
	}
}

// Given 期限切れや再試行待ちのジョブ、When 手動再試行を頼む、Then B が録っていても今までどおり受け付ける。
func TestRetryUnchangedForOtherStates(t *testing.T) {
	for _, state := range []domain.State{domain.StateExpired, domain.StateRetrying} {
		t.Run(string(state), func(t *testing.T) {
			e := newOtherShowEnv(t)
			a := e.job("A", state, false, false, e.airing(13))
			e.job("B", domain.StateDone, false, false, e.airing(13))
			rec := do(e.h, "POST", fmt.Sprintf("/api/jobs/%d/retry", a), "", e.ck)
			var s jobSummary
			decode(t, rec.Body.Bytes(), &s)
			if rec.Code != 200 || !s.Retryable || s.RecordedByShowName != "" {
				t.Errorf("retry = %d %+v", rec.Code, s)
			}
		})
	}
}
