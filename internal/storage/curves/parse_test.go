package curves

import "testing"

func TestParse(t *testing.T) {
	p, issues := Parse([]byte("\ufeff# header\n20,80,-1\ninvalid\n500 NaN\n1000 70"))
	if len(issues) != 2 || len(p) != 2 || p[0].Phase == nil || *p[0].Phase != -1 || p[1].Line != 5 || p[1].Phase != nil {
		t.Fatal(p, issues)
	}
}
