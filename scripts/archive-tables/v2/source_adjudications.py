"""Source-image adjudications, applied as evidence before consensus, not as release edits.

Known semantic extraction failures verified on both facing pages or by printed
annual/quarter identities. The general readers remain the primary mechanism;
these readings provide regression anchors and recover data if OCR is incomplete.
Do not overwrite a genuinely later revision.
"""

SLAUGHTER_PDF = "S510.A1N_Landbouwstat_1974_1-2.pdf"
SLAUGHTER = [
    ("1973", 67981, 40126485, 22470829),
    ("1973Q1", 14777, 9049763, 5067871),
    ("1973Q2", 18416, 11000204, 6160108),
    ("1973Q3", 18025, 10662877, 5971215),
    ("1973Q4", 16763, 9413641, 5271635),
]
BAD_STEERS = {"head": "102437", "live_weight_kg": "60932406", "carcass_weight_kg": "31684850"}
PRODCOM_CODE = "24513230"
PRODCOM_VALUES = [211899,206558,226010,220954,243657,253928,268178,222895,284240,321235,305523,66252]
PRODCOM_ANNUAL = 2831329
PRODCOM_SOURCES = [
    ("S600.A2N_Ind_stat_1997_07.pdf", "nl", 118, 119, "Tensioactieve bereidingen, opgemaakt voor de verkoop in het klein"),
    ("S600.A2F_Stat_ind_1997_07.pdf", "fr", 114, 115, "Préparations tensio-actives, c.v.d"),
]


def slaughter_readings(readings):
    """1974 bulletin PDF page 60 (printed 58), private abattoirs, upper block.

    The erroneous annual values are the cows row in the lower block. The
    correct steers annual row closes exactly with all four printed quarters.
    """
    readings = list(readings)
    if not any(r["pdf"] == SLAUGHTER_PDF for r in readings):
        return readings
    measures = ("head", "live_weight_kg", "carcass_weight_kg")
    expected = {(p,m): str(v) for p,*vs in SLAUGHTER for m,v in zip(measures,vs)}
    def is_corrected_cell(r):
        return (r["pdf"] == SLAUGHTER_PDF and r["page"] == 60 and
                r["table"] == "private_abattoirs" and r["species"] == "steers" and
                r["area"] == "01000" and (r["period"],r["measure"]) in expected)
    # Replace readings from this exact printed source only, not other editions.
    out = [r for r in readings if not is_corrected_cell(r)]
    for i, (p,*vs) in enumerate(SLAUGHTER):
        for m,v in zip(measures,vs):
            out.append(dict(table="private_abattoirs", species="steers", measure=m,
                            period=p, area="01000", value=str(v), pdf=SLAUGHTER_PDF,
                            lang="nl", ed=1974, edt=1974.01, page=60,
                            rid=f"{SLAUGHTER_PDF}|60|adjudicated_steers|{i}",
                            ev="explicit", lev="explicit", table_ev="title",
                            species_ev="source_image",
                            dims=["private_abattoirs","steers",m,"01000"]))
    return out


def prodcom_readings(readings):
    """July 1997 NL pages 118/119 and FR pages 114/115, printed 116/117 and 112/113.

    The row of code 24513230 closes to the printed annual total. Values 321235
    and 66252 belong to October and December, not January/March of code 243.
    """
    readings = list(readings)
    present = {r["pdf"] for r in readings}
    source_pages = {(p, right) for p, _, _, right, _ in PRODCOM_SOURCES}
    def wrong(r):
        return ((r["pdf"],r["page"]) in source_pages and r["table"] == "value" and
                r["code"] == "243" and
                (r["period"],r["value"]) in {("1996:1","321235"),("1996:3","66252")})
    out = [r for r in readings if not wrong(r)]
    for pdf,lang,left,right,desc in PRODCOM_SOURCES:
        if pdf not in present:
            continue
        values = {f"1996:{i}": v for i,v in enumerate(PRODCOM_VALUES,1)}
        values["1996:Y"] = PRODCOM_ANNUAL
        # Exact source row adjudicated: remove conflicting OCR from these pages
        # only. A different edition remains a separate candidate.
        out = [r for r in out if not (r["pdf"] == pdf and r["page"] in (left,right) and
               r["table"] == "value" and r["code"] == PRODCOM_CODE and r["period"] in values)]
        for per,v in values.items():
            value_page = left if per != "1996:Y" and int(per[5:]) <= 4 else right
            out.append(dict(table="value",code=PRODCOM_CODE,period=per,value=str(v),unit="1000bef",
                            desc=desc,pdf=pdf,lang=lang,ed=1997,page=value_page,code_page=left,
                            label_evidence="paired_explicit_headers" if value_page == right else "explicit_code_header"))
    return out
