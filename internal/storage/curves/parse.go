package curves

import (
	"bufio"
	"bytes"
	"fmt"
	"math"
	"strconv"
	"strings"
)

type Point struct {
	Line           int
	Frequency, SPL float64
	Phase          *float64
	Values         []float64
}

func Parse(data []byte) ([]Point, []string) {
	var points []Point
	var issues []string

	data = bytes.TrimPrefix(data, []byte{0xef, 0xbb, 0xbf})
	scanner := bufio.NewScanner(bytes.NewReader(data))

	line := 0
	for scanner.Scan() {
		line++

		s := strings.TrimSpace(scanner.Text())
		if s == "" || strings.HasPrefix(s, "*") || strings.HasPrefix(s, "#") || strings.HasPrefix(s, ";") || strings.HasPrefix(s, "//") {
			continue
		}

		fields := strings.FieldsFunc(s, func(r rune) bool { return r == ',' || r == ';' || r == ' ' || r == '\t' })
		values := make([]float64, 0, len(fields))
		for _, f := range fields {
			v, err := strconv.ParseFloat(f, 64)
			if err != nil || math.IsNaN(v) || math.IsInf(v, 0) {
				break
			}
			values = append(values, v)
		}
		if len(values) < 2 || len(values) != len(fields) {
			issues = append(issues, fmt.Sprintf("line %d: unrecognized measurement row", line))
			continue
		}

		p := Point{Line: line, Frequency: values[0], SPL: values[1], Values: values}
		if len(values) > 2 {
			p.Phase = &values[2]
		}
		points = append(points, p)
	}

	if err := scanner.Err(); err != nil {
		issues = append(issues, err.Error())
	}

	if len(points) == 0 {
		issues = append(issues, "no numeric measurement points")
	}

	return points, issues
}
