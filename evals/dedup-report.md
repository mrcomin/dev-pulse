# DevPulse — dedup eval

| | |
|---|---|
| Date | 2026-12-08 |
| Embedding model | `@cf/baai/bge-m3` |
| Pairs | 24 (12 same story, 12 different — mostly hard negatives) |

| Setting | Threshold | Precision | Recall | F1 | False merges | Missed merges |
|---|---|---|---|---|---|---|
| Configured (with version guard) | 0.71 | **100%** | **100%** | 1.00 | 0 | 0 |
| Best, with version guard | 0.71 | **100%** | **100%** | 1.00 | 0 | 0 |
| Best, similarity only | 0.74 | **86%** | **100%** | 0.92 | 2 | 0 |

Similarity ranges: same story 0.757–0.942,
different stories 0.529–0.773.

## Pairs

| Pair | Same story? | Similarity | Version conflict | Merged (configured) |
|---|---|---|---|---|
| d01 | yes | 0.875 | — | yes |
| d02 | yes | 0.890 | — | yes |
| d03 | yes | 0.890 | — | yes |
| d04 | yes | 0.806 | — | yes |
| d05 | yes | 0.757 | — | yes |
| d06 | yes | 0.762 | — | yes |
| d07 | yes | 0.896 | — | yes |
| d08 | yes | 0.930 | — | yes |
| d09 | yes | 0.880 | — | yes |
| d10 | yes | 0.942 | — | yes |
| d11 | yes | 0.887 | — | yes |
| d12 | yes | 0.920 | — | yes |
| n01 | no | 0.765 | yes | no |
| n02 | no | 0.658 | — | no |
| n03 | no | 0.725 | yes | no |
| n04 | no | 0.579 | — | no |
| n05 | no | 0.637 | — | no |
| n06 | no | 0.533 | — | no |
| n07 | no | 0.604 | — | no |
| n08 | no | 0.562 | — | no |
| n09 | no | 0.621 | yes | no |
| n10 | no | 0.773 | yes | no |
| n11 | no | 0.562 | yes | no |
| n12 | no | 0.529 | yes | no |

> Pairs live in `evals/dedup.jsonl`. When several thresholds tie on F1, the middle of that range is picked (largest margin on both sides).
