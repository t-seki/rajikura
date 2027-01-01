package domain

import "slices"

// AiringRecorders は、放送回 a を録る番組の名前を返す（ADR 0047「放送回を録る番組」）。展開（Expand）、
// 番組表の状態、1 回の予約を足せるかの判定（CheckOnce）が同じものを使う。次の順で、当てはまる番組がある
// 最初の順の番組を返す。1 つならその番組が録り、2 つ以上なら矛盾（どの番組も録らない）。無ければ nil。
//
//  1. 放送回を持つジョブが、録音中・再試行待ち・録音済み・録音できなかった番組と、人が録る・録らないを
//     決めた番組（人が決めた、展開が触るジョブ（Job.Expandable）は、番組が放送回に当たる（Show.Matches）ときだけ）
//  2. 放送回の 1 回の予約を持つ有効な番組
//  3. 毎週の予約が放送回に当たる有効な番組。毎週の予約が当たる番組が 2 つ以上なら、番組名によらず全部返す
//     （矛盾）。1 つでも、番組名が食い違い（番組が CheckTitle のとき）、録らないと決める放送回は返さない
//
// jobs は放送回 a を持ちうるジョブ（持たないジョブは無視する）。番組名の食い違いで録らない skipped の
// ジョブ（人が決めたのではないもの）は、放送回を持つ番組に数えない。
func AiringRecorders(a Airing, shows []Show, jobs []Job) []string {
	key := a.Key()
	var names []string
	add := func(name string) {
		if !slices.Contains(names, name) {
			names = append(names, name)
		}
	}

	for _, j := range jobs {
		if !slices.ContainsFunc(j.Airings, func(b Airing) bool { return b.Key() == key }) {
			continue
		}
		switch {
		case j.State == StateRunning || j.State == StateRetrying || j.State == StateDone || j.State == StateExpired:
			add(j.ShowName)
		case !j.ByPerson:
		case !j.Expandable() || slices.ContainsFunc(shows, func(s Show) bool { return s.Name == j.ShowName && s.Matches(a) }):
			add(j.ShowName)
		}
	}
	if len(names) > 0 {
		return names
	}

	for _, s := range shows {
		if !s.Disabled && s.HasOnce(a) {
			add(s.Name)
		}
	}
	if len(names) > 0 {
		return names
	}

	var weekly []Show
	for _, s := range shows {
		if !s.Disabled && s.matchesWeekly(a) {
			weekly = append(weekly, s)
		}
	}
	if len(weekly) == 1 && weekly[0].CheckTitle && !TitleMatchesName(a.Title, weekly[0].Name) {
		return nil
	}
	for _, s := range weekly {
		add(s.Name)
	}
	return names
}

// WeeklyShow は、毎週の予約が放送回 a に当たる有効な番組の名前を返す（無ければ空。2 つ以上なら shows の順で最初）。
// 番組名の食い違いも、今の時刻も見ないので、今日より前の放送日で開始日の無い毎週の予約だけが当たる放送回でも返す
// （番組表の「毎週録音」を押せるかの判断に使う。ADR 0047）。
func WeeklyShow(a Airing, shows []Show) string {
	for _, s := range shows {
		if !s.Disabled && s.matchesWeekly(a) {
			return s.Name
		}
	}
	return ""
}

// RecordedByOther は、skipped のジョブ j（録らない予定・録らなかった）の放送回のどれかを録る番組が、j の番組のほかに
// あれば、その名前を返す（無ければ空。ADR 0047）。二重に録らないために「録る」と手動再試行を断るのに使う。
// skipped でないジョブは常に空。当たるのは、放送回の 1 回の予約を持つ有効な番組と、放送回を持つ録音予定・録音中・
// 再試行待ち・録音済み・期限切れのジョブの番組。
//
// jobs は j の放送日のジョブ。JobsByAiring の形にしないのは、放送回ごとに 1 件しか残らないため。
func RecordedByOther(j Job, shows []Show, jobs []Job) string {
	if j.State != StateSkipped {
		return ""
	}
	for _, a := range j.Airings {
		key := a.Key()
		for _, other := range jobs {
			if other.ShowName != j.ShowName && other.State != StateSkipped &&
				slices.ContainsFunc(other.Airings, func(b Airing) bool { return b.Key() == key }) {
				return other.ShowName
			}
		}
		for _, s := range shows {
			if s.Name != j.ShowName && !s.Disabled && s.HasOnce(a) {
				return s.Name
			}
		}
	}
	return ""
}
