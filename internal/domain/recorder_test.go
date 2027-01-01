package domain

import (
	"slices"
	"testing"
)

// 放送回を録る番組（ADR 0047）。A は毎週の予約を持つ番組「別の番組」、B は 1 回の予約を持つ番組「特番」。

// takerShow は、放送回 as の 1 回の予約を持つ番組 B。
func takerShow(as ...Airing) Show {
	b := NewShow("特番")
	for _, a := range as {
		b.Onces = append(b.Onces, onceOf(a))
	}
	return b
}

// 番組名の食い違いで A の録らない予定の放送回に B の 1 回の予約があるとき、展開すると、B の録音予定ジョブができ、
// A のジョブからその放送回が外れる（放送回が空になれば A のジョブは消える）。
func TestExpandOnceTakesMismatchedAiring(t *testing.T) {
	a := joinedShow("別の番組", flatWeekly()...)
	jobs := []Job{skippedJob(1, "別の番組", 0, flat1, flat2)}

	p := expandAt(beforeDay, []Show{a, takerShow(flat1, flat2)}, jobs, schedule)

	if len(p.Create) != 2 || p.Create[0].ShowName != "特番" || p.Create[0].State != StateWaiting ||
		len(p.Delete) != 1 || p.Delete[0].ID != 1 || len(p.Update) != 0 || len(p.Conflicts) != 0 {
		t.Fatalf("plan = %+v", p)
	}

	p = expandAt(beforeDay, []Show{a, takerShow(flat1)}, jobs, schedule)
	if len(p.Create) != 1 || p.Create[0].ShowName != "特番" ||
		len(p.Update) != 1 || p.Update[0].ID != 1 || p.Update[0].State != StateSkipped ||
		!slices.Equal(titles(p.Update[0].Airings), []string{"ふらっと (2)"}) || len(p.Conflicts) != 0 {
		t.Fatalf("1 つだけ: plan = %+v", p)
	}
}

// matched は、放送回 a の番組名を番組 show の名前で始まるものにしたもの。
func matchedTitle(a Airing, show string) Airing { return retitled(a, show+" "+a.Title) }

func settled(j Job) Job {
	j.Settled = true
	return j
}

func jobState(j Job, s State) Job {
	j.State = s
	return j
}

// 番組名の食い違いで確定した A の録らなかった（録音期限まで）の放送回に B の 1 回の予約があるとき、展開すると、
// B のジョブができ、A のジョブは録らなかったのまま残る。
func TestExpandOnceKeepsSettledSkip(t *testing.T) {
	a := joinedShow("別の番組", flatWeekly()...)
	jobs := []Job{settled(skippedJob(1, "別の番組", 0, flat1, flat2))}

	p := expandAt(afterFirstAttempt, []Show{a, takerShow(flat1, flat2)}, jobs, schedule)

	if len(p.Create) != 2 || p.Create[0].ShowName != "特番" || p.Create[0].State != StateWaiting ||
		len(p.Update)+len(p.Delete)+len(p.Conflicts) != 0 {
		t.Fatalf("plan = %+v", p)
	}
}

// B の 1 回の予約がある放送回の番組名が A に合うように変わっても、B で録り、A のジョブも矛盾もできない。
func TestExpandOnceWinsAfterTitleMatches(t *testing.T) {
	a := joinedShow("別の番組", flatWeekly()...)
	b := takerShow(flat1)
	jobs := []Job{waitingJob(1, "特番", 0, flat1)}

	p := expandAt(beforeDay, []Show{a, b}, jobs, []Airing{matchedTitle(flat1, "別の番組")})

	if len(p.Create)+len(p.Delete)+len(p.Conflicts) != 0 || len(p.Update) != 1 || p.Update[0].ShowName != "特番" ||
		p.Update[0].State != StateWaiting {
		t.Fatalf("plan = %+v", p)
	}
}

// B の 1 回の予約がある放送回に、同じ枠の A の毎週の予約を足して展開すると、B で録り、A のジョブも矛盾もできない。
func TestExpandOnceWinsOverAddedWeekly(t *testing.T) {
	a := joinedShow("ふらっと", flatWeekly()...)
	jobs := []Job{waitingJob(1, "特番", 0, flat1)}

	p := expandAt(beforeDay, []Show{a, takerShow(flat1)}, jobs, []Airing{flat1})

	if !p.Empty() {
		t.Fatalf("plan = %+v", p)
	}
}

// B が録り終えて 1 回の予約が消えた後にもう一度展開しても、A のジョブを作らない。
// B の試行が始まった後（録音中・再試行待ち・録音できなかった）に 1 回の予約を消しても同じ。
func TestExpandNoJobForAiringOtherShowRecorded(t *testing.T) {
	a := joinedShow("ふらっと", flatWeekly()...)
	b := NewShow("特番")
	for _, state := range []State{StateDone, StateRunning, StateRetrying, StateExpired} {
		p := expandAt(beforeDay, []Show{a, b}, []Job{jobState(waitingJob(1, "特番", 0, flat1), state)}, []Airing{flat1})
		if !p.Empty() {
			t.Errorf("%s: plan = %+v", state, p)
		}
	}
}

// B の 1 回の予約がある録る前の放送回の予約を消して展開すると、A の番組名の確かめで決めた状態に戻る。
func TestExpandOnceRemovedBeforeAttempt(t *testing.T) {
	jobs := []Job{waitingJob(1, "特番", 0, flat1)}
	for name, want := range map[string]State{"別の番組": StateSkipped, "ふらっと": StateWaiting} {
		a := joinedShow(name, flatWeekly()...)
		p := expandAt(beforeDay, []Show{a, NewShow("特番")}, jobs, []Airing{flat1})
		if len(p.Create) != 1 || p.Create[0].ShowName != name || p.Create[0].State != want ||
			len(p.Delete) != 1 || p.Delete[0].ID != 1 || len(p.Conflicts) != 0 {
			t.Errorf("%s: plan = %+v", name, p)
		}
	}
}

// A がつなぐ番組で、1 日の放送回の 1 つだけを B が録るとき、A のジョブからその放送回だけが外れる。
// 連結しない A では、残る放送回のパート番号を変えない。
func TestExpandOnceTakesOnePart(t *testing.T) {
	a := joinedShow("ふらっと", flatWeekly()...)
	jobs := []Job{waitingJob(1, "ふらっと", 0, flat1, flat2)}

	p := expandAt(beforeDay, []Show{a, takerShow(flat1)}, jobs, schedule)

	if len(p.Update) != 1 || p.Update[0].ID != 1 || p.Update[0].State != StateWaiting ||
		!slices.Equal(titles(p.Update[0].Airings), []string{"ふらっと (2)"}) {
		t.Fatalf("plan = %+v", p)
	}

	a.Split = SplitSeparate
	jobs = []Job{waitingJob(1, "ふらっと", 1, flat1), waitingJob(2, "ふらっと", 2, flat2)}
	p = expandAt(beforeDay, []Show{a, takerShow(flat1)}, jobs, schedule)
	if len(p.Create) != 1 || p.Create[0].ShowName != "特番" || len(p.Update) != 0 ||
		len(p.Delete) != 1 || p.Delete[0].ID != 1 {
		t.Fatalf("連結しない: plan = %+v", p)
	}
	// 既存のジョブが無くても、A の残るパートの番号は 2。
	p = expandAt(beforeDay, []Show{a, takerShow(flat1)}, nil, schedule)
	if len(p.Create) != 2 || p.Create[0].ShowName != "ふらっと" || p.Create[0].Part != 2 {
		t.Fatalf("新しく作る: plan = %+v", p)
	}
}

// 今日より前の放送日の、開始日の無い A の毎週の予約だけに当たる放送回に B の 1 回の予約があるとき、B のジョブができる。
func TestExpandOnceOnPastDayWithoutFrom(t *testing.T) {
	a := joinedShow("ふらっと", flatWeekly()...)

	p := expandAt(day.AddDays(1).Start(), []Show{a, takerShow(flat1)}, nil, []Airing{flat1})

	if len(p.Create) != 1 || p.Create[0].ShowName != "特番" || p.Create[0].State != StateWaiting || len(p.Conflicts) != 0 {
		t.Fatalf("plan = %+v", p)
	}
}

// 番組名の食い違う放送回に人が「録る」を選んだ A の録音予定ジョブは、展開しても録音予定のまま。
func TestExpandKeepsRecordedByPersonOnMismatch(t *testing.T) {
	a := joinedShow("別の番組", flatWeekly()...)

	p := expandAt(beforeDay, []Show{a}, []Job{byPerson(waitingJob(1, "別の番組", 0, flat1))}, []Airing{flat1})

	if !p.Empty() {
		t.Fatalf("plan = %+v", p)
	}
}

// つなぐ A の Part1 を B が 1 回の予約で録る予定で、A のジョブは Part2 だけのとき、人が A のジョブで録る・録らないを
// 選んで展開しても、A は Part2 だけを持ち、Part1 は B が録る。
func TestExpandByPersonDoesNotTakeBackPart(t *testing.T) {
	a := joinedShow("ふらっと", flatWeekly()...)
	b := takerShow(flat1)
	for _, job := range []Job{
		byPerson(waitingJob(1, "ふらっと", 0, flat2)),
		byPerson(skippedJob(1, "ふらっと", 0, flat2)),
	} {
		p := expandAt(beforeDay, []Show{a, b}, []Job{job, waitingJob(2, "特番", 0, flat1)}, schedule)
		if !p.Empty() {
			t.Errorf("%s: plan = %+v", job.State, p)
		}
	}
}

// A の毎週の予約と、毎週の予約を持たない番組 B で、放送回 flat1 への 1 回の予約を足せるかを確かめる。
func checkOnceOn(a Show, job *Job, self string) (string, string) {
	b := NewShow("特番")
	shows := []Show{a, b}
	var jobs []Job
	if job != nil {
		jobs = []Job{*job}
	}
	return CheckOnce(flat1, &shows[FindShow(shows, self)], shows, JobsByAiring(jobs), beforeDay, MembershipFree)
}

// 番組名の食い違いで A の録らない予定・録らなかったの放送回は、B の 1 回の予約も A の 1 回の予約も足せる。
func TestCheckOnceOnTitleSkip(t *testing.T) {
	a := joinedShow("別の番組", flatWeekly()...)
	planned := skippedJob(1, "別の番組", 0, flat1)
	done := settled(skippedJob(1, "別の番組", 0, flat1))
	for _, job := range []*Job{nil, &planned, &done} {
		for _, self := range []string{"特番", "別の番組"} {
			if reason, by := checkOnceOn(a, job, self); reason != "" {
				t.Errorf("%s（job %+v）: %q %q", self, job, reason, by)
			}
		}
	}
}

// A が録音予定の放送回、または人が「録らない」を選んだ A の放送回に B の 1 回の予約を足すと断る（other_show）。
// 人が「録る」を選んだ A の録音予定の放送回と、A が録音できなかった放送回も同じ。
func TestCheckOnceRefusesAiringOfWeeklyShow(t *testing.T) {
	a := joinedShow("別の番組", flatWeekly()...)
	for name, job := range map[string]Job{
		"録音予定":     waitingJob(1, "別の番組", 0, flat1),
		"録らないを選んだ": byPerson(skippedJob(1, "別の番組", 0, flat1)),
		"録るを選んだ":   byPerson(waitingJob(1, "別の番組", 0, flat1)),
		"録音できなかった": jobState(waitingJob(1, "別の番組", 0, flat1), StateExpired),
		"録り終えた":    jobState(waitingJob(1, "別の番組", 0, flat1), StateDone),
	} {
		if reason, by := checkOnceOn(a, &job, "特番"); reason != RefuseOtherShow || by != "別の番組" {
			t.Errorf("%s: %q %q", name, reason, by)
		}
	}
}

// 確定した A の録らなかったに A の 1 回の予約を足して再試行するとき、そのジョブの放送回のどれかを B が録る・
// 録り終えた・録音できなかったなら断る（other_show、B）。
func TestCheckOnceRetry(t *testing.T) {
	a := joinedShow("別の番組", flatWeekly()...)
	job := settled(skippedJob(1, "別の番組", 0, flat1, flat2))
	b := takerShow()
	check := func(b Show, other ...Job) (string, string) {
		shows := []Show{a, b}
		jobs := JobsByAiring(append([]Job{job}, other...))
		return CheckOnceRetry(job, &shows[0], shows, jobs)
	}
	if reason, by := check(b); reason != "" {
		t.Errorf("B が録らない: %q %q", reason, by)
	}
	if reason, by := check(takerShow(flat2)); reason != RefuseOtherShow || by != "特番" {
		t.Errorf("B の 1 回の予約: %q %q", reason, by)
	}
	for _, state := range []State{StateWaiting, StateRunning, StateRetrying, StateDone, StateExpired} {
		if reason, by := check(b, jobState(waitingJob(2, "特番", 0, flat2), state)); reason != RefuseOtherShow || by != "特番" {
			t.Errorf("B の %s のジョブ: %q %q", state, reason, by)
		}
	}
}

// 再試行するのは、足す先の番組の、確定した番組名の食い違いの録らなかったのジョブだけ。
func TestRetriedByOnce(t *testing.T) {
	a := joinedShow("別の番組", flatWeekly()...)
	disabled := a
	disabled.Disabled = true
	b := takerShow()
	job := settled(skippedJob(1, "別の番組", 0, flat1))
	for _, c := range []struct {
		name string
		self *Show
		job  Job
		want bool
	}{
		{"確定した録らなかった", &a, job, true},
		{"録らない予定", &a, skippedJob(1, "別の番組", 0, flat1), false},
		{"人が録らないを選んだ", &a, byPerson(job), false},
		{"録音予定", &a, waitingJob(1, "別の番組", 0, flat1), false},
		{"ほかの番組に足す", &b, job, false},
		{"まだ無い番組に足す", nil, job, false},
		{"無効な番組", &disabled, job, false},
	} {
		got, ok := RetriedByOnce(flat1, c.self, JobsByAiring([]Job{c.job}))
		if ok != c.want || ok && got.ID != 1 {
			t.Errorf("%s: %+v %v", c.name, got, ok)
		}
	}
}

// 番組名の食い違いで A の録らない予定の、まだ始まっていない放送回にキーワードが一致すると、番組名から決まる番組の
// 1 回の予約として足す。確定した A の録らなかったを再試行する足し方は、キーワードではしない。
func TestPlanKeywordsAddsOnMismatchedAiring(t *testing.T) {
	special := retitled(flat1, "特番")
	plan := func(shows []Show, job Job) KeywordPlan {
		return PlanKeywords(KeywordInput{
			Keywords: []Keyword{{ID: 1, Words: "特番"}},
			Hits:     map[int64][]KeywordHit{1: {{Airing: special, StationName: "ニッポン放送", DayAirings: []Airing{special}}}},
			Shows:    shows, Jobs: JobsByAiring([]Job{job}),
			MaxPending: DefaultKeywordMaxPending, Now: beforeDay, Membership: MembershipFree,
		})
	}
	a := joinedShow("別の番組", flatWeekly()...)
	p := plan([]Show{a}, skippedJob(1, "別の番組", 0, special))
	if len(p.Additions) != 1 || p.Additions[0].ShowName != "特番" || !p.Additions[0].Created {
		t.Fatalf("録らない予定: %+v", p.Additions)
	}
	// 足す先が A でも、確定した録らなかったなら足さない。
	same := joinedShow("特番")
	if p := plan([]Show{same}, settled(skippedJob(1, "特番", 0, special))); len(p.Additions) != 0 {
		t.Errorf("確定した録らなかった: %+v", p.Additions)
	}
}

// 今日より前の放送日の、開始日の無い毎週の予約だけに当たる放送回は、その予約を持つ番組が 2 つあっても、ほかの番組の
// 1 回の予約を足せる。
func TestCheckOncePastOverlappingWeeklyWithoutFrom(t *testing.T) {
	shows := []Show{joinedShow("ふらっと", flatWeekly()...), joinedShow("別の番組", flatWeekly()...), NewShow("特番")}
	reason, by := CheckOnce(flat1, &shows[2], shows, nil, day.AddDays(1).Start(), MembershipFree)
	if reason != "" {
		t.Errorf("%q %q", reason, by)
	}
}
