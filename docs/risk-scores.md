# Project Risk Scores

Calculated from four weighted pillars using `backend/src/services/projectRiskScoring.ts`.
Higher score = riskier. Weights: Methodology 30%, Verifier Reputation 25%, Farmer Track Record 25%, Regional Stability 20%.

## Summary

| Rank | Project | Risk Score | Rating | Verifier Rep | Methodology | Regional Stability | Farmer Track Record |
|------|---------|-----------|--------|-------------|-------------|-------------------|---------------------|
| 1 | Kenya Highlands Agroforestry (proj-001) | 9.2 / 100 | Low | 98.4 | 100.0 | 60.4 | 96.3 |
| 2 | Vietnam Mangrove Coast (proj-004) | 21.4 / 100 | Low | 86.0 | 87.0 | 51.9 | 82.3 |
| 3 | Amazon Riparian Restoration (proj-002) | 29.3 / 100 | Low | 77.0 | 83.5 | 43.8 | 70.4 |
| 4 | Sahel Great Green Wall Plots (proj-003) | 73.7 / 100 | High | 0.4 | 50.0 | 16.8 | 31.3 |

---

## proj-001 — Kenya Highlands Agroforestry

**Risk Score: 9.2 / 100 — Low**

| Pillar | Score | Weight | Key Factors |
|--------|-------|--------|-------------|
| Verifier Reputation | 98.4 | 25% | Accredited by ISO 14065, ANAB, UNFCCC DOE; 420 verifications; 0.4% reversal rate |
| Methodology Strength | 100.0 | 30% | Gold Standard; 50-year permanence; 20% buffer pool; third-party monitoring; additionality and leakage assessed |
| Regional Stability | 60.4 | 20% | Central Highlands, Kenya — moderate political stability (WGI –0.3) is the only drag |
| Farmer Track Record | 96.3 | 25% | 22 years farming; 6 projects completed; 91% tree survival; 98% delivery ratio; zero incidents |

---

## proj-004 — Vietnam Mangrove Coast

**Risk Score: 21.4 / 100 — Low**

| Pillar | Score | Weight | Key Factors |
|--------|-------|--------|-------------|
| Verifier Reputation | 86.0 | 25% | Bureau Veritas; ISO 14065, UNFCCC DOE; 14 years active; 260 verifications; 1% reversal rate |
| Methodology Strength | 87.0 | 30% | Verra VCS; 30-year permanence; 12% buffer pool; third-party monitoring; additionality and leakage assessed |
| Regional Stability | 51.9 | 20% | High climate hazard (flooding, typhoons) in Mekong Delta pulls score down |
| Farmer Track Record | 82.3 | 25% | 12 years farming; 3 projects completed; 84% tree survival; 93% delivery ratio |

---

## proj-002 — Amazon Riparian Restoration

**Risk Score: 29.3 / 100 — Low**

| Pillar | Score | Weight | Key Factors |
|--------|-------|--------|-------------|
| Verifier Reputation | 77.0 | 25% | Aenor; ISO 14065, UNFCCC DOE; 1 upheld dispute; 1.5% reversal rate |
| Methodology Strength | 83.5 | 30% | Verra VCS; 40-year permanence; leakage not assessed (–10 pts) |
| Regional Stability | 43.8 | 20% | High climate hazard in Pará; insecure land tenure (0.45) |
| Farmer Track Record | 70.4 | 25% | 8 years farming; 2 projects completed; 78% tree survival; 88% delivery ratio (below 90% threshold) |

---

## proj-003 — Sahel Great Green Wall Plots

**Risk Score: 73.7 / 100 — High**

| Pillar | Score | Weight | Key Factors |
|--------|-------|--------|-------------|
| Verifier Reputation | 0.4 | 25% | No recognised accreditation; 1 year active; 6% reversal rate; 2 upheld disputes |
| Methodology Strength | 50.0 | 30% | Plan Vivo; only 15-year permanence; 5% buffer pool; no third-party monitoring; leakage not assessed |
| Regional Stability | 16.8 | 20% | Severe political instability in Niger (WGI –2.0); 85% climate hazard; insecure land tenure (0.3) |
| Farmer Track Record | 31.3 | 25% | First project on platform; 55% tree survival; 60% delivery ratio; 1 compliance incident |

### Highest-impact remediation for proj-003

Replacing the local auditor with an accredited verifier (e.g. one holding ISO 14065) would have the largest single effect on the score. The verifier pillar alone accounts for 25% of the overall score and currently contributes near zero.
