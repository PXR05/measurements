package squiglink

import "testing"

func TestSourceDetails(t *testing.T) {
	check := func(name, input string, wantRig, wantCal string, hasRig, hasCal bool) {
		t.Helper()
		rig, cal := SourceDetails([]byte(input))
		if (rig != nil) != hasRig || (hasRig && *rig != wantRig) {
			t.Errorf("%s: rig=%v want=%v(%q)", name, rig, hasRig, wantRig)
		}
		if (cal != nil) != hasCal || (hasCal && *cal != wantCal) {
			t.Errorf("%s: cal=%v want=%v(%q)", name, cal, hasCal, wantCal)
		}
	}
	check("double escapes", `const rig_description = "711 \"clone\" \/ test";`, `711 "clone" / test`, "", true, false)
	check("single escape", `const rig_description = 'it\'s a rig';`, "it's a rig", "", true, false)
	check("commented out", "// rig_description = \"ignored\"\nconst rig_description = \"real\";", "real", "", true, false)
	check("empty string", `const rig_description = ""; const measurement_calibration_file = '';`, "", "", false, false)
	check("url unchanged", `const measurement_calibration_file = 'https://a/b';`, "", "https://a/b", false, true)
	check("last wins", `rig_description = "old"; rig_description = "new";`, "new", "", true, false)
}
