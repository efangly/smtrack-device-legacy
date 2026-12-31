package messaging

import (
	"encoding/json"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/efangly/smtrack-legacy-backend/internal/core/domain"
)

// The same cases as src/push/alert-message.spec.ts.
func TestMessageOmitsWhatIsUnknown(t *testing.T) {
	raw, err := json.Marshal(Message(domain.Alert{ID: "1", SN: "S", Message: "  "}))
	require.NoError(t, err)
	assert.JSONEq(t, `{"pattern":"fcm-push","data":{"serial":"S",
		"notification":{"title":"แจ้งเตือนจากอุปกรณ์","body":"แจ้งเตือนจากอุปกรณ์"},
		"data":{"serial":"S","notificationId":"1","product":"legacy"}}}`, string(raw))
}
