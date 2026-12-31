package http

import (
	"context"
	"errors"
	"io"
	"net/http/httptest"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

var down = func(context.Context) error { return errors.New("connect ECONNREFUSED 10.0.0.1") }
var up = func(context.Context) error { return nil }

func get(t *testing.T, o Options, path string) (int, string) {
	res, err := New(o).Test(httptest.NewRequest("GET", path, nil))
	require.NoError(t, err)
	body, err := io.ReadAll(res.Body)
	require.NoError(t, err)
	return res.StatusCode, string(body)
}

func TestHealth(t *testing.T) {
	status, body := get(t, Options{Database: down, Redis: up}, "/legacy/health")
	assert.Equal(t, 503, status)
	assert.JSONEq(t, `{"success":false,"data":null}`, body)

	status, body = get(t, Options{Database: up, Redis: down}, "/legacy/health")
	assert.Equal(t, 200, status)
	assert.Contains(t, body, `"available":false`)
}

func TestDocsOnlyOutsideProduction(t *testing.T) {
	status, _ := get(t, Options{}, "/docs-json")
	assert.Equal(t, 404, status)
	status, body := get(t, Options{Docs: true}, "/docs-json")
	assert.Equal(t, 200, status)
	assert.Contains(t, body, "openapi")
}
