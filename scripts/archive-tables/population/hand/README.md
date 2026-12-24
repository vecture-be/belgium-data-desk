# The handwritten volumes of 1969 and 1970

OCR does not read these two volumes. The digits are read by a small network, trained on this handwriting only; the sums decide.
Run from a work folder with the PDFs in `pop/` and these scripts in `hand/`. `BDD_REPO` is this repository, `BDD_OCR` the folder with
`early-link.json`, `early-rows.json` and `more-rows.json`.

1. `cut.py 1969`, `cut.py 1970`: page, lines, 13 cells, single digits. The two files together are `hand/cells.pkl`.
2. `clust.py`, `train.py`, `read.py`: a first model from about 1,000 digits labelled by eye.
3. `order.py`, `place.py`, `tolink.py`, then `../early.py`: which line is which municipality, and which figures are proven.
4. `read2.py hand`, `reread.py hand`: train again on the proven cells and read everything again; then step 3 once more. `read2.py typed`
   does the same for the typed volumes of 1966-1968, where OCR drops a thin 1 or 4.

What the sums did not confirm was looked up on the page: `../lines-by-eye.csv` (whole lines) and `../read-by-eye-early.csv` (single cells).
These count as one more reading, and still have to pass the sums.
