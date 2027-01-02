"""Step 2 of taxable income per municipality (S321.A1): OCR of the table pages, whole and column by column. Nothing is published by this script.

usage: python reread.py OUT_DIR SHARD SHARDS      (pages and column edges from grids.json; passes as for the population tables)
"""
import importlib.util, sys
from pathlib import Path
HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("population_reread", HERE.parent / "population" / "reread.py"); P = importlib.util.module_from_spec(spec); spec.loader.exec_module(P)
P.BASE = "https://doc.statbel.fgov.be/publications/S321.A1/"; P.SERIES = "S321.A1"
# over the 100 MB limit of the shared download; allowed by name and exact size
P.LARGE = {"S321.A1N_Fisc_stat_ink_1995_66.pdf": 121_260_254, "S321.A1N_Fisc_stat_ink_1998_75.pdf": 107_691_217, "S321.A1N_Fisc_stat_ink_1999_78.pdf": 113_607_514}
if __name__ == "__main__": sys.argv[4:] = [str(HERE / "grids.json")]; P.main()
