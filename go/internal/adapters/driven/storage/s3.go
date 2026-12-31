// Package storage talks to S3 or anything that speaks it.
package storage

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/url"

	"github.com/minio/minio-go/v7"
	"github.com/minio/minio-go/v7/pkg/credentials"

	"github.com/efangly/smtrack-legacy-backend/config"
	"github.com/efangly/smtrack-legacy-backend/internal/core/domain"
	"github.com/efangly/smtrack-legacy-backend/internal/core/ports"
	"github.com/efangly/smtrack-legacy-backend/pkg/jsontime"
)

type S3 struct {
	client *minio.Client
	bucket string
}

var _ ports.ObjectStore = (*S3)(nil)

func New(c config.S3) (*S3, error) {
	host, secure := "s3.amazonaws.com", true
	if c.Endpoint != "" {
		u, err := url.Parse(c.Endpoint)
		if err != nil || u.Host == "" {
			return nil, fmt.Errorf("ARCHIVE_S3_ENDPOINT must be a URL")
		}
		host, secure = u.Host, u.Scheme == "https"
	}
	lookup := minio.BucketLookupAuto
	if c.ForcePathStyle {
		lookup = minio.BucketLookupPath
	}
	client, err := minio.New(host, &minio.Options{
		Creds:        credentials.NewStaticV4(c.AccessKey, c.SecretKey, ""),
		Secure:       secure,
		Region:       c.Region,
		BucketLookup: lookup,
	})
	if err != nil {
		return nil, err
	}
	return &S3{client, c.Bucket}, nil
}

// Upload streams a body of unknown length in parts.
func (s *S3) Upload(ctx context.Context, key, contentType string, body io.Reader) error {
	_, err := s.client.PutObject(ctx, s.bucket, key, body, -1,
		minio.PutObjectOptions{ContentType: contentType, PartSize: 16 << 20})
	return err
}

func (s *S3) Open(ctx context.Context, key string) (io.ReadCloser, error) {
	return s.client.GetObject(ctx, s.bucket, key, minio.GetObjectOptions{})
}

func (s *S3) Exists(ctx context.Context, key string) bool {
	_, err := s.client.StatObject(ctx, s.bucket, key, minio.StatObjectOptions{})
	return err == nil
}

func (s *S3) List(ctx context.Context, prefix string) ([]domain.StoredObject, error) {
	var out []domain.StoredObject
	for o := range s.client.ListObjects(ctx, s.bucket, minio.ListObjectsOptions{Prefix: prefix, Recursive: true}) {
		if o.Err != nil {
			return nil, o.Err
		}
		out = append(out, domain.StoredObject{Key: o.Key, Size: o.Size})
	}
	return out, nil
}

func (s *S3) Delete(ctx context.Context, key string) error {
	return s.client.RemoveObject(ctx, s.bucket, key, minio.RemoveObjectOptions{})
}

// meta is the JSON beside each archive file, as the NestJS service wrote it.
type meta struct {
	Month      domain.Month  `json:"month"`
	RowCount   int           `json:"rowCount"`
	SHA256     string        `json:"sha256"`
	ExportedAt jsontime.Time `json:"exportedAt"`
	Columns    []string      `json:"columns,omitempty"`
}

func (s *S3) ReadMeta(ctx context.Context, key string) (domain.ArchiveMeta, error) {
	object, err := s.Open(ctx, key)
	if err != nil {
		return domain.ArchiveMeta{}, err
	}
	defer object.Close()
	var m meta
	if err := json.NewDecoder(object).Decode(&m); err != nil {
		return domain.ArchiveMeta{}, fmt.Errorf("read %s: %w", key, err)
	}
	return domain.ArchiveMeta{
		Month: m.Month, RowCount: m.RowCount, SHA256: m.SHA256, ExportedAt: m.ExportedAt.Time, Columns: m.Columns,
	}, nil
}

func (s *S3) WriteMeta(ctx context.Context, key string, m domain.ArchiveMeta) error {
	raw, err := json.MarshalIndent(meta{
		Month: m.Month, RowCount: m.RowCount, SHA256: m.SHA256, ExportedAt: jsontime.Time{Time: m.ExportedAt}, Columns: m.Columns,
	}, "", "  ")
	if err != nil {
		return err
	}
	_, err = s.client.PutObject(ctx, s.bucket, key, bytes.NewReader(raw), int64(len(raw)),
		minio.PutObjectOptions{ContentType: "application/json"})
	return err
}
