// Command migrate brings the schema of DATABASE_URL up to date.
package main

import (
	"context"
	"fmt"
	"os"

	"github.com/efangly/smtrack-legacy-backend/config"
	"github.com/efangly/smtrack-legacy-backend/internal/adapters/driven/database"
)

func main() {
	url := config.DatabaseURL(os.Getenv("DATABASE_URL"))
	if url == "" {
		fmt.Fprintln(os.Stderr, "DATABASE_URL is required")
		os.Exit(1)
	}
	applied, err := database.Migrate(context.Background(), url)
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	fmt.Printf("applied %d migrations\n", len(applied))
	for _, name := range applied {
		fmt.Println(" ", name)
	}
}
