# Research record: AlphaEarth satellite embeddings
Agent: Spatial Technology. Researched 31 December 2026 from the developer's own pages. Not tested hands-on.

Official sources:
- S1 https://deepmind.google/blog/alphaearth-foundations-helps-map-our-planet-in-unprecedented-detail/ (30 July 2025)
- S2 https://developers.google.com/earth-engine/datasets/catalog/GOOGLE_SATELLITE_EMBEDDING_V1_ANNUAL (stored copy retrieved 15 October 2026)

| Claim | Label | Source |
|---|---|---|
| The dataset gives each 10 m pixel a 64-number summary of one year of observations | documented | S2 |
| It combines optical, radar and other Earth observation data | documented | S1, S2 |
| It is meant for clustering, classification and change detection | documented | S2 |
| Annual layers listed: 2017 to 2024 (check the catalog for newer years before publishing) | documented | S2 |
| Licence CC-BY 4.0; attribution to Google and Google DeepMind is required | documented | S2 |
| It was the most accurate in the developer's comparisons | developer's claim, not independent | S1 |

Limitations (S2): the 64 bands have no individual physical meaning; open ocean is not covered; some swath artifacts remain.
Unverified: accuracy for Tanzanian land cover. No independent test was done.
Alternatives to compare: ordinary Sentinel-2 bands and indices such as NDVI.
Video question it answers: how can one map land-cover change without processing raw satellite images?
