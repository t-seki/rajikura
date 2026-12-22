package app

import (
	"context"
	"io"
	"sync"
	"testing"
	"time"

	"github.com/t-seki/rajikura/internal/domain"
	"github.com/t-seki/rajikura/internal/radiko"
)

// tokenSpy は、*radiko.Client（偽のサーバーに繋ぐ）の FetchTimefree が受け取ったトークンを記録する Fetcher。
// renewFirst が true なら、1 本目の取得が、取得の途中で認証し直した（結果のトークンが renewed）ことにする。
type tokenSpy struct {
	*radiko.Client
	renewFirst bool
	mu         sync.Mutex
	got        []radiko.Token
}

var renewed = radiko.Token{Value: "renewed", AreaID: "JP13"}

func (s *tokenSpy) FetchTimefree(ctx context.Context, token radiko.Token, stationID string, start, end time.Time, w io.Writer, onChunk func(seconds float64)) (radiko.FetchResult, error) {
	s.mu.Lock()
	s.got = append(s.got, token)
	first := len(s.got) == 1
	s.mu.Unlock()
	res, err := s.Client.FetchTimefree(ctx, token, stationID, start, end, w, onChunk)
	if err == nil && first && s.renewFirst {
		res.Token = renewed
	}
	return res, err
}

func runTwoAiringJob(t *testing.T, renewFirst bool) (*tokenSpy, *env) {
	t.Helper()
	e := newFlowEnv(t)
	s := &tokenSpy{Client: e.app.Fetcher.(*radiko.Client), renewFirst: renewFirst}
	e.app.Fetcher = s
	if err := e.app.Startup(e.ctx); err != nil {
		t.Fatal(err)
	}
	if j := e.job(flatShow.Name); len(j.Airings) != 2 {
		t.Fatalf("放送回が 2 本のジョブでない: %+v", j)
	}
	if !e.runDue() {
		t.Fatal("実行されない")
	}
	if j := e.job(flatShow.Name); j.State != domain.StateDone {
		t.Fatalf("job = %+v", j)
	}
	return s, e
}

// Given 放送回が 2 本以上あるジョブで、1 本目の取得の途中に認証し直したとき、
// When 2 本目の放送回を取るとき、Then 2 本目は認証し直した後のトークンで始まり、ジョブの初めのトークンは使わない。
func TestNextAiringStartsWithReauthenticatedToken(t *testing.T) {
	s, _ := runTwoAiringJob(t, true)
	if len(s.got) != 2 {
		t.Fatalf("FetchTimefree の呼び出し = %d, want 2", len(s.got))
	}
	if s.got[0] == renewed || s.got[1] != renewed {
		t.Fatalf("渡したトークン = %+v, want 2 本目は %+v", s.got, renewed)
	}
}

// Given 放送回が 2 本以上あるジョブで、1 本目を認証し直さずに取れたとき、
// When 2 本目の放送回を取るとき、Then 2 本目はジョブの初めのトークンで始まり、Authenticate はジョブの中で 1 回だけ。
func TestNextAiringKeepsJobTokenWithoutReauth(t *testing.T) {
	s, e := runTwoAiringJob(t, false)
	if len(s.got) != 2 || s.got[0] != s.got[1] || s.got[0].Value == "" {
		t.Fatalf("渡したトークン = %+v, want 2 本とも同じジョブの初めのトークン", s.got)
	}
	e.fake.set(func(f *fakeRadiko) {
		if f.auths != 1 {
			t.Errorf("認証 = %d, want 1", f.auths)
		}
	})
}
