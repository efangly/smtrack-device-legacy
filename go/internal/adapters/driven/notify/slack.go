// Package notify posts to a Slack webhook.
package notify

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"

	"github.com/efangly/smtrack-legacy-backend/internal/core/ports"
)

type Slack struct{ URL string }

var _ ports.Notifier = Slack{}

func (s Slack) Notify(ctx context.Context, text string) error {
	body, err := json.Marshal(map[string]string{"text": text})
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, s.URL, bytes.NewReader(body))
	if err != nil {
		return fmt.Errorf("slack webhook is not a URL")
	}
	req.Header.Set("Content-Type", "application/json")
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		// The URL is a secret; keep it out of the log.
		return fmt.Errorf("slack request failed")
	}
	return res.Body.Close()
}
