package jobs

import (
	"context"
	"errors"
	"testing"
	"time"
)

func TestEvery_RunsOncePerGapAndRetriesFailures(t *testing.T) {
	calls, fail := 0, true
	task := Every(time.Hour, Task{Name: "x", Run: func(context.Context) (int, error) {
		calls++
		if fail {
			return 0, errors.New("no")
		}
		return 1, nil
	}})
	_, _ = task.Run(context.Background())
	fail = false
	for range 3 {
		_, _ = task.Run(context.Background())
	}
	if calls != 2 {
		t.Fatalf("ran %d times, want the failure plus one success", calls)
	}
}
