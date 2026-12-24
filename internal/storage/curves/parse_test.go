package curves

import "testing"

func TestParse(t *testing.T) {
	p, issues := Parse([]byte("\ufeff# header\n20,80,-1\ninvalid\n500 NaN\n1000 70"))
	if len(issues) != 2 || len(p) != 2 || p[0].Phase == nil || *p[0].Phase != -1 || p[1].Line != 5 || p[1].Phase != nil {
		t.Fatal(p, issues)
	}
}

func TestParseSemicolonREW(t *testing.T) {
	p, issues := Parse([]byte("\ufeff* Measurement: AUDIOCULAR x KZ Beast R\n* Freq(Hz); SPL(dB); Phase(degrees)\n20.000000; 69.571; -158.3746\n1000.000000; 75.000; 12.500\n"))
	if len(issues) != 0 || len(p) != 2 {
		t.Fatal(p, issues)
	}
	if p[0].Line != 3 || p[0].Frequency != 20 || p[0].SPL != 69.571 || p[0].Phase == nil || *p[0].Phase != -158.3746 {
		t.Fatalf("first point: %+v", p[0])
	}
	if p[1].Frequency != 1000 || p[1].SPL != 75 || p[1].Phase == nil || *p[1].Phase != 12.5 {
		t.Fatalf("second point: %+v", p[1])
	}
}
