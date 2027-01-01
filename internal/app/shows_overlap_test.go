package app

import (
	"bytes"
	"log/slog"
	"strings"
	"testing"

	"github.com/t-seki/rajikura/internal/domain"
)

func TestSyncSavedWeeklyOverlap(t *testing.T) {
	t.Run("Given 前から重なりが保存されている、When 展開する、Then 今までどおりジョブを作らず、ログに矛盾を出す", func(t *testing.T) {
		e := newEnv(t, beforeBroadcast)
		var log bytes.Buffer
		e.app.Log = slog.New(slog.NewTextHandler(&log, nil))
		e.fake.setPrograms("TBS", day, suppin)
		other := domain.NewShow("ほかの番組", suppinShow.Weekly...)
		e.putShows(suppinShow, other)
		e.sync()
		if jobs := e.jobs(); len(jobs) != 0 {
			t.Errorf("ジョブができた: %+v", jobs)
		}
		if !strings.Contains(log.String(), "展開の矛盾") {
			t.Errorf("ログに矛盾が無い:\n%s", log.String())
		}
	})
}
