package storage

import (
	"cmp"
	"context"
	"database/sql"
	"math"
	"runtime"
	"slices"
	"sync"

	"measurements/internal/storage/curves"
	"measurements/internal/storage/dbgen"
)

const maxSimilarIEMs = 15

func parallelFor(ctx context.Context, n int, work func(int)) {
	var wg sync.WaitGroup
	workers := min(runtime.GOMAXPROCS(0), n)
	for worker := range workers {
		wg.Go(func() {
			for index := worker; index < n && ctx.Err() == nil; index += workers {
				work(index)
			}
		})
	}
	wg.Wait()
}

type iemRigKey struct {
	brandKey string
	iemKey   string
	rigType  string
}

type consensusEntry struct {
	key              iemRigKey
	sourceCount      int64
	measurementCount int64
	spreadDB         float64
	curves           [5][]float32 // median, min, max, p25, p75
	simVector        []float32
}

func refreshAnalytics(ctx context.Context, db *sql.Tx) error {
	q := dbgen.New(db)
	summaries, err := q.ListSummaries(ctx)
	if err != nil {
		return err
	}
	metaByIEM := make(map[[2]string]*dbgen.ListSummariesRow, len(summaries))
	for j := range summaries {
		s := &summaries[j]
		if s.PriceUSD.Valid {
			s.PriceUSD.Float64 = math.Round(s.PriceUSD.Float64*100) / 100
		}
		metaByIEM[[2]string{s.BrandKey, s.IEMKey}] = s
	}
	type recordGroup struct {
		minVariant int64
		curves     [][]float32
	}
	grouped := make(map[iemRigKey]map[int64]*recordGroup)
	var keys []iemRigKey

	err = Each(ctx, db, dbgen.ListCurves, func(rows *sql.Rows) error {
		var k iemRigKey
		var record, variant int64
		var blob sql.RawBytes
		if err := rows.Scan(&k.brandKey, &k.iemKey, &record, &k.rigType, &variant, &blob); err != nil {
			return err
		}
		curve, ok := curves.DecodeCurve(blob)
		if !ok {
			return nil
		}
		k.rigType = curves.RigFor(k.rigType)
		byRecord := grouped[k]
		if byRecord == nil {
			byRecord = make(map[int64]*recordGroup)
			grouped[k] = byRecord
			keys = append(keys, k)
		}
		rg := byRecord[record]
		if rg == nil {
			rg = &recordGroup{minVariant: variant}
			byRecord[record] = rg
		}
		if variant == rg.minVariant {
			rg.curves = append(rg.curves, curve)
		}
		return nil
	})
	if err != nil {
		return err
	}

	slices.SortFunc(keys, func(a, b iemRigKey) int {
		return cmp.Or(cmp.Compare(a.rigType, b.rigType), cmp.Compare(a.brandKey, b.brandKey), cmp.Compare(a.iemKey, b.iemKey))
	})

	entries := make([]consensusEntry, 0, len(keys))
	byRig := map[string][]int{"711": {}, "5128": {}}

	for _, k := range keys {
		byRecord := grouped[k]
		sourceCurves := make([][]float32, 0, len(byRecord))
		var allCurves [][]float32

		for _, rg := range byRecord {
			if len(rg.curves) == 0 {
				continue
			}
			allCurves = append(allCurves, rg.curves...)
			mean := make([]float32, curves.GridSize)
			for _, c := range rg.curves {
				for g := 0; g < curves.GridSize; g++ {
					mean[g] += c[g]
				}
			}
			inv := 1.0 / float32(len(rg.curves))
			for g := 0; g < curves.GridSize; g++ {
				mean[g] *= inv
			}
			sourceCurves = append(sourceCurves, mean)
		}
		if len(sourceCurves) == 0 {
			continue
		}

		median := make([]float32, curves.GridSize)
		minCurve := make([]float32, curves.GridSize)
		maxCurve := make([]float32, curves.GridSize)
		p25Curve := make([]float32, curves.GridSize)
		p75Curve := make([]float32, curves.GridSize)

		colSources := make([]float32, len(sourceCurves))
		colAll := make([]float32, len(allCurves))

		for g := 0; g < curves.GridSize; g++ {
			for i, sc := range sourceCurves {
				colSources[i] = sc[g]
			}
			slices.Sort(colSources)
			median[g] = percentileSorted(colSources, 0.50)

			for i, ac := range allCurves {
				colAll[i] = ac[g]
			}
			slices.Sort(colAll)
			minCurve[g] = colAll[0]
			maxCurve[g] = colAll[len(colAll)-1]

			if len(colSources) >= 2 {
				p25Curve[g] = percentileSorted(colSources, 0.25)
				p75Curve[g] = percentileSorted(colSources, 0.75)
			} else {
				p25Curve[g] = percentileSorted(colAll, 0.25)
				p75Curve[g] = percentileSorted(colAll, 0.75)
			}
		}

		spreadDB := curves.Spread(minCurve, maxCurve)
		simVec := curves.SimilarityVector(median)
		idx := len(entries)
		entries = append(entries, consensusEntry{
			key:              k,
			sourceCount:      int64(len(sourceCurves)),
			measurementCount: int64(len(allCurves)),
			spreadDB:         spreadDB,
			curves:           [5][]float32{median, minCurve, maxCurve, p25Curve, p75Curve},
			simVector:        simVec,
		})
		byRig[k.rigType] = append(byRig[k.rigType], idx)
	}

	if err := q.ClearConsensus(ctx); err != nil {
		return err
	}
	if err := q.ClearSimilarities(ctx); err != nil {
		return err
	}
	insertConsensus, err := db.PrepareContext(ctx, dbgen.InsertConsensus)
	if err != nil {
		return err
	}
	defer insertConsensus.Close()
	for _, e := range entries {
		_, err = insertConsensus.ExecContext(ctx, e.key.brandKey, e.key.iemKey, e.key.rigType,
			e.sourceCount, e.measurementCount, e.spreadDB, curves.EncodeCurve(e.curves[0]),
			curves.EncodeCurve(e.curves[1]), curves.EncodeCurve(e.curves[2]), curves.EncodeCurve(e.curves[3]), curves.EncodeCurve(e.curves[4]))
		if err != nil {
			return err
		}
	}

	type neighbor struct {
		idx  int
		dist float32
	}
	insertSimilar, err := db.PrepareContext(ctx, dbgen.InsertSimilarity)
	if err != nil {
		return err
	}
	defer insertSimilar.Close()
	for _, indices := range byRig {
		n := len(indices)
		if n < 2 {
			continue
		}
		topNeighbors := make([][]neighbor, n)
		parallelFor(ctx, n, func(a int) {
			vecA := entries[indices[a]].simVector
			best := make([]neighbor, 0, maxSimilarIEMs+1)

			for b := 0; b < n; b++ {
				if a == b {
					continue
				}
				vecB := entries[indices[b]].simVector
				var sumSq float32
				for k := 0; k < len(vecA); k++ {
					d := vecA[k] - vecB[k]
					sumSq += d * d
				}
				if len(best) == maxSimilarIEMs && sumSq >= best[maxSimilarIEMs-1].dist {
					continue
				}
				pos := len(best)
				for pos > 0 && best[pos-1].dist > sumSq {
					pos--
				}
				best = slices.Insert(best, pos, neighbor{idx: indices[b], dist: sumSq})
				best = best[:min(len(best), maxSimilarIEMs)]
			}
			topNeighbors[a] = best
		})
		for a, neighbors := range topNeighbors {
			src := entries[indices[a]]
			for rank, nb := range neighbors {
				target := entries[nb.idx]
				meta := metaByIEM[[2]string{target.key.brandKey, target.key.iemKey}]
				distDB := math.Round(math.Sqrt(float64(nb.dist))*100) / 100
				_, err = insertSimilar.ExecContext(ctx, src.key.brandKey, src.key.iemKey, src.key.rigType, rank+1,
					target.key.brandKey, target.key.iemKey, meta.Brand, meta.Name, meta.SourceCount, meta.PriceUSD, distDB)
				if err != nil {
					return err
				}
			}
		}
	}
	return ctx.Err()
}

func percentileSorted(sorted []float32, p float64) float32 {
	if len(sorted) == 1 {
		return sorted[0]
	}
	pos := p * float64(len(sorted)-1)
	lo := int(math.Floor(pos))
	hi := int(math.Ceil(pos))
	if lo == hi {
		return sorted[lo]
	}
	frac := float32(pos - float64(lo))
	return sorted[lo] + frac*(sorted[hi]-sorted[lo])
}
