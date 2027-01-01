package domain

// Overlaps は、毎週の予約 r と o が、局・曜日・開始時刻が同じで期間が重なるかを返す（ADR 0047）。期間は両端の放送日を含む。
// 開始日の無い予約は今日の放送日 today から、終了日の無い予約は期限なしとして比べる。終了日が today より前で開始日の無い予約は、
// 期間が空なので、どれとも重ならない。期間の中にその曜日の放送日があるかは見ない。
func (r Weekly) Overlaps(o Weekly, today BroadcastDay) bool {
	if r.StationID != o.StationID || r.Weekday != o.Weekday || r.Start != o.Start {
		return false
	}
	if r.From.IsZero() {
		r.From = today
	}
	if o.From.IsZero() {
		o.From = today
	}
	// 空の期間（開始が終了より後）は、どれとも重ならない。
	return r.InDays(r.From) && o.InDays(o.From) && (r.InDays(o.From) || o.InDays(r.From))
}
