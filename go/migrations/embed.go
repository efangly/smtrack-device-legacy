// Package migrations holds the schema, one file per Prisma migration.
package migrations

import "embed"

//go:embed *.sql
var FS embed.FS
