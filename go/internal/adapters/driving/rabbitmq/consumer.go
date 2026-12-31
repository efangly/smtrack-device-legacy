// Package rabbitmq consumes the one event the broker still sends: whether a
// device is connected.
package rabbitmq

import (
	"context"
	"encoding/json"
	"log/slog"
	"time"

	amqp "github.com/rabbitmq/amqp091-go"
)

type Handler func(ctx context.Context, sn, status string) error

// event is a NestJS microservice message.
type event struct {
	Pattern string `json:"pattern"`
	Data    struct {
		ID     string `json:"id"`
		Status string `json:"status"`
	} `json:"data"`
}

// Consume runs until ctx ends, reconnecting after a lost connection.
func Consume(ctx context.Context, url, queue string, handle Handler) {
	for ctx.Err() == nil {
		if err := session(ctx, url, queue, handle); err != nil && ctx.Err() == nil {
			slog.Error("rabbitmq consumer stopped, retrying", "error", err)
		}
		select {
		case <-ctx.Done():
		case <-time.After(5 * time.Second):
		}
	}
}

func session(ctx context.Context, url, queue string, handle Handler) error {
	conn, err := amqp.Dial(url)
	if err != nil {
		return err
	}
	defer conn.Close()
	channel, err := conn.Channel()
	if err != nil {
		return err
	}
	if _, err := channel.QueueDeclare(queue, true, false, false, false, nil); err != nil {
		return err
	}
	if err := channel.Qos(1, 0, false); err != nil {
		return err
	}
	deliveries, err := channel.Consume(queue, "", false, false, false, false, nil)
	if err != nil {
		return err
	}
	for {
		select {
		case <-ctx.Done():
			return nil
		case d, ok := <-deliveries:
			if !ok {
				return amqp.ErrClosed
			}
			process(ctx, d, handle)
		}
	}
}

// process never requeues: a poisonous message would loop for ever.
func process(ctx context.Context, d amqp.Delivery, handle Handler) {
	var e event
	err := json.Unmarshal(d.Body, &e)
	if err == nil && e.Pattern == "onlinestatus" {
		// Finish the message even when shutting down.
		ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 10*time.Second)
		defer cancel()
		if err = handle(ctx, e.Data.ID, e.Data.Status); err == nil {
			_ = d.Ack(false)
			return
		}
	}
	slog.Error("message dropped", "pattern", e.Pattern, "sn", e.Data.ID, "error", err)
	_ = d.Nack(false, false)
}
