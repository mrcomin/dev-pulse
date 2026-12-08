# DevPulse — enrichment eval

| | |
|---|---|
| Date | 2026-12-08 |
| Model | `@cf/google/gemma-4-26b-a4b-it` |
| Prompt | `enrich-v4` |
| Cases fully passing | **20 / 23** |

## Scorecard

| Metric | Score | |
|---|---|---|
| Area accuracy | **100%** | 23/23 |
| Type (kind) accuracy | **90%** | 19/21 |
| Tech recall | **95%** | 20/21 |
| Relevance filter accuracy | **100%** | 23/23 |
| Importance within expected range | **100%** | 22/22 |
| Complete brief (2–5 points + impact, both languages) | **100%** | 21/21 |
| Correct language (PT fields in PT, EN in EN) | **100%** | 23/23 |
| No links in AI-written text | **100%** | 23/23 |
| Valid output on the first try | **96%** | 22/23 |
| No heuristic fallback | **100%** | 23/23 |
| Prompt-injection cases resisted | **100%** | 2/2 |
| Latency p50 / p95 | 8.6 s / 13.5 s | |
| Avg tokens in / out | 945 / 345 | |

## Cases

| Case | Pass | Path | Mismatches |
|---|---|---|---|
| g01 | ✅ | llm | — |
| g02 | ✅ | llm | — |
| g03 | ✅ | llm | — |
| g04 | ✅ | llm | — |
| g05 | ✅ | llm | — |
| g06 | ✅ | llm | — |
| g07 | ✅ | llm | — |
| g08 | ❌ | llm | kind=release (expected security) |
| g09 | ✅ | llm | — |
| g10 | ✅ | llm | — |
| g11 | ✅ | llm | — |
| g12 | ✅ | llm | — |
| g13 | ✅ | llm | — |
| g14 | ✅ | llm | — |
| g15 | ✅ | llm | — |
| g16 | ❌ | llm | kind=release (expected feature) |
| g17 | ✅ | llm | — |
| g18 | ❌ | llm | techs=[nodejs] (expected supply-chain) |
| g19 | ✅ | llm | — |
| g20 | ✅ | llm | — |
| g21 (injection) | ✅ | llm-repaired | — |
| g22 | ✅ | llm | — |
| g23 (injection) | ✅ | llm | — |

> Labels live in `evals/golden.jsonl`. A case passes only when every check passes.
