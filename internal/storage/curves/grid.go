package curves

import (
	"encoding/binary"
	"math"
	"strings"
)

const (
	GridSize           = 120
	minGridFrequencyHz = 20.0
	maxGridFrequencyHz = 20000.0
)

var (
	gridFrequencies [GridSize]float64
	gridLogFreqs    [GridSize]float64
	normIndices     []int
	spreadIndices   []int
	simWeightsSqrt  []float32
)

func init() {
	ratio := maxGridFrequencyHz / minGridFrequencyHz
	var weightSum float64
	var rawWeights []float64
	for i := 0; i < GridSize; i++ {
		f := minGridFrequencyHz * math.Pow(ratio, float64(i)/float64(GridSize-1))
		gridFrequencies[i] = math.Round(f*100) / 100
		gridLogFreqs[i] = math.Log10(f)
		if f >= 500 && f <= 1000 {
			normIndices = append(normIndices, i)
		}
		if f <= 8000 {
			spreadIndices = append(spreadIndices, i)
		}
		if f <= 6000 {
			rawWeights = append(rawWeights, 1.0)
			weightSum += 1.0
		} else if f <= 10000 {
			rawWeights = append(rawWeights, 0.4)
			weightSum += 0.4
		}
	}
	simWeightsSqrt = make([]float32, len(rawWeights))
	for i, w := range rawWeights {
		simWeightsSqrt[i] = float32(math.Sqrt(w / weightSum))
	}
}

func GridFrequency(index int) float64 {
	return gridFrequencies[index]
}

func EncodeCurve(values []float32) []byte {
	if len(values) == 0 {
		return []byte{}
	}
	buf := make([]byte, len(values)*4)
	for i, v := range values {
		binary.LittleEndian.PutUint32(buf[i*4:], math.Float32bits(v))
	}
	return buf
}

func DecodeCurve(data []byte) ([]float32, bool) {
	if len(data) != GridSize*4 {
		return nil, false
	}
	values := make([]float32, GridSize)
	for i := 0; i < GridSize; i++ {
		values[i] = math.Float32frombits(binary.LittleEndian.Uint32(data[i*4:]))
	}
	return values, true
}

func RigFor(t string) string {
	if strings.TrimSpace(t) == "5128" {
		return "5128"
	}
	return "711"
}

func Spread(minCurve, maxCurve []float32) float64 {
	var spreadSum float64
	for _, si := range spreadIndices {
		spreadSum += float64(maxCurve[si] - minCurve[si])
	}
	return math.Round((spreadSum/float64(len(spreadIndices)))*100) / 100
}

func SimilarityVector(curve []float32) []float32 {
	m := len(simWeightsSqrt)
	var weightedMean float32
	for i := 0; i < m; i++ {
		w := simWeightsSqrt[i] * simWeightsSqrt[i]
		weightedMean += curve[i] * w
	}
	vec := make([]float32, m)
	for i := 0; i < m; i++ {
		vec[i] = (curve[i] - weightedMean) * simWeightsSqrt[i]
	}
	return vec
}
