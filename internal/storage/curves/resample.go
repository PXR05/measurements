package curves

import (
	"math"
	"sort"
)

type rawFreqSPL struct {
	freq float64
	spl  float64
}

func Resample(raw []Point) ([]float32, float64, bool) {
	points := make([]rawFreqSPL, 0, len(raw))
	for _, p := range raw {
		if p.Frequency > 0 {
			points = append(points, rawFreqSPL{freq: p.Frequency, spl: p.SPL})
		}
	}
	if len(points) < 20 {
		return nil, 0, false
	}

	sort.Slice(points, func(i, j int) bool { return points[i].freq < points[j].freq })

	dedup := points[:0]
	for i := 0; i < len(points); {
		j := i + 1
		sum := points[i].spl
		for j < len(points) && points[j].freq == points[i].freq {
			sum += points[j].spl
			j++
		}
		dedup = append(dedup, rawFreqSPL{freq: points[i].freq, spl: sum / float64(j-i)})
		i = j
	}
	points = dedup

	if len(points) < 20 || points[0].freq > 100 || points[len(points)-1].freq < 6000 {
		return nil, 0, false
	}

	logFreqs := make([]float64, len(points))
	for i, p := range points {
		logFreqs[i] = math.Log10(p.freq)
	}

	interpolated := make([]float64, GridSize)
	idx := 0
	for g := 0; g < GridSize; g++ {
		targetLog := gridLogFreqs[g]
		if targetLog <= logFreqs[0] {
			interpolated[g] = points[0].spl
			continue
		}
		if targetLog >= logFreqs[len(logFreqs)-1] {
			interpolated[g] = points[len(points)-1].spl
			continue
		}
		for idx+1 < len(logFreqs) && logFreqs[idx+1] < targetLog {
			idx++
		}
		f0, f1 := logFreqs[idx], logFreqs[idx+1]
		if f1 == f0 {
			interpolated[g] = points[idx].spl
		} else {
			t := (targetLog - f0) / (f1 - f0)
			interpolated[g] = points[idx].spl + t*(points[idx+1].spl-points[idx].spl)
		}
	}

	var normSum float64
	for _, ni := range normIndices {
		normSum += interpolated[ni]
	}
	normOffset := normSum / float64(len(normIndices))

	curve := make([]float32, GridSize)
	for g := 0; g < GridSize; g++ {
		val := interpolated[g] - normOffset
		if math.Abs(val) > 60 {
			return nil, 0, false
		}
		curve[g] = float32(val)
	}
	return curve, math.Round(normOffset*100) / 100, true
}
