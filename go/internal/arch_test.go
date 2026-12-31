package internal

import (
	"go/ast"
	"go/parser"
	"go/token"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const module = "github.com/efangly/smtrack-legacy-backend"

// forbidden are import prefixes no core package may use.
var forbidden = []string{
	module + "/internal/adapters", module + "/config",
	"github.com/gofiber/", "gorm.io/", "github.com/jackc/", "github.com/golang-jwt/",
	"github.com/redis/", "github.com/rabbitmq/", "github.com/minio/", "net/http", "database/sql",
}

func TestCoreImportsNoInfrastructure(t *testing.T) {
	out, err := exec.Command("go", "list", "-f", `{{.ImportPath}}{{range .Imports}} {{.}}{{end}}`,
		module+"/internal/core/...").Output()
	require.NoError(t, err)
	for line := range strings.SplitSeq(strings.TrimSpace(string(out)), "\n") {
		fields := strings.Fields(line)
		for _, imported := range fields[1:] {
			for _, bad := range forbidden {
				assert.False(t, strings.HasPrefix(imported, bad), "%s imports %s", fields[0], imported)
			}
		}
	}
}

func TestDomainHasNoStructTags(t *testing.T) {
	files, err := filepath.Glob("core/domain/*.go")
	require.NoError(t, err)
	require.NotEmpty(t, files)
	for _, file := range files {
		parsed, err := parser.ParseFile(token.NewFileSet(), file, nil, 0)
		require.NoError(t, err)
		ast.Inspect(parsed, func(n ast.Node) bool {
			if f, ok := n.(*ast.Field); ok {
				assert.Nil(t, f.Tag, "%s has a struct tag", file)
			}
			return true
		})
	}
}
