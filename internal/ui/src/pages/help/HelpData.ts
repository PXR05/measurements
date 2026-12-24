export interface HelpEntry {
  id: string;
  category: "Measurement basics" | "Analytics" | "EQ" | "Catalog and data";
  title: string;
  body: string;
}

export const FAQ_ENTRIES: HelpEntry[] = [
  {
    id: "what-is-fr",
    category: "Measurement basics",
    title: "What is frequency response?",
    body: "Frequency response plots sound pressure level (dB) across audible frequencies (20 Hz to 20 kHz). It describes tonal balance, not detail retrieval or spatial staging.",
  },
  {
    id: "what-is-iem",
    category: "Measurement basics",
    title: "What is an IEM?",
    body: "An in-ear monitor sits inside the ear canal and seals against the ear, delivering audio directly to the eardrum.",
  },
  {
    id: "hz-and-db",
    category: "Measurement basics",
    title: "What do Hz and dB mean?",
    body: "Hz (Hertz) is cycles per second (pitch: 20 Hz is deep sub-bass, 20 kHz is high treble). dB (decibels) is a logarithmic ratio of relative loudness.",
  },
  {
    id: "rigs-711-5128",
    category: "Measurement basics",
    title: "What is the difference between 711 and B&K 5128?",
    body: "IEC 60318-4 (711) couplers and Brüel & Kjær Type 5128 head-and-torso simulators have different acoustic impedance and pinna/canal geometry. Curves from the two rigs are not directly interchangeable without rig-specific references.",
  },
  {
    id: "recording-differences",
    category: "Measurement basics",
    title: "Why can two recordings of the same model differ?",
    body: "Ear tip selection, insertion depth, unit-to-unit manufacturing variance, coupler calibration, and tuning switches or nozzles can all shift the measured curve - especially above 4 kHz.",
  },
  {
    id: "hf-reliability",
    category: "Measurement basics",
    title: "Why are high-frequency measurements less reliable?",
    body: "Above roughly 4–6 kHz, ear canal resonance peaks shift sharply with insertion depth and coupler geometry. Automatic EQ and similarity metrics down-weight this region to avoid chasing measurement artifacts.",
  },
  {
    id: "missing-prices",
    category: "Catalog and data",
    title: "Why are some prices missing or models unmeasured?",
    body: "Some source catalogs omit MSRP or use non-USD currencies without conversion. Unmeasured entries appear when a model is listed in a phone book without a usable numeric frequency-response file.",
  },
  {
    id: "snapshots",
    category: "Catalog and data",
    title: "What is a snapshot?",
    body: "Each completed import publishes an immutable SQLite snapshot file (.v1, .v2, ...). The live server serves the active snapshot while background imports write to a separate working database.",
  },
  {
    id: "duplicates",
    category: "Catalog and data",
    title: "How are duplicate models handled?",
    body: "Brand and model names are normalized into keys so multiple sources measuring the same IEM aggregate into one catalog entry. Administrators can merge, rename, or exclude entries via Curation.",
  },
  {
    id: "negative-preamp",
    category: "EQ",
    title: "Why is negative preamp recommended?",
    body: "Any positive EQ boost increases signal level in that band. Applying negative preamp equal to the peak combined boost reduces digital clipping risk before export.",
  },
  {
    id: "limit-hf-eq",
    category: "EQ",
    title: "Why should high-frequency correction be limited?",
    body: "Narrow peaks and dips above 8 kHz are frequently coupler insertion artifacts rather than actual flaws in the IEM. Applying sharp boosts there can make treble harsh and inconsistent.",
  },
  {
    id: "apply-eq",
    category: "EQ",
    title: "How do I export and apply an EQ preset?",
    body: "Click Export Equalizer APO to download a .txt file compatible with Equalizer APO (Windows) and Peace GUI. You can also export versioned JSON presets for backup or sharing.",
  },
];

export const GLOSSARY_ENTRIES: HelpEntry[] = [
  {
    id: "normalization",
    category: "Measurement basics",
    title: "Normalization",
    body: "Subtracting a curve’s mean level in a reference band (default 500–1000 Hz) so all curves align vertically for shape comparison.",
  },
  {
    id: "smoothing",
    category: "Measurement basics",
    title: "Smoothing",
    body: "Averaging neighboring frequency bins within a fractional octave window (e.g., 1/3 or 1/6 octave) to reduce narrow visual noise.",
  },
  {
    id: "consensus-curve",
    category: "Measurement basics",
    title: "Consensus curve",
    body: "The point-by-point median across normalized recordings of the same model on the same measurement rig.",
  },
  {
    id: "measurement-spread",
    category: "Analytics",
    title: "Measurement spread",
    body: "A summary (in dB) of how much repeated normalized recordings of the same model diverge from one another on a rig.",
  },
  {
    id: "measurement-confidence",
    category: "Analytics",
    title: "Measurement confidence",
    body: "Evidence tier based on source count and recording spread: Strong requires 3+ source records and spread ≤ 1.5 dB; High variation flags spread > 3 dB.",
  },
  {
    id: "source-agreement",
    category: "Analytics",
    title: "Source agreement",
    body: "Mean band-by-band offset between one source and all other sources across models they both measured on the same rig.",
  },
  {
    id: "channel-imbalance",
    category: "Analytics",
    title: "Channel imbalance",
    body: "RMS difference through 8 kHz between normalized left and right recordings for the same variant and sample. Measures shape difference, not overall sensitivity.",
  },
  {
    id: "rms-error",
    category: "EQ",
    title: "RMS error",
    body: "Root-mean-square deviation in dB between a measured response and a target curve across the selected frequency window.",
  },
  {
    id: "tuning-distance",
    category: "Analytics",
    title: "Tuning distance",
    body: "Weighted standard deviation of the difference between two curves (weight 1.0 up to 6 kHz, 0.4 from 6–10 kHz, excluded above 10 kHz). Ignores overall volume offset.",
  },
  {
    id: "outlier",
    category: "Analytics",
    title: "Outlier",
    body: "A model with a large six-band RMS distance from its rig’s catalog median.",
  },
  {
    id: "pca",
    category: "Analytics",
    title: "PCA (Principal Component Analysis)",
    body: "Linear projection reducing six frequency bands into two orthogonal axes (PC1, PC2) that capture the largest share of variance across the catalog.",
  },
  {
    id: "clustering",
    category: "Analytics",
    title: "Clustering (k-means)",
    body: "Groups models into k tuning families by iteratively assigning each model to the nearest six-band cluster centroid.",
  },
  {
    id: "brand-fingerprint",
    category: "Analytics",
    title: "Brand fingerprint",
    body: "Mean difference across all six frequency bands between a brand’s measured models and the rig’s catalog median.",
  },
  {
    id: "rig-correlation",
    category: "Analytics",
    title: "Rig correlation",
    body: "Pearson correlation coefficient (r) between 711 and B&K 5128 band levels for models measured on both rigs.",
  },
  {
    id: "parametric-eq",
    category: "EQ",
    title: "Parametric EQ",
    body: "An equalizer where each filter’s type (peaking, low shelf, high shelf), frequency (Hz), gain (dB), and bandwidth (Q) can be adjusted independently.",
  },
  {
    id: "q-factor",
    category: "EQ",
    title: "Q factor",
    body: "Controls filter width. Lower Q affects a broad frequency span; higher Q targets a narrow peak or dip.",
  },
  {
    id: "preamp",
    category: "EQ",
    title: "Preamp",
    body: "Overall gain offset applied before filters. Set negatively to compensate for the combined peak boost of active EQ bands.",
  },
];
