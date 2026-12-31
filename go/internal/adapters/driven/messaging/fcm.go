// Package messaging publishes alerts to the queue of fcm-service.
package messaging

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"sync"
	"time"

	amqp "github.com/rabbitmq/amqp091-go"

	"github.com/efangly/smtrack-legacy-backend/internal/core/domain"
	"github.com/efangly/smtrack-legacy-backend/internal/core/ports"
)

const (
	// pattern is what fcm-service accepts (internal/message/message.go there).
	pattern      = "fcm-push"
	fallbackText = "แจ้งเตือนจากอุปกรณ์"
	timeout      = 10 * time.Second
)

type notification struct {
	Title string `json:"title"`
	Body  string `json:"body"`
}

type payload struct {
	Serial       string            `json:"serial"`
	DeviceName   string            `json:"deviceName,omitempty"`
	TenantID     string            `json:"tenantId,omitempty"`
	DepartmentID string            `json:"departmentId,omitempty"`
	Notification notification      `json:"notification"`
	Data         map[string]string `json:"data"`
}

type message struct {
	Pattern string  `json:"pattern"`
	Data    payload `json:"data"`
}

// Message is the shape src/push/alert-message.ts builds; the legacy sync still
// sends that one, so the two must stay alike.
//
// Old hospital and ward ids are the tenant and department ids of auth v2, so
// the alert reaches the same topics as SMtrack. fcm-service does not know the
// sentences these devices send and shows the body as it is.
func Message(alert domain.Alert) any {
	text := strings.TrimSpace(alert.Message)
	if text == "" {
		text = fallbackText
	}
	data := map[string]string{"serial": alert.SN, "notificationId": alert.ID, "product": "legacy"}
	if alert.Probe != "" {
		data["probe"] = alert.Probe
	}
	return message{Pattern: pattern, Data: payload{
		Serial:       alert.SN,
		DeviceName:   alert.Name,
		TenantID:     alert.Hospital,
		DepartmentID: alert.Ward,
		Notification: notification{Title: text, Body: text},
		Data:         data,
	}}
}

// Publisher waits for the broker to confirm and reconnects on the next publish
// after a failure.
type Publisher struct {
	url, queue string

	mu      sync.Mutex
	conn    *amqp.Connection
	channel *amqp.Channel
}

var _ ports.AlertPublisher = (*Publisher)(nil)

func NewPublisher(url, queue string) *Publisher { return &Publisher{url: url, queue: queue} }

func (p *Publisher) open() error {
	if p.channel != nil && !p.channel.IsClosed() {
		return nil
	}
	p.drop()
	conn, err := amqp.DialConfig(p.url, amqp.Config{Dial: amqp.DefaultDial(timeout)})
	if err != nil {
		return err
	}
	channel, err := conn.Channel()
	if err == nil {
		err = channel.Confirm(false)
	}
	if err == nil {
		// Declared as fcm-service and backend declare it: durable, no arguments.
		_, err = channel.QueueDeclare(p.queue, true, false, false, false, nil)
	}
	if err != nil {
		conn.Close()
		return err
	}
	p.conn, p.channel = conn, channel
	return nil
}

func (p *Publisher) drop() {
	if p.conn != nil {
		_ = p.conn.CloseDeadline(time.Now().Add(time.Second))
		p.conn, p.channel = nil, nil
	}
}

func (p *Publisher) Publish(ctx context.Context, alert domain.Alert) error {
	body, err := json.Marshal(Message(alert))
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()

	p.mu.Lock()
	defer p.mu.Unlock()
	if err := p.send(ctx, body); err != nil {
		p.drop()
		return fmt.Errorf("publish alert: %w", err)
	}
	return nil
}

func (p *Publisher) send(ctx context.Context, body []byte) error {
	if err := p.open(); err != nil {
		return err
	}
	confirm, err := p.channel.PublishWithDeferredConfirmWithContext(ctx, "", p.queue, false, false, amqp.Publishing{
		ContentType: "application/json", DeliveryMode: amqp.Persistent, Body: body,
	})
	if err != nil {
		return err
	}
	ok, err := confirm.WaitContext(ctx)
	if err == nil && !ok {
		err = errors.New("broker refused the message")
	}
	return err
}

func (p *Publisher) Close() {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.drop()
}
