"""Second-hand vehicles, step 3: from a printed label to a make, and to one spelling of a car model over the volumes 2000, 2001 and 2002."""
import collections, re

# make: the printed beginnings that belong to it, where they differ from the make itself
ALIAS = {"Audi (Auto Union)": "AUTO UNION AUDI|AUDI|AUTO UNION", "AC": "AC COBRA|AC", "ACL Rodeo": "ACL RODEO|ACL", "Alfa Romeo": "ALFA ROMEO ALFA|ALFA ROMEO", "Honda": "HONDA HONDA|HONDA", "Autobianchi": "AUTOBIANCHI|AUTOB IANCHI", "BMW": "BMW", "Citroën": "CITROEN", "DAF": "DAF|DA", "DKW": "DKW|D.K.W|D.K.W.|OKW", "Massey Ferguson": "MASSEY FERGUSON|MASSEY", "Daihatsu": "DAIHATSU|DAIHUTSU",
         "Nissan (Datsun)": "NISSAN|DATSUN|DATSON", "De Tomaso": "DE TOMASO|DETOMASO", "De Soto": "DE SOTO", "Delaunay-Belleville": "DELAUNAY", "ERF": "E.R.F", "EvoBus Mercedes": "EVOBUS MERCEDES", "EvoBus Setra": "EVOBUS SETRA", "FN": "FN",
         "FSO": "FSO|FSOCARO", "Glas": "GLAS|GLASS", "GMC": "GMC", "GM Ranger": "GM RANGER|RANGER", "GM": "GM", "Güldner": "GULDNER", "Hanomag Henschel": "HANOMAG HENSCHEL|HANOMAG", "Hermann Lanz": "HERMANN", "Hillman": "HILLMAN|HILLMANN", "IFA": "IFA|ZWICKAU", "IMT": "IMT",
         "Innocenti": "INNOCENTI|INNONCENTI", "Iso Rivolta": "ISO RIVOLTA|ISO|1S0|1SO|IS0", "Jensen": "JENSEN|JENSON", "John Deere": "JOHN DEERE|JHON DEERE|JOHN", "Kia": "KIA", "La Buire": "LA BUIRE", "Lada (VAZ)": "LADA VAZ LADA|VAZ LADA|LADA LADA|LADA VAZ|LADA-VAZ|LADA|VAZ", "Land Rover": "LAND ROVER|LANDROVER", "MAN": "MAN",
         "Magirus Deutz": "MAGIRUS DEUTZ|MAGIRUS", "Matra": "MATRA|TALBOT MATRA", "Mercedes": "MERCEDES|MECEDES|MERCDES", "MG": "MG", "Mol": "MOL", "Moskvitch": "MOSKVITCH|MOSKV ITCH|MOSKOV ITCH|MOSKOVITCH|MOSKOV|MOSKV", "NSU": "NSU", "Nuffield": "NUFFIELD|NUFF IELD", "Oldsmobile": "OLDSMOBILE|OLOSMOBILE",
         "OM": "OM", "Peugeot": "PEUGEOT|PEUGOT", "Porsche": "PORSCHE|PORCHE", "Puch": "PUCH|PUGH", "Reo": "REO", "Röhr": "ROHR", "Rolls-Royce": "ROLLS ROYCE|ROLLS", "Schlüter": "SCHLUTER", "Seat": "SEAT|SEATTERRA", "Smart": "WEB SMART|WEB", "SsangYong": "SSANGYONG",
         "Subaru": "SUBARU|SUBARVEWAGON", "TVR": "TVR|TVR400|TVR430", "Van Clee": "VANCLEE", "Van Hool": "VANHOOL", "VF": "VF", "Volkswagen": "VOLKSWAGEN|VW", "VW-Porsche": "VW PORSCHE|VOLKSWAGEN PORSCHE", "Fiat": "FIAT", "Büssing": "BUSSING", "Same": "SAME", "AEC": "AEC", "AMC": "AMC",
         "Iveco": "IVECO", "Steyr": "STEYR", "Rover": "ROVER", "MAN VW": "MAN VW", "Facel Vega": "FACEL VEGA|FACEL", "BMW Isetta": "BMW ISETTA", "Case": "CASE", "Deutz-Fahr": "DEUTZ FAHR", "Deutz": "DEUTZ", "New Holland": "NEW HOLLAND"}
START = sorted(((p, m) for m, v in ALIAS.items() for p in v.split("|")), key=lambda q: -len(q[0]))
TWO = ("ALLIS CHALMERS", "ARMSTRONG SIDDELEY", "ASTON MARTIN", "DAVID BROWN")
key = lambda s: re.sub(r"[^A-Z0-9]", "", s)


# Statbel's code list folded some makes: the line "LAND ROVER" stands where Rover belongs (Land Rover is printed "LANDROVER"), "VALIANT" between
# Peugeot and Pontiac where Plymouth belongs, and "MEAN" of 2003 and 2004 where Maserati belongs; the numbers carry on from the years before
def make(label, year, table):
    """(make, printed beginning)"""
    s = label + " "
    if label == "LAND ROVER": return "Rover", label
    if label == "VALIANT" and (table == 3 or year > 2002): return "Plymouth", label
    if label == "MEAN" and table == 1 and year > 2002: return "Maserati", label
    for p in TWO:
        if s.startswith(p + " "): return p.title(), p
    for p, m in START:
        if s.startswith(p + " "): return m, p
    w = label.split()[0]; return w.title(), w


ALLOWED = "OQDILSZBG", "000115286"
shape = lambda s: key(s).translate(str.maketrans(*ALLOWED))  # letters and digits the scans do not tell apart


DIESEL = r"318|320|324|325|330|520|525|530|725|730|740"
SLIP = [(r"BMW MS", "BMW M5"), (r"BMW MI", "BMW M1"), (r"BMW ZI", "BMW Z1"), (r"BMW 28", "BMW Z8"), (rf"BMW ({DIESEL}) ?[0D]", r"BMW \1 D"), (r"BMW (\d{3}) ?[1I]", r"BMW \1 I"), (r"BMW (\d{3}) ?C[1I]", r"BMW \1 CI"),
        (r"BMW (\d{3}) ?CS[1I]", r"BMW \1 CSI"), (r"BMW (\d{3}) ?T[1I]{1,2}", r"BMW \1 TI"), (r"RENAULT R ?S", "RENAULT R 5"), (r"RENAULT R ?(\d+)( TS| G)?", r"RENAULT R \1\2"), (r"FORD XR 3[1I]", "FORD XR 3I"), (r"NISSAN 1[O0][O0] ?NX", "NISSAN 100 NX"),
        (r"NISSAN TERRANO (11|II)", "NISSAN TERRANO II"), (r"NISSAN ALTINA", "NISSAN ALTIMA"), (r"LEXUS [1I]S ?(\d{3})", r"LEXUS IS \1"), (r"LEXUS (GS|LS|RX|SC|ES) ?(\d{3})", r"LEXUS \1 \2"), (r"LOTUS ELISE 111[8S]", "LOTUS ELISE 111S"),
        (r"FIAT 110 ?[58S]?", "FIAT 110 S"), (r"HONDA CIVIC [S5][DO]R", "HONDA CIVIC 5DR"), (r"OLDSMOBILE CUTLAS", "OLDSMOBILE CUTLASS"), (r"MERCEDES CL[S5]?[S5][O0]{2}", "MERCEDES CL500"), (r"DAEWOO MUJSSO", "DAEWOO MUSSO"), (r"MERCEDES (108|110|208|210|250|307|310) ?[0D]", r"MERCEDES \1 D"), (r"TOYOTA (MR|NR2)", "TOYOTA MR2"), (r"PORSCHE BOXTER", "PORSCHE BOXSTER"), (r"(JAGUAR X-TYPE|JAGUAR S-TYPE) ?(\d)\.[O0]V6(.*)", r"\1 \2.0V6\3")]


def fix(s):
    """look-alike signs in names (S for 5, 0 for D, 1 for I) and two spellings of one model"""
    s = re.sub(r"\s+", " ", s).strip(" .-")
    for p, r in SLIP:
        if re.fullmatch(p, s): return re.sub(p, r, s)
    return s


def models(rows):
    """rows = [(year, page, label, spellings, cars)] of table 1 -> [(make, model)] in the same order; labels that differ only in look-alike signs are one model"""
    g = collections.defaultdict(collections.Counter); out = []
    for y, page, label, names, n in rows:
        m, p = make(label, y, 1); one = label
        if m == "Renault" and sum(bool(re.search(r"R ?9$", t)) for t in names) > 4: one = "RENAULT R 9"  # read as RS by some passes, like R 5
        if label == "MERCEDES 230" and y == 2000 and n > 100: one = "MERCEDES 230 E"  # two lines "230"; the volumes 2001 and 2002 print this one as 230 E
        if re.fullmatch(r"MERCEDES [S5]?430", label) and sum("S430" in key(t) for t in names) > 4: one = "MERCEDES S430"
        f = lambda t: fix(t)[len(p):].strip() if fix(t).startswith(p) else None
        k = (m, shape(f(one) or "")); g[k][f(one) or ""] += 3; out.append(k)
        for t in names:
            if f(t) and shape(f(t)) == k[1]: g[k][f(t)] += 1
    return [(k[0], g[k].most_common(1)[0][0]) for k in out]
