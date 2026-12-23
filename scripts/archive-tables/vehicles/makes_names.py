"""Controlled list of the makes printed in table 1, per country block. "Name=other spelling=..." gives further spellings."""
import difflib, functools
from makes_rows import norm

LIST = {
    "germany": "Adler|Audi|Barkas|Bautz|Bianchi|BMW|Borgward|Büssing|Deutz|DKW|Eicher|E.M.W. Wartburg|EvoBus Mercedes|EvoBus Setra|Fahr|Faun|Fendt|Ford=Ford Taunus=Ford allemande|Glas|Goliath|Güldner|Gutbrod|Hanomag|Hanomag Henschel|Hanomag Matador|Hansa|Henschel|Herman (Lanz)|Holder|Isard|Karmann|Kramer|Krupp|Krupp Südwerke|Lanz Buldog|Lloyd|Magirus|Magirus Deutz|Maico|M.A.N.|Mercedes|Messerschmitt|Moto Standard|Neckar|Neoplan|N.S.U.|Opel|Ostner|Porsche|Primus|Robur A.G.|Röhr|Schlüter|Setra|Smart=MCC Smart=Web Smart|Tempo|Trabant|Unimog|Vetter 608 Heck|Volkswagen|Zündapp",
    "east_germany": "Barkas|Famulus|E.M.W. Wartburg=Wartburg=E.M.W.|I.F.A. Zwickau=I.F.A.|Robur A.G.|Trabant|Moskvitch",
    "austria": "Steyr|Puch|Steyr Puch",
    "belgium": "Apal|Brossel|Brossel Bovy Pipe|Claeys|Eagle Bus & Car|Eoscoach|F.N.|Gillet Vertigo|G.M. Ranger|Imperia|Jonckheere|Mean|Miesse|Minerva|Mol|Ritter RC|Van Clee=Van Clee BK|Van Hool|VF 1100|VF 1500|New Holland",
    "france": "ACL Rodeo|Agria|Alpine|Berliet|Bonnet|Chausson|Citroën|Comète=Ford Comète|D.B.|Delahaye|Facel Vega|Fenwick|Ford|Ford Beaulieu|Ford Matford|Ford Régence|Ford Trianon|Ford Vedette|Ford Versailles|Hotchkiss|Matra Bagheera=Talbot Matra Bagheera|Latil|Matra|Matra Renault|Matra Sport|Panhard|Peugeot|Renault|Renault Dauphine|Renault Prairie|Renault Frégate|Renault Juvaquatre|Rosengart|Salmson|Saurer|Saviem|Simca|Someca|Somua|Sovam|Talbot|Talbot Matra|Unic|Vespa|Ligier",
    "italy": "Abarth|Alfa Romeo|Autobianchi|Bianchi|Bianchina|Carraro|Cast|De Tomaso=De Tomaso Mangusta|Ferrari|Fiat|Ghia|Innocenti|Isetta|Iso Rivolta|Iveco|Lamborghini|Lancia|Landini|Maserati|Moretti|O.M.|Same|Siata|Mean|Lambretta",
    "japan": "Cony|Nippon|Nippon Mixte|Daihatsu|Datsun=Nissan=Datsun Nissan=Nissan Datsun|Hino|Honda=Honda 600|Isuzu|Isuzu Bellel|Kawasaki|Kubota|Lexus|Mazda|Mitsubishi=Mitsubishi Lancer|P.M.C.|Prince Skyline|Subaru=Subaru 1300|Suzuki|Suzuki Fronte|Suzuki LJ 20 V|Toyota|Yamaha|Yanmar|Iseki",
    "united_kingdom": "A.C.|A.E.C.|Albion|Allard|Alvis|Armstrong Siddeley|Aston Martin|Atkinson|Austin|Austin Healey|Bedford|Bentley|Berkeley|Bristol|B.S.A.|Commer|Daimler|David Brown|E.R.F.|Ferguson|Foden|Ford=Ford anglaise|Ford Popular|Ford Prefect|Ford Anglia|Ford Consul|Ford Escort|Ford Thames|Ford Zephyr Six|Ford Zodiac|Mac Cormick|Monarch|Sentinel|Sussex|Swallow Doretti|Van den Plas=Van den Plas Princess 4 LR|Fordson|Guy|Healey|Hillman|Humber|Jaguar|Jensen|Karrier|Karrier Bantam|Lagonda|Land Rover|Leyland|Lotus|Lotus Eleven|Lotus Elan|Marcos|Marcos Montana|Massey Ferguson|Massey Harris|Metropolitan|M.G.|M.G. RV8|Morgan|Morris|Nuffield|Panther Kallista|Princess=Princess 1800|Reliant Scimitar|Riley|Rolls-Royce|Rover|Rover Mini|Scammell|Seddon|Singer|Standard|Sunbeam|Talbot|Talbot Avenger|Thames|Thornycroft|Triumph|Trojan|Turner=Tumer|T.V.R.|Vauxhall|Wolseley|Total British Leyland=British Leyland=Leyland dont=Leyland waarvan",
    "netherlands": "Bova|D.A.F.|Hogra|Volvo=Volvo 66|Kromhout|Verheul|Spyker",
    "spain": "Ebro|Pegaso|Seat|Barreiros",
    "sweden": "Saab|Scania|Scania Vabis|Volvo|Bolinder Munktell",
    "czechoslovakia": "Skoda|Tatraplan=Tatra|Zetor|Praga|Aero",
    "czech_republic": "Skoda|Tatraplan=Tatra|Zetor",
    "ussr": "Bielarus|Lada|Moskvitch=Moskvitch Weekend|Moskvitch Scaldia|Vaz Lada|Volga|Yalta=Yalta 850|Zaporojetz 966|Pobieda",
    "russia": "Bielarus|Lada Vaz|Moskvitch|Vaz Lada|Volga",
    "usa": "Cummins|Allis Chalmers|Autocar|Buick|Cadillac|Case|Case IH=Case I.H.=Case IT|Caterpillar|Chevrolet|Chrysler|Clark|De Soto|Diamond|Dodge|E.R.F.|Fargo|Federal|Ford=Ford américaine|Ford Jeep|Ford Thunderbird|Ford Victoria|Ford Lincoln|Ford Mercury|Ford HD|Frazer Kaiser|G.M.C.|Hudson|Imperial|International|Jeep|Jeep Wagoneer|Jeep GJ5=Jeep GJS=Jeep GJ6|John Deere|Kenworth|Lark|Lincoln|Mack|Mac Cormick|Mercury|Mercury Cougar|Nash|O.D.G.|New Holland|Oldsmobile|Packard|Plymouth|Pontiac|Rambler|Reo|Shelby|Studebaker|Valiant|White|Willys Jeep|Willys Overland|Minneapolis Moline|Oliver|Corvair|Hummer",
    "poland": "Fiat|Fiat FSM 126|Fiat Polski 125 P=Fiat Polski=125 P|FSO=FSO Polonez|Nysa|Ursus|Zuk|Warszawa|Sabra",
    "yugoslavia": "I.M.T.|Yugo|Zastava", "serbia": "Yugo|Zastava", "romania": "Aro|Dacia=Dacia 1300", "south_korea": "Daewoo|Hyundai=Hyundai Pony|Kia|SsangYong", "malaysia": "Proton 413",
    "israel": "Sabra", "switzerland": "Saurer|Bucher|Hürlimann|F.B.W.|Berna|Vevey|Bührer", "denmark": "Bukh", "canada": "Massey Harris", "norway": "", "hungary": "", "india": "", "finland": "",
}
OTHER = ("autres marques", "andere merken", "autres marques andere merken", "autres", "andere", "andere marken", "autres marques andere")
NAMES = {c: {norm(a).replace(" ", ""): x.split("=")[0] for x in v.split("|") if x for a in x.split("=")} for c, v in LIST.items()}


@functools.lru_cache(None)
def match(where, label):
    """(make, likeness) of a printed label within its country"""
    q = norm(label).replace(" ", "")
    if not q: return None, 0
    known = {**NAMES.get(where, {}), **{o.replace(" ", ""): "Other makes" for o in OTHER}}
    if q in known: return known[q], 1.0
    s = sorted(((difflib.SequenceMatcher(None, k, q).ratio(), n) for k, n in known.items()), reverse=True)
    if s[0][0] < .62: return None, s[0][0]
    rival = next((v for v, n in s[1:] if n != s[0][1]), 0)
    return (s[0][1], s[0][0]) if s[0][0] - rival > .04 else (None, s[0][0])


def best(where, names):
    """make of a row from its spellings in all passes"""
    v = {}
    for t in names:
        n, r = match(where, norm(t))
        if n: v[n] = v.get(n, 0) + r ** 3
    return max(v, key=v.get) if v else None


def which(rows, year=1970):
    """country of a block whose heading was not read, from its makes: rows = lists of spellings"""
    s = {c: sum(max((match(c, norm(t))[1] if match(c, norm(t))[0] not in (None, "Other makes") else 0 for t in ns), default=0) ** 4 for ns in rows) - .02 * len(NAMES[c]) ** .5 for c in LIST}
    for old, new in (("czechoslovakia", "czech_republic"), ("ussr", "russia"), ("yugoslavia", "serbia")): s.pop(new if year < 1995 else old)  # same makes, never in one volume
    if year > 1990: s.pop("east_germany")
    c = max(s, key=s.get); r = sorted(s.values())[-2]
    return c if s[c] >= .8 * max(1, .5 * len(rows)) and s[c] > r + .15 else None
