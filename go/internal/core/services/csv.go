package services

// CSVRowCounter counts the rows of a COPY CSV stream. Text fields may hold line
// breaks inside quotes, so only newlines outside quotes end a row. An escaped
// quote ("") flips the state twice and changes nothing.
type CSVRowCounter struct {
	// Lines includes the header.
	Lines    int
	inQuotes bool
}

func (c *CSVRowCounter) Write(p []byte) (int, error) {
	for _, b := range p {
		switch {
		case b == '"':
			c.inQuotes = !c.inQuotes
		case b == '\n' && !c.inQuotes:
			c.Lines++
		}
	}
	return len(p), nil
}

// Rows excludes the header.
func (c *CSVRowCounter) Rows() int { return max(0, c.Lines-1) }
