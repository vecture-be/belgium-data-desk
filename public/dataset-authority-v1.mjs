// Authoritative sources for common Belgian data needs: which hand-reviewed record a Belgian data professional would point to first, and why.
// Search pins these above keyword matches when every "when" group is matched by a different query word. Words are lower-case and
// accent-free; a query word matches a listed word exactly or, from 5 letters, as a prefix either way ("ongeval" ~ "ongevallen").
// Keep entries factual and about the source (who publishes it, what it is the reference for); caveats name the traps people fall into.
// Every id must exist in the built catalogue (explicitly reviewed authoritative mapping) (scripts/test-mcp.mjs checks this against the built index).

import { ELIA_SOLAR_CURRENT, lifecycleSearchIntent } from "./dataset-lifecycle-v1.mjs";

export const AUTHORITY_VERSION="1";

export const AUTHORITIES=[
  {
    need:"municipal residential property sale prices",
    when:[["municipalpropertypriceintent"]],
    completeTerms:true,
    ids:["national:NodeID1675"],
    suppressRelatedTool:true,
    why:"Statbel publishes transaction counts and median and quartile residential sale prices from registered deeds, including municipalities.",
    caveat:"The catalogue declaration and the reviewed statistical snapshot have separate reporting periods. For a numerical answer use real_estate_prices with the requested municipality and annual reference year; check its actual coverage. These are nominal resale prices, not rents, asking prices, property valuations, price indices, or prices per square metre."
  },
  {
    need:"Flemish geological 3D model (G3Dv3.1)",
    when:[["geologicalmodelintent"]],
    completeTerms:true,
    ids:["harvest:dov:series:g3dv3_1"],
    suppressRelatedTool:true,
    why:"DOV identifies G3Dv3.1 as the updated regional geological model released in 2021, superseding G3Dv3.",
    caveat:"This is the regional G3D model series, not the hydrogeological H3D series or a guarantee that every local geological unit uses the newest dedicated refinement. Source: https://www.dov.vlaanderen.be/page/thema-geologie-2021"
  },
  {
    need:"Flemish hydrogeological 3D model (H3Dv2.1)",
    when:[["hydrogeologicalmodelintent"]],
    completeTerms:true,
    ids:["harvest:dov:series:h3dv2_1"],
    suppressRelatedTool:true,
    why:"DOV identifies H3Dv2.1 as the updated regional hydrogeological model released in 2021, superseding H3Dv2.",
    caveat:"This is the regional H3D series, not the geological G3D series or a guarantee of current local aquifer refinements. Source: https://www.dov.vlaanderen.be/page/thema-geologie-2021"
  },
  {
    need:"business bankruptcy statistics",
    when:[["bankrupt","bankruptcy","bankruptcies","faillissement","faillissementen","faillite","faillites","faillissements","konkurse"],["nace","sector","sectors","sectoren","secteur","secteurs","industry","industries","gemeente","gemeenten","commune","communes","municipality","municipalities","monthly","maandelijks","mensuel","mensuelle","statistics","statistiek","statistieken","statistiques"]],
    unless:["weekly","week","wekelijks","hebdomadaire","hebdomadaires","procedure","rechtbank","tribunal","court"],
    ids:["national:NodeID4027"],
    why:"Statbel publishes monthly bankruptcy statistics by NACE, including geographical breakdowns; the current extract uses the new municipality codes.",
    caveat:"Bankruptcy counts are not counts of all business closures or active enterprises, and are not bankruptcy rates. Check the reference period, municipality boundaries and the NACE classification before comparing."
  },
  {
    need:"bankruptcy rate (denominator required)",
    when:[["bankrupt","bankruptcy","bankruptcies","faillissement","faillissementen","faillite","faillites","faillissements","konkurse"],["rate","rates","taux","graad","percentage","percent","percentages","ratio"]],
    unless:["weekly","week","wekelijks","hebdomadaire","hebdomadaires","procedure","rechtbank","tribunal","court"],
    ids:["national:NodeID4027"],
    sourceRole:"numerator",
    suppressRelatedTool:true,
    why:"Statbel's bankruptcy series provides the numerator, not a bankruptcy rate. No compatible denominator has been reviewed for this query.",
    caveat:"A bankruptcy rate needs an explicitly defined population at risk and reference period. Counts of active KBO entities, establishments and VAT-registered enterprises are different populations. Do not divide by inhabitants or use the VAT stock without verifying the same enterprise population, reference date, geography and NACE vintage. A year-on-year change in bankruptcy counts is also a different rate.",
    relatedSource:{title:"Statbel annual VAT-registered enterprises",url:"https://statbel.fgov.be/en/themes/enterprises/vat-registered-businesses/vat-registered-enterprises",role:"candidate denominator only; compatibility not established"}
  },
  {
    need:"municipal population density",
    when:[["population","bevolking","inwoners","habitants","inhabitants"],["density","densite","dichtheid"]],
    unless:["sector","sectors","sectoren","secteur","secteurs","grid","raster","pixel","pixels"],
    ids:["curated:statbel-population-density-municipality"],
    suppressRelatedTool:true,
    why:"Statbel publishes inhabitants per square kilometre in its municipality population density workbook; the November 2026 release links the 1992–2026 series.",
    caveat:"The workbook coverage is publisher-declared, not independently verified row coverage. This is not a population count, not a statistical-sector table, and not directly comparable over municipal mergers without matching boundaries. The population-count tool does not calculate density."
  },
  {
    need:"French Community school directory",
    when:[["schooldirectoryfrench"]],
    completeTerms:true,
    ids:["harvest:open-data-wallonie-bruxelles:fwb-age-fichier-signaletique-des-etablissements-d-enseignement-de-la-federation-"],
    suppressRelatedTool:true,
    why:"The Fédération Wallonie-Bruxelles publishes the FASE registry of recognised establishments and their sites.",
    caveat:"French Community coverage, including French-language schools in Brussels; not every school in Wallonia (the German-speaking Community maintains a separate education system). Filter the requested geography and level in the source. Site rows are not distinct establishments. Check the directory edition."
  },
  {
    need:"Flemish Community school directory",
    when:[["schooldirectoryflemish"]],
    completeTerms:true,
    ids:["curated:onderwijs-instellingen-v2","curated:onderwijs-locations-v1"],
    suppressRelatedTool:true,
    why:"The Flemish education department publishes recognised institutions and their sites in separate official APIs.",
    caveat:"Flemish Community coverage includes Dutch-language education in Brussels; not a nationwide directory. Filter education level and geography, and distinguish establishment identity from site identity."
  },
  {
    need:"school directories by education community",
    when:[["schooldirectorymixed"]],
    completeTerms:true,
    ids:["harvest:open-data-wallonie-bruxelles:fwb-age-fichier-signaletique-des-etablissements-d-enseignement-de-la-federation-","curated:onderwijs-instellingen-v2","curated:onderwijs-locations-v1"],
    suppressRelatedTool:true,
    why:"Belgian education directories are organised by language community. These official registries cover the French and Flemish systems and their Brussels schools.",
    caveat:"The returned sources are complementary, not a complete national or Brussels register. The German-speaking Community maintains a separate directory at https://ostbelgienbildung.be/ (not indexed here). Filter by geography and school level, and deduplicate establishments separately from sites."
  },
  {
    need:"French Community school establishment and site directory (FASE)",
    when:[["fase"],["school","schools","ecole","ecoles","enseignement","education","etablissement","etablissements","annuaire","directory","scholen","onderwijs"]],
    unless:["eter","correspondance","equivalence","universite","universities","superieur"],
    ids:["harvest:open-data-wallonie-bruxelles:fwb-age-fichier-signaletique-des-etablissements-d-enseignement-de-la-federation-"],
    why:"The Fédération Wallonie-Bruxelles publishes the FASE directory of geolocated school sites (implantations scolaires).",
    caveat:"A school establishment can have several sites, so site rows are not necessarily distinct schools. Check the directory's reference year."
  },
  {
    need:"municipal administrative disposable income statistics",
    when:[["disposable","disponible","beschikbaar","beschikbare"],["income","incomes","inkomen","inkomens","revenu","revenus"]],
    unlessExact:["salary","salaries","gross","bruto","brut","taxable","imposable","belastbaar","silc","forecast","projection","forecasting"],
    ids:["curated:statbel-administrative-disposable-income-municipality"],
    suppressRelatedTool:true,
    why:"Statbel DataLab publishes administrative equivalised disposable income by municipality, including municipal medians; the official open-data page declares 2015–2024.",
    caveat:"This is a distinct administrative measure, not generic disposable income or fiscal income. Upper-geography administrative poverty figures are benchmarks, not official SILC poverty rates. The actual row and distribution contents have not been independently verified."
  },
  {
    need:"income by municipality",
    when:[["income","incomes","inkomen","inkomens","revenu","revenus","einkommen"],["municipality","municipalities","gemeente","gemeenten","commune","communes","gemeinde"]],
    unless:["disposable","disponible","beschikbaar","beschikbare","farm","farms","landbouw","agricole","agriculture","integration","leefloon","leeflonen","rate","rates","tarief","aanslagvoet","taux","surcharge","aanvullende","additionnelle","additionnels","wallonie","wallonia","walstat","budget","begroting","finances","debt","dette"],
    ids:["curated:statbel-fiscal-income-municipality"],
    why:"Statbel publishes the official personal income statistics by municipality of residence, from tax returns.",
    caveat:"This is taxable income from tax returns, not disposable income; the income year is one year before the assessment year. belgian_statistics gives the average per inhabitant and the median per return directly."
  },
  {
    need:"personal taxable income statistics",
    when:[["fiscal","fiscale","fiscaux","tax","taxable","belasting","belastbaar","imposable","impot"],["income","incomes","inkomen","inkomens","revenu","revenus","einkommen"]],
    unless:["cadastre","kadaster","cadastral","parcel","perceel","percelen","parcelles","vennootschap","corporate"],
    ids:["curated:statbel-fiscal-income-municipality"],
    why:"Statbel publishes the official personal income-tax statistics by municipality of residence.",
    caveat:"The 2024 income year was published on 19 November 2026; this is taxable income, not disposable income or the assessment year."
  },
  {
    need:"population counts",
    when:[["population","bevolking","inwoners","habitants","inhabitants","residents","demografie","demographie","demography"]],
    unless:["waste","afval","dechets","prison","prisons","gevangenis","gevangenissen","carcerale"],
    unlessExact:["density","densities","densite","densites","dichtheid","bevolkingsdichtheid","bevolkingsdichtheden"],
    ids:["curated:statbel-pop-residence-2026","curated:statbel-pop-sector-2025-new","curated:statbel-refnis-2025"],
    why:"Statbel, the Belgian statistical office, publishes the official population on 1 January from the National Register, by municipality and statistical sector.",
    caveat:"Several municipalities merged on 1 January 2025; join on REFNIS (NIS) codes from the code table rather than on names, and check which boundary year a file uses."
  },
  {
    need:"reviewed regional VAT enterprise statistics (2025)",
    when:[["vatregionalintent"]],
    ids:["curated:statbel-vat-region-sector-2025"],
    suppressRelatedTool:true,
    why:"The reviewed Statbel annual 2025 be.STAT tables provide active VAT units, registrations and deregistrations by head-office region and NACE-BEL 2025 section.",
    caveat:"This fixed snapshot covers reference year 2025 and NACE-BEL 2025 only. All-localities totals include foreign and unknown head offices. Not municipal, province, employer-class, legal-form, historical or NACE 2008 data. Null values are publisher blanks, not zero. Registration balance is not stock growth."
  },
  {
    need:"annual VAT enterprise statistics by legal form",
    when:[["vatannuallegalintent"]],
    ids:["curated:statbel-vat-legal-form-2025"],
    suppressRelatedTool:true,
    why:"Statbel publishes annual counts of active VAT units, registrations and deregistrations by legal form, economic activity and head-office geography; both NACE-BEL 2008 and 2025 editions are published for 2025.",
    caveat:"This is the VAT statistical population, not KBO entities or actual establishment locations. Published coverage is 2025; database contents were not independently inspected. The legal-form page has a conflicting employer-class description; the title, file paths and be.STAT dimensions establish the intended subject. Do not mix NACE editions or annual and monthly movements."
  },
  {
    need:"annual VAT enterprise statistics by employer class",
    when:[["vatannualemployerintent"]],
    ids:["curated:statbel-vat-employer-class-2025"],
    suppressRelatedTool:true,
    why:"Statbel publishes annual VAT enterprise counts by employer class, economic activity and head-office geography; both NACE-BEL 2008 and 2025 editions are published for 2025.",
    caveat:"Counts describe VAT units, not jobs or establishments. Check the actual geographic grain for the requested employer class; municipal availability is not established for every breakdown. Database contents were not independently inspected."
  },
  {
    need:"annual VAT enterprise statistics",
    when:[["vatannualintent"]],
    ids:["curated:statbel-vat-legal-form-2025","curated:statbel-vat-employer-class-2025"],
    suppressRelatedTool:true,
    why:"Statbel publishes annual active VAT-unit stock and registrations/deregistrations, with separate legal-form and employer-class datasets for reference year 2025.",
    caveat:"Active VAT units at year end are not all KBO entities, local establishments or businesses at risk of bankruptcy. Head-office geography and NACE edition must match. These reviewed catalogue entries establish published 2025 coverage, not audited rows or a historical series. Annual and monthly movements are not interchangeable."
  },
  {
    need:"monthly VAT enterprise movements (NACE 2025)",
    when:[["vatmonthlynewintent"]],
    ids:["national:NodeID6890"],
    suppressRelatedTool:true,
    why:"Statbel's official monthly VAT-unit demographic movements are published 45 days after the reference period; this catalogue edition uses NACE-BEL 2025.",
    caveat:"The catalogue declares 2025–2026; actual latest month and geographic grain require checking the distribution. Do not equate registrations/deregistrations to bankruptcies or add monthly movements to reproduce the annual stock."
  },
  {
    need:"monthly VAT enterprise movements",
    when:[["vatmonthlyintent"]],
    ids:["national:cd04cf969202dc08d00382e22c3fda4a3d8cfd2e"],
    suppressRelatedTool:true,
    why:"Statbel's official monthly VAT-unit statistics page links separately labelled NACE 2008 and NACE 2025 workbooks.",
    caveat:"The catalogue does not establish a reference period for these files. Choose the correct NACE edition and check the actual months. The DataLab 30-day pilot ended in 2020; its refined successor became official from January 2021."
  },
  {
    need:"historical 30-day VAT enterprise movements (DataLab pilot)",
    when:[["vatmonthlyearlyintent"]],
    ids:["national:NodeID2796","national:19e34047ba5f0c72d4100b5b0c38e987c15c61bf"],
    suppressRelatedTool:true,
    why:"Statbel published a provisional 30-day DataLab series during the Covid-19 period. Its official catalogue archive declares 2019–2020.",
    caveat:"The publisher explicitly ended the pilot in March 2021; from reference month January 2021 the refined methodology moved to the official monthly series. This is not a current 30-day feed. Actual archive row coverage and NACE edition require inspection. Source: https://statbel.fgov.be/en/themes/datalab/monthly-evolution-vat-registered-enterprises-30-days-activity"
  },
  {
    need:"enterprise register (enterprise numbers)",
    aliases:["banque carrefour des entreprises","crossroads bank for enterprises","kruispuntbank van ondernemingen"],
    when:[["enterprise","enterprises","company","companies","onderneming","ondernemingen","entreprise","entreprises","kbo","bce","crossroads","kruispuntbank","ondernemingsnummer","vkbo","vat","btw","tva","btwnummer"]],
    unless:["account","accounts","jaarrekening","jaarrekeningen","balance","bilan","comptes","survival","survivals","statistics","statistiek","statistieken","statistiques","declarations","aangiften","bankrupt","bankruptcy","bankruptcies","faillissement","faillissementen","faillite","faillites","faillissements"],
    unlessExact:["vatstatisticalintent"],
    ids:["curated:kbo-open-full-active","curated:kbo-open-delta","curated:vkbo-ogc"],
    why:"The Crossroads Bank for Enterprises (KBO/BCE), kept by FPS Economy, is the legal register of every enterprise number; its open-data file is the full extract of active entities, with daily change files.",
    caveat:"A Belgian VAT number is BE followed by the 10-digit enterprise number, so the KBO answers VAT-number questions too. The open-data download requires a free registration with FPS Economy; VKBO is Digitaal Vlaanderen's enriched copy."
  },
  {
    need:"company annual accounts",
    when:[["account","accounts","jaarrekening","jaarrekeningen","balance","bilan","comptes","financial statements"]],
    ids:["curated:nbb-auth-refs","curated:nbb-auth-doc","curated:nbbstat-aa-sector"],
    why:"Companies file their annual accounts with the Central Balance Sheet Office of the National Bank of Belgium, which publishes the filings and sector statistics.",
    caveat:"Small companies file abbreviated or micro models, so many line items are absent rather than zero."
  },
  {
    need:"air quality measurements",
    aliases:["qualité de l’air","air quality","luchtkwaliteit","qualité de l air"],
    when:[["air","lucht","luchtkwaliteit","pm10","pm25","ozone","ozon","no2","fijnstof","pollution","vervuiling"]],
    unlessExact:["luchthaven","luchthavens","luchtvaart","luchtruim","luchtfoto","luchtfotos","luchtballon","luchtmacht"],
    ids:["curated:ircel-pm10-station","curated:ircel-rio-commune","curated:ircel-atmostreet"],
    why:"IRCEL-CELINE, the interregional environment cell of the three regions, publishes Belgium's official air-quality measurements and models.",
    caveat:"Station values are point measurements; RIO and ATMO-Street are interpolated or modelled values, not measurements."
  },
  {
    need:"train punctuality",
    when:[["punctuality","stiptheid","ponctualite","delay","delays","vertraging","vertragingen","retard","retards"]],
    ids:["curated:infrabel-punct-monthly","curated:infrabel-punct-raw","curated:infrabel-punct-stop"],
    why:"Infrabel, the rail infrastructure manager, publishes the official punctuality figures and the raw per-train data behind them.",
    caveat:"A train counts as on time with less than 6 minutes' delay; cancelled trains are not in the punctuality percentage."
  },
  {
    need:"river and canal water levels",
    when:[["river","rivers","rivier","rivieren","riviere","rivieres","meuse","maas","schelde","scheldt","escaut","leie","dender","demer","dijle","ijzer"],["level","levels","waterlevel","waterstand","waterstanden","waterpeil","waterpeilen","niveau","niveaux","peil"]],
    completeTerms:true,
    unless:["groundwater","grondwater","souterraines","quality","kwaliteit","qualite","trophic","fish","vis","vissen","poissons","sediment","pollution","temperature"],
    ids:["curated:waterinfo-discharge-timeseries","curated:waterinfo-monitoring-points"],
    why:"waterinfo.be is where the Flanders Environment Agency publishes the measured levels and flows of rivers and canals, with the list of its gauges.",
    caveat:"It covers Flanders. Wallonia publishes its gauges on hydrometrie.wallonie.be, under terms that do not allow reuse without permission."
  },
  {
    need:"STIB-MIVB open data (stops, timetables, real time)",
    when:[["stib","mivb"]],
    completeTerms:true,
    unless:["procurement","aankoop","overheidsopdrachten","marches","co2","emissions","emissies","fares","fare","tarief","tarieven","tarifs","ticket","tickets","netex","planner","inspire","network","netwerk","reseau","punctuality","stiptheid","ponctualite"],
    ids:["harvest:transport:b3e431b5-5b53-48ed-be16-33788573d70e"],
    why:"STIB-MIVB publishes its open data on the Belgian Mobility data portal; this is its entry in the national transport access point.",
    caveat:"The record links to the portal, not to a file. Check there which feeds need an account."
  },
  {
    need:"De Lijn stops and timetables",
    when:[["lijn","delijn"],["bus","bussen","tram","trams","halte","haltes","bushalte","bushaltes","tramhaltes","stop","stops","arret","arrets"]],
    completeTerms:true,
    unlessExact:["gent","ghent","gand","co2","stib","mivb"],
    ids:["curated:delijn-gtfs-static"],
    why:"De Lijn publishes all its stops, with their coordinates, routes and timetables as one GTFS feed.",
    caveat:"The stops are in stops.txt inside the feed. TEC, STIB-MIVB and SNCB have feeds of their own."
  },
  {
    need:"students in higher education (French Community)",
    when:[["student","students","studenten","etudiant","etudiants","inscriptions"],["university","universities","universiteit","universiteiten","universite","universites","higher","hoger","superieur","hogeschool","hogescholen"]],
    completeTerms:true,
    unless:["entrepreneurs","replication","dissertations"],
    ids:["harvest:open-data-wallonie-bruxelles:ares-inscriptions-dans-l-enseignement-superieur-hors-universites"],
    suppressRelatedTool:true,
    why:"ARES publishes the yearly enrolments in higher education in the Wallonia-Brussels Federation.",
    caveat:"Universities are not included, and neither is Flanders: this is not a count of university students or of all students in Belgium."
  },
  {
    need:"pupils in primary and secondary schools (French Community)",
    when:[["pupils","leerlingen","leerlingenaantallen","eleves"]],
    completeTerms:true,
    unlessExact:["gent","ghent","bruxelles","brussel","brussels","retard","specialise","specialisee","maternel","walstat"],
    ids:["harvest:open-data-wallonie-bruxelles:ord-niveau-degre-annee-v3"],
    suppressRelatedTool:true,
    why:"The Wallonia-Brussels Federation publishes its number of pupils in ordinary education by level and year of study.",
    caveat:"French-language education only. Flanders publishes its own figures."
  },
  {
    need:"social housing in Wallonia",
    when:[["sociale","social","sociaux","publics"],["woning","woningen","huurwoning","huurwoningen","housing","logement","logements"]],
    completeTerms:true,
    unlessExact:["namur","namen","inoccupes","vacant","candidatures","waiting","wachtlijst","flanders","vlaanderen","vlaamse","brussels","brussel","bruxelles"],
    ids:["harvest:open-data-wallonie-bruxelles:244200","harvest:open-data-wallonie-bruxelles:244202"],
    fixedOrder:true,
    suppressRelatedTool:true,
    why:"WalStat (IWEPS) publishes public housing per household and the applications for it, by Walloon municipality.",
    caveat:"Wallonia only. The first figure is dwellings of the public housing companies per 100 households, not a count."
  },
  {
    need:"recent vehicle registrations",
    when:[["registrations","registration","inschrijvingen","inschrijving","immatriculations","immatriculation"],["car","cars","vehicle","vehicles","auto","autos","wagen","wagens","personenwagens","voertuigen","voiture","voitures","vehicules"]],
    completeTerms:true,
    unlessExact:["second","hand","used","tweedehands","tweedehandse","occasion","historical","historische","make","merk","marque","model",...Array.from({length:58},(_,i)=>String(1955+i))],
    ids:["national:52ea177d3f4c8d863597a45384d2f693b5d6cdfe","national:52ea177d3f4c8d863597a45384d2f693b5d6cdff"],
    fixedOrder:true,
    suppressRelatedTool:true,
    why:"FPS Mobility publishes the registrations of new and used vehicles by month (from 2013) and by year, by vehicle type and fuel.",
    caveat:"The figures are Excel files on the publisher's page. For 1955–2006 use historical_statistics."
  },
  {
    need:"food businesses checked by the FASFC",
    when:[["inspection","inspections","inspectie","inspecties","controle","controles","hygiene","voedselcontrole","voedselcontroles","voedselinspecties"],["restaurant","restaurants","horeca","food","favv","afsca","fasfc","voedsel","voeding","alimentaire","alimentaires"]],
    completeTerms:true,
    unless:["audit","vector","mosquito","ticks","water","drinking"],
    ids:["national:afsca-smiley","national:favv-afsca-operators"],
    fixedOrder:true,
    suppressRelatedTool:true,
    why:"The food safety agency publishes the businesses that hold a smiley and the list of operators it has registered.",
    caveat:"A smiley means a certified self-checking system. These lists do not give the result of an inspection."
  },
  {
    need:"public transport timetables",
    when:[["gtfs","timetable","timetables","dienstregeling","horaire","horaires","schedule"]],
    ids:["curated:sncb-gtfs-static","curated:delijn-gtfs-static","curated:tec-gtfs-static"],
    why:"Operators publish their timetables as GTFS through the Belgian National Access Point for transport data (transportdata.be).",
    caveat:"Each operator (SNCB, De Lijn, TEC, STIB-MIVB) has its own feed; combine them yourself for door-to-door coverage."
  },
  {
    need:"weather observations",
    when:[["weather","weer","meteo","temperature","temperatuur","neerslag","precipitation","rainfall","regen","pluie"]],
    ids:["curated:rmi-aws","curated:rmi-synop","curated:rmi-radar-rain"],
    why:"The Royal Meteorological Institute (RMI/KMI/IRM) is the national weather service and publishes station observations and radar rainfall.",
    caveat:null
  },
  {
    need:"crime statistics",
    covers:["municipality","municipalities","gemeente","gemeenten","commune","communes"],
    when:[["crime","crimes","criminaliteit","criminalite","misdrijf","misdrijven","offence","offences","delits","burglary","burglaries","theft","thefts","inbraak","inbraken","woninginbraken","diefstal","diefstallen","cambriolage","cambriolages"]],
    ids:["curated:federal-police-recorded-crime"],
    why:"The Federal Police publishes the official police crime statistics: criminal facts recorded by the police.",
    caveat:"Recorded facts measure what was reported and registered, not the true level of crime; changes in reporting or police priorities move the numbers."
  },
  {
    need:"road traffic accidents",
    when:[["accident","accidents","ongeval","ongevallen","verkeersongevallen","fietsongeval","fietsongevallen","verkeersdoden","verkeersslachtoffers","collision","collisions","fatalities","casualties"]],
    ids:["curated:statbel-road-accidents-2025","curated:statbel-accidents-geolocated-2017-2024"],
    why:"Statbel compiles the official road-accident statistics from police accident reports.",
    caveat:"Only accidents with casualties that the police recorded are included; damage-only accidents are not."
  },
  // Labour Force Survey rates for the country, a region or no place at all (labourRateIntent). Order is fixed: titles are in one language each, so words
  // shared with the query say nothing about which source fits. WalStat covers Wallonia only and follows for Walloon questions.
  ...[["employment","national:NodeID5720",["national:236410-0","national:235301-0"],"ages 20–64"],["unemployment","national:NodeID5759",["harvest:open-data-wallonie-bruxelles:236400","harvest:open-data-wallonie-bruxelles:213500"],"ages 15–74"]].flatMap(([m,id,walloon,ages])=>[false,true].map(w=>({
    need:m+" rate"+(w?" in Wallonia":""),
    when:[[(w?"walloon":"")+m+"rateintent"]],
    completeTerms:true,fixedOrder:true,
    ids:[id,...(w?walloon:[])],
    why:"Statbel publishes the "+m+" rate from the Labour Force Survey ("+ages+") for Belgium, the regions and the provinces."+(w?" IWEPS (WalStat) publishes Walloon rates, both by the international (ILO) definition and from administrative records.":""),
    caveat:"Survey rates and administrative rates are different indicators, and age groups differ between datasets. Compare only like with like."
  }))),
  {
    need:"localised municipal unemployment rates",
    when:[["unemployment","werkloosheid","chomage"],["rate","rates","taux","graad","percentage"],["municipality","municipalities","municipal","gemeente","gemeenten","commune","communes"]],
    unless:["administrative","administratief","administratieve","administratif","administrative","benefit","benefits","uitkering","uitkeringen","allocation","allocations","recipients","jobseekers","werkzoekenden"],
    ids:["harvest:geo-be:9701fc80-842c-11ec-92f0-7478273ff935"],
    why:"IWEPS publishes localised unemployment rates calibrated to the Labour Force Survey, by administrative unit including municipalities across Belgium.",
    caveat:"This is a historical localised estimate series (reviewed publisher-declared coverage 1999–2019), not current municipal LFS survey results. Verify the period in get_dataset. Administrative unemployment rates and benefit counts are distinct indicators. For current national or regional LFS rates, use belgian_statistics with topic labour."
  },
  {
    need:"unemployment",
    when:[["unemployment","unemployed","werkloosheid","werklozen","chomage","chomeurs","werkzoekenden","jobseekers"]],
    unless:["rate","rates","taux","graad","percentage","administrative","administratief","administratieve","administratif"],
    unlessExact:["werkloosheidsgraad","werkloosheidsgraden","werkloosheidspercentage","werkloosheidspercentages"],
    ids:["curated:onem-unemployment-municipality"],
    why:"RVA/ONEM, the national employment office, publishes monthly counts of people receiving unemployment benefits, down to municipality.",
    caveat:"Benefit recipients are not the ILO unemployment rate (Statbel's Labour Force Survey) and not registered jobseekers (VDAB, Le Forem, Actiris, ADG); the three measures differ."
  },
  {
    need:"election results",
    when:[["election","elections","verkiezing","verkiezingen","verkiezingsuitslag","verkiezingsuitslagen","uitslag","uitslagen","scrutin","elections"]],
    ids:["curated:elections-2024-municipality-results","curated:ibz-election-list-results","curated:ibz-election-candidate-results"],
    why:"FPS Interior's elections directorate publishes the official results of federal, regional and European elections.",
    caveat:"Local (municipal and provincial) elections are organised by the regions, which publish those results themselves."
  },
  {
    need:"wages and salaries",
    when:[["wage","wages","salary","salaries","earnings","loon","lonen","salaris","salarissen","salaire","salaires"]],
    unless:["minimum","minimumloon","gap","kloof","loonkloof","ecart","pension","pensioen","pensions","index","indexation","indexering"],
    ids:["national:5632a04bda7d61aa3d52d666fce8d0a963f28130","national:3349066941e5432a3ba962f56ab18affb9543c58"],
    why:"Statbel's yearly structure of earnings survey is the reference for what employees earn; its gross wages and salaries index follows the total wage bill of businesses.",
    caveat:"The index shows change over time, not an amount per employee. Taxable income from tax returns (belgian_statistics) is a different measure. Check the year and the sectors covered in the file."
  },
  {
    need:"postcodes",
    when:[["postcode","postcodes","postalcode","postcodelijst"]],
    unless:["paarden","horses"],
    ids:["harvest:brussels-open-data:codes-postaux-et-codes-ins-communes-belges-20250101","harvest:open-data-wallonie-bruxelles:postal-codes-belgium"],
    why:"The conversion table links Belgian postcodes to the NIS codes of municipalities on the 2025 boundaries; the second list carries bpost's postcodes per municipality.",
    caveat:"A municipality can have several postcodes and a postcode is not a statistical area. The bpost list describes 2021. bpost publishes the current list itself."
  },
  {
    need:"postcodes",
    when:[["postal","postaux","postale","postales","post"],["code","codes"]],
    ids:["harvest:brussels-open-data:codes-postaux-et-codes-ins-communes-belges-20250101","harvest:open-data-wallonie-bruxelles:postal-codes-belgium"],
    why:"The conversion table links Belgian postcodes to the NIS codes of municipalities on the 2025 boundaries; the second list carries bpost's postcodes per municipality.",
    caveat:"A municipality can have several postcodes and a postcode is not a statistical area. The bpost list describes 2021. bpost publishes the current list itself."
  },
  {
    need:"soil pollution and soil investigations in Flanders",
    when:[["bodemverontreiniging","bodemvervuiling","bodemsanering","bodemonderzoek","bodemonderzoeken","bodemattest"]],
    unless:["pfas","brussel","brussels","wallonie","wallonia"],
    ids:["national:f26e6ceb-7e0d-435e-b520-9f58c5c22728","harvest:dov:ovam:uitspraak_bodemonderzoeken"],
    why:"OVAM keeps the Flemish register of soil investigations and clean-ups; these layers show where one was done and its conclusion.",
    caveat:"No record at a place means no known investigation, not clean soil. The legal document for a sale is OVAM's soil certificate (bodemattest). Flanders only."
  },
  {
    need:"soil pollution and soil investigations in Flanders",
    when:[["soil","soils","bodem"],["pollution","polluted","contamination","contaminated","remediation","verontreiniging","verontreinigd","vervuiling","vervuild","sanering"]],
    unless:["pfas","brussel","brussels","wallonie","wallonia"],
    ids:["national:f26e6ceb-7e0d-435e-b520-9f58c5c22728","harvest:dov:ovam:uitspraak_bodemonderzoeken"],
    why:"OVAM keeps the Flemish register of soil investigations and clean-ups; these layers show where one was done and its conclusion.",
    caveat:"No record at a place means no known investigation, not clean soil. The legal document for a sale is OVAM's soil certificate (bodemattest). Flanders only; Wallonia keeps its own soil database (BDES)."
  },
  {
    need:"soil status in Wallonia (BDES)",
    when:[["sol","sols","soil"],["pollution","pollue","pollues","contamination","contamine","contamines","contaminated","polluted","assainissement"]],
    unless:["pfas","flandre","flanders","vlaanderen","bruxelles","brussels"],
    ids:["harvest:open-data-wallonie-bruxelles:bdes-liste-des-parcelles-peche-par-commune"],
    why:"The Walloon soil database (BDES) lists the parcels for which steps on soil quality were or must be taken; this file gives the list per municipality.",
    caveat:"A parcel on the list is not proof of pollution, and a parcel off the list is not proof of clean soil. Wallonia only."
  },
  {
    need:"bathing water quality in Wallonia",
    when:[["zwemwater","zwemwaterkwaliteit","zwemplaatsen","baignade","baignades","bathing"]],
    unless:["vlaanderen","flanders","flandre","kust","coast"],
    ids:["harvest:wallonia:07983692-1ba1-4f3a-968d-dee523f76043"],
    why:"SPW publishes the analysis results of the official Walloon bathing areas during the season (15 May to 30 September).",
    caveat:"Wallonia only. Flemish results, the coast included, are on kwaliteitzwemwater.be and are not in this catalogue."
  },
  {
    need:"PFAS measurements in Flanders",
    when:[["pfas","pfos","pfoa"]],
    unless:["biota","afvalwater","wastewater","lozing","depositie","deposition","zone","zones","regret","lucht","air","wallonie","wallonia","dioxines"],
    ids:["harvest:dov:pfas:pfas_analyseresultaten"],
    why:"DOV brings together the PFAS analysis results that soil experts report to OVAM.",
    caveat:"Measurements cluster around suspected sites, so they do not describe average exposure. Separate layers cover waste water, biota, air deposition and the no-regret zones. Flanders only."
  },
  {
    need:"causes of death",
    when:[["doodsoorzaken","doodsoorzaak"]],
    completeTerms:true,
    ids:["national:0fa4a5f6196118f74472f61c775b624a431012b8","national:NodeID2680"],
    why:"Statbel compiles causes of death from the declaration forms filled in by the certifying doctor.",
    caveat:"Causes appear some years after the deaths. The monthly file covers 2009-2023; earlier years are in a separate file."
  },
  {
    need:"causes of death",
    when:[["causes","cause","oorzaken"],["death","deaths","deces","mortalite","overlijden"]],
    completeTerms:true,
    ids:["national:0fa4a5f6196118f74472f61c775b624a431012b8","national:NodeID2680"],
    why:"Statbel compiles causes of death from the declaration forms filled in by the certifying doctor.",
    caveat:"Causes appear some years after the deaths. The monthly file covers 2009-2023; earlier years are in a separate file."
  },
  {
    need:"building permits",
    when:[["bouwvergunning","bouwvergunningen"]],
    completeTerms:true,
    ids:["national:NodeID3461","national:8a86d054c6492e8cd67fdfb1b5c8fc2f30890f17"],
    why:"Statbel publishes permits for new buildings and renovations per month, down to the municipality, since 1996.",
    caveat:"These are counts of permits granted, not individual files and not buildings finished."
  },
  {
    need:"building permits",
    when:[["building","batir","construire","urbanisme"],["permit","permits","permis"]],
    completeTerms:true,
    unless:["environmental"],
    ids:["national:NodeID3461","national:8a86d054c6492e8cd67fdfb1b5c8fc2f30890f17"],
    why:"Statbel publishes permits for new buildings and renovations per month, down to the municipality, since 1996.",
    caveat:"These are counts of permits granted, not individual files and not buildings finished."
  },
  {
    need:"marriages",
    when:[["marriages","marriage","huwelijken","mariages","mariage"]],
    completeTerms:true,
    unless:["divorce","divorces","echtscheiding","echtscheidingen"],
    ids:["national:d3e1b14f6e635549ff4ad5baa760effdcee87976"],
    why:"Statbel counts all marriages contracted before a Belgian civil registrar.",
    caveat:"Marriages contracted abroad are not in the count."
  },
  {
    need:"marriages and divorces",
    when:[["marriages","marriage","huwelijken","mariages","mariage"],["divorces","divorce","echtscheidingen","echtscheiding"]],
    completeTerms:true,
    ids:["national:d3e1b14f6e635549ff4ad5baa760effdcee87976","national:7639cee32da05404c2013e003930952847901cc7"],
    why:"Statbel publishes both series from the civil registers.",
    caveat:"A divorce year is not the marriage year, so dividing one by the other is not a divorce rate."
  },
  {
    need:"divorces",
    when:[["divorces","divorce","echtscheidingen","echtscheiding"]],
    completeTerms:true,
    unless:["marriages","marriage","huwelijken","mariages","mariage"],
    ids:["national:7639cee32da05404c2013e003930952847901cc7"],
    why:"Statbel counts all divorces recorded in the civil registers of Belgian municipalities.",
    caveat:"Counts per year, not a rate."
  },
  {
    need:"births",
    when:[["births","geboorten","geboortes","naissances","geboortecijfer","natality","natalite"]],
    completeTerms:true,
    unless:["genealogie","akten","actes"],
    ids:["national:8dee136e5bb00cc54be8b447332d16de2cd88534","national:fe2a6a9c45b5f0c5d9a82b67550a028f6a4d5153","national:NodeID532"],
    why:"Statbel publishes births from the National Register, fertility figures, and the number of births per day since 1992.",
    caveat:"The first figures for a year are estimates from the National Register and can be revised."
  },
  {
    need:"rents per municipality",
    when:[["huurprijzen","huurprijs","huurwaarden","huurwaarde","loyers"]],
    completeTerms:true,
    unless:["landbouw","agricole","agricoles","pacht","fermage","index","indexering","indexation","regie","commercial","commerciaux","commerciale","commerciales","winkelpand","winkelpanden","handelspand","handelspanden","kantoor","kantoren","bureaux","office","offices","retail","shop","shops","magasin","magasins"],
    ids:["national:1-3-20-GemiddeldeEnMedianeHuurwaardenWoningenGemeenten-LoyersMoyensEtMediansHabitationsCommunes"],
    why:"FPS Finance publishes the average and median rent of homes per municipality from registered rental contracts.",
    caveat:"Contracts signed in 2025, so new rents, not what all current tenants pay."
  },
  {
    need:"rents per municipality",
    when:[["rent","rents","rental"],["price","prices","average","median","municipality","municipalities","housing","house","houses","apartment","apartments","home","homes"]],
    completeTerms:true,
    unless:["agricultural","farmland","index","indexation","commercial","commerciaux","commerciale","commerciales","winkelpand","winkelpanden","handelspand","handelspanden","kantoor","kantoren","bureaux","office","offices","retail","shop","shops","magasin","magasins"],
    unlessExact:["land"],
    ids:["national:1-3-20-GemiddeldeEnMedianeHuurwaardenWoningenGemeenten-LoyersMoyensEtMediansHabitationsCommunes"],
    why:"FPS Finance publishes the average and median rent of homes per municipality from registered rental contracts.",
    caveat:"Contracts signed in 2025, so new rents, not what all current tenants pay."
  },
  {
    need:"greenhouse gas emissions",
    when:[["greenhouse","broeikasgas","broeikasgassen","broeikasgasemissies","broeikasgasuitstoot"]],
    completeTerms:true,
    unless:["atmosfeer","atmosphere","concentratie","concentration","landbouw","agriculture"],
    unlessExact:["serre","serres"],
    ids:["national:2bdcf8b7b208f63e464e30f9028ba7eaeccc4a6b","national:b74e8052-9055-4018-b9c8-77475138c5fa"],
    why:"The Federal Planning Bureau indicator gives net emissions for Belgium; the Flanders Environment Agency publishes them per sector for Flanders.",
    caveat:"The two cover different areas and definitions; do not add or compare them directly."
  },
  {
    need:"greenhouse gas emissions",
    when:[["co2"],["emissions","emission","emissies","uitstoot"]],
    completeTerms:true,
    unless:["electricity","elektriciteit","electricite","intensity","intensiteit","intensite","vehicle","vehicles"],
    unlessExact:["car","cars","auto","autos"],
    ids:["national:2bdcf8b7b208f63e464e30f9028ba7eaeccc4a6b","national:b74e8052-9055-4018-b9c8-77475138c5fa"],
    why:"The Federal Planning Bureau indicator gives net emissions for Belgium; the Flanders Environment Agency publishes them per sector for Flanders.",
    caveat:"These are all greenhouse gases in CO2 equivalents, not CO2 alone. The two cover different areas and definitions."
  },
  {
    need:"municipal and total waste",
    when:[["waste","afval","dechets"],["household","municipal","huishoudelijk","menagers","inhabitant","inwoner","habitant","capita","production","productie","statistics","statistieken","statistiques"]],
    completeTerms:true,
    unless:["nuclear","radioactive","collecte","idelux"],
    unlessExact:["wastewater","afvalwater","water"],
    ids:["national:2d9f6679f323aff6094ee7c6bc7b44cebcd17def","national:cb4584019d222eda4005c04b43da2eb5eea52f82"],
    why:"The Federal Planning Bureau indicator gives municipal waste per inhabitant for Belgium; Statbel's survey covers all waste, companies included.",
    caveat:"National figures. Waste collected per municipality is only here for parts of Wallonia (IDELUX)."
  },
  {
    need:"tourist nights",
    when:[["tourism","tourist","tourists","hotel","hotels","toerisme"],["nights","stays","arrivals","nachten"]],
    completeTerms:true,
    ids:["national:e1ca4fef6e01ddaa8281bbba07d1d9cb1284a33d"],
    why:"Statbel measures arrivals and overnight stays in tourist accommodation, by origin and purpose.",
    caveat:"Holiday homes rented through platforms are in a separate Statbel dataset, Platform data in residential tourism. These files stop at the provinces: they have no figures per municipality."
  },
  {
    need:"sea fishing landings",
    when:[["fish","fishing","vis","visserij","poisson","peche"],["catch","catches","landings","landed","vangst","vangsten","aanvoer","captures","debarquements"]],
    unless:["river","rivers","rivier","electrofishing","species","soorten"],
    completeTerms:true,
    ids:["national:17a601dcbd513c5175cdee3b8c8f887468e36b1d"],
    why:"Statbel publishes the landings of Belgian fishing vessels, by species and port.",
    caveat:"These are landings, not everything that was caught."
  },
  {
    need:"tourist arrivals and overnight stays",
    when:[["overnachtingen","overnachting","nuitees","overnight"]],
    completeTerms:true,
    ids:["national:e1ca4fef6e01ddaa8281bbba07d1d9cb1284a33d"],
    why:"Statbel measures arrivals and overnight stays in tourist accommodation, by origin and purpose.",
    caveat:"Holiday homes rented through platforms are in a separate Statbel dataset, Platform data in residential tourism. These files stop at the provinces: they have no figures per municipality."
  },
  {
    need:"international and internal migration",
    when:[["immigration","immigratie","emigration","emigratie","migratie","migration","migratiesaldo"]],
    completeTerms:true,
    unless:["enterprise","enterprises","ondernemingen","entreprises","birds","vogels","oiseaux","fish","vissen","poissons","economische"],
    ids:["national:b313057ca0602754adcb2ea61663e7d58e75ecb7"],
    why:"Statbel publishes immigration, emigration and moves within Belgium from the National Register.",
    caveat:"Migration is not nationality or origin: the population tables hold those. Asylum applications are counted by the CGRS."
  },
  {
    need:"GDP by province or district",
    when:[["gdp","pib","bbp"],["province","provinces","provincie","provincies","regional","region","regions","regio","arrondissement","arrondissements","district","districts","wallonie","wallonia","flanders","vlaanderen","vlaamse","flandre","brussels","brussel","bruxelles","capita"]],
    completeTerms:true,
    unless:["plan","plans","ppas","zoning","bestemmingsplan","historical"],
    ids:["curated:nbbstat-regional-gdp","harvest:open-data-wallonie-bruxelles:209300"],
    why:"The National Bank of Belgium compiles GDP and GDP per inhabitant for every region, province and district; IWEPS republishes the Walloon areas.",
    caveat:"Current prices, counted at the place of work. Not published per municipality. IWEPS can lag behind the National Bank's revisions."
  },
  {
    need:"GDP of Belgium",
    when:[["gdp","pib","bbp"]],
    completeTerms:true,
    unless:["plan","plans","ppas","zoning","bestemmingsplan","historical","intensity","intensite","debt","schuld","dette"],
    ids:["curated:nbbstat-regional-gdp","national:nbb-nadetail"],
    why:"The National Bank of Belgium compiles GDP; the first table gives GDP by area, the second its components.",
    caveat:"Check whether a series is in current prices or corrected for inflation."
  },
  {
    need:"municipal finances",
    when:[["municipal","municipality","municipalities","gemeente","gemeenten","gemeentelijke","commune","communes","communal","communales","communaux","lokale"],["finance","finances","financien","debt","debts","dette","dettes","schuld","schulden","budget","budgets","begroting","begrotingen","endettement","comptes"]],
    completeTerms:true,
    unless:["participatif","participatieve","participatory","compteurs","holidays","household","huishoud","menage","menages","vlaanderen","vlaamse","flanders","flemish","flandre","brussel","brussels","bruxelles","bruxelloises"],
    ids:["harvest:open-data-wallonie-bruxelles:811506"],
    why:"IWEPS publishes the debt in the accounts of every Walloon municipality, long and short term.",
    caveat:"Wallonia only, and debt only: not income, spending or budgets. Flemish and Brussels figures are published by Statistiek Vlaanderen and IBSA."
  },
  {
    need:"municipal finances",
    when:[["gemeentefinancien","gemeenteschuld","gemeentebegroting","gemeentebegrotingen"]],
    completeTerms:true,
    unless:["participatif","participatieve","participatory","compteurs","holidays","household","huishoud","menage","menages","vlaanderen","vlaamse","flanders","flemish","flandre","brussel","brussels","bruxelles","bruxelloises"],
    ids:["harvest:open-data-wallonie-bruxelles:811506"],
    why:"IWEPS publishes the debt in the accounts of every Walloon municipality, long and short term.",
    caveat:"Wallonia only, and debt only: not income, spending or budgets. Flemish and Brussels figures are published by Statistiek Vlaanderen and IBSA."
  },
  {
    need:"GPs per inhabitant",
    when:[["huisartsen","huisarts","generalistes","generaliste","gps"]],
    completeTerms:true,
    unless:["covid","sentinel","barometer","gent","ghent","vlaanderen","vlaamse","flanders","flemish","flandre","brussel","brussels","bruxelles","bruxelloises"],
    ids:["harvest:open-data-wallonie-bruxelles:8140000"],
    why:"IWEPS publishes the number of inhabitants per full-time equivalent GP for every Walloon municipality.",
    caveat:"Wallonia only, and a ratio, not a head count: a higher figure means fewer GPs. City open data has address lists of GPs for some cities, such as Ghent."
  },
  {
    need:"GPs per inhabitant",
    when:[["general","family"],["practitioner","practitioners","doctor","doctors"]],
    completeTerms:true,
    unless:["covid","sentinel","barometer","gent","ghent","vlaanderen","vlaamse","flanders","flemish","flandre","brussel","brussels","bruxelles","bruxelloises"],
    ids:["harvest:open-data-wallonie-bruxelles:8140000"],
    why:"IWEPS publishes the number of inhabitants per full-time equivalent GP for every Walloon municipality.",
    caveat:"Wallonia only, and a ratio, not a head count: a higher figure means fewer GPs. City open data has address lists of GPs for some cities, such as Ghent."
  },
  {
    need:"nursing home beds in Wallonia",
    when:[["beds","lits","bedden"],["nursing","repos","mrs","rusthuis","rusthuizen","woonzorgcentra","elderly"]],
    completeTerms:true,
    unless:["vlaanderen","vlaamse","flanders","flemish","flandre","brussel","brussels","bruxelles","bruxelloises"],
    ids:["harvest:open-data-wallonie-bruxelles:204200"],
    why:"IWEPS publishes beds in nursing and rest homes against the number of older inhabitants.",
    caveat:"Wallonia only. These are not hospital beds."
  },
  {
    need:"municipal income tax rates",
    when:[["tax","taxes","belasting","belastingen","personenbelasting","impot","impots","ipp"],["rate","rates","taux","aanslagvoet","tarief","percentage"],["municipal","municipality","municipalities","gemeente","gemeenten","gemeentelijke","commune","communes","communal","communale","communaux"]],
    completeTerms:true,
    unless:["property","onroerende","precompte","immobilier","vat","btw","tva","unemployment"],
    ids:["national:Taux-IPP-Com"],
    why:"FPS Finance publishes the rate of the municipal surcharge on personal income tax, per municipality and assessment year.",
    caveat:"The rate applies to the basic income tax, not to income. Surcharges on property tax (opcentiemen, centimes additionnels) are not in this table."
  },
  {
    need:"municipal tax rates",
    when:[["opcentiemen"]],
    unless:["provincie","provincies","provinciale"],
    ids:["curated:abb-municipal-tax-rates-2026"],
    why:"The Flemish government publishes the municipal opcentiemen on property tax and the surcharge on income tax, per municipality and year since 2008.",
    caveat:"Flanders only. Opcentiemen compare within one region only: the basic levy differs. The province adds its own."
  },
  {
    need:"municipal tax rates",
    when:[["aanvullende","additionnelle","additionnel"],["personenbelasting","gemeentebelasting","ipp"]],
    ids:["curated:abb-municipal-tax-rates-2026","national:Taux-IPP-Com"],
    why:"FPS Finance publishes the municipal surcharge on income tax for all of Belgium; the Flemish government publishes that and the opcentiemen for Flanders, up to the current year.",
    caveat:"The income-tax rate applies to the tax due, not to income. Opcentiemen compare within one region only. belgian_statistics gives the latest rates for a municipality."
  },
  {
    need:"municipal tax rates",
    when:[["tax","taxes","taxe"],["municipal","local","communale","communales"]],
    completeTerms:true,
    unless:["waste","tourist","tourism","revenue","revenues","vat","parking","vacancy","business","enterprise","companies","dechets","sejour","touristique"],
    ids:["curated:abb-municipal-tax-rates-2026","national:Taux-IPP-Com"],
    why:"FPS Finance publishes the municipal surcharge on income tax for all of Belgium; the Flemish government publishes that and the opcentiemen for Flanders, up to the current year.",
    caveat:"The income-tax rate applies to the tax due, not to income. Opcentiemen compare within one region only. belgian_statistics gives the latest rates for a municipality."
  },
  {
    need:"municipal income tax rates",
    when:[["gemeentebelasting","gemeentebelastingen"]],
    completeTerms:true,
    unless:["property","onroerende","precompte","immobilier","vat","btw","tva","unemployment"],
    ids:["national:Taux-IPP-Com"],
    why:"FPS Finance publishes the rate of the municipal surcharge on personal income tax, per municipality and assessment year.",
    caveat:"The rate applies to the basic income tax, not to income. Surcharges on property tax (opcentiemen, centimes additionnels) are not in this table."
  },
  {
    need:"municipality codes and boundaries",
    when:[["refnis","nis","niscode","ins","boundaries","boundary","grenzen","limites","sector","sectors","sectoren","secteurs","territorial"]],
    unless:["bankrupt","bankruptcy","bankruptcies","faillissement","faillissementen","faillite","faillites","faillissements"],
    unlessExact:["density","densities","densite","densites","dichtheid","bevolkingsdichtheid","bevolkingsdichtheden"],
    ids:["curated:statbel-refnis-2025","curated:statbel-sector-geom-2026","curated:ngi-territorial-divisions"],
    why:"Statbel maintains the REFNIS (NIS/INS) codes and statistical sectors; the National Geographic Institute publishes the official administrative boundaries.",
    caveat:"Municipal mergers on 1 January 2025 changed codes and boundaries; data published before then uses the old codes."
  },
  {
    need:"addresses",
    when:[["address","addresses","adres","adressen","adresse","adresses","addressregister","adresregister"]],
    ids:["curated:basis-address-v2","curated:grb-adres"],
    why:"Digitaal Vlaanderen publishes the official Flemish address register (part of the Belgian BeST address standard).",
    caveat:"This pinned register covers Flanders; Brussels (UrbIS) and Wallonia publish their own address registers — search with the region name."
  },
  {
    need:"cadastral parcels",
    when:[["cadastral","cadastre","kadaster","kadastraal","kadastrale","parcel","parcels","perceel","percelen","parcelle","parcelles"]],
    unless:["landbouw","agricultural","agriculture","agricole","crop","crops","teelt","landbouwgebruikspercelen"],
    ids:["curated:finance-cadastral-current","curated:finance-cadastral-fiscal","curated:adpf-current"],
    why:"FPS Finance (General Administration of Patrimonial Documentation) publishes the national land-register (cadastral) plan.",
    caveat:"The cadastral plan is fiscal, not a legal boundary survey; owners are not in the open data."
  },
  {
    need:"agricultural parcels",
    when:[["landbouw","agricultural","agriculture","agricole","crop","crops","teelt","landbouwgebruikspercelen","parcellaire"]],
    // "Nitraat in oppervlaktewater in landbouwgebied" asks for water quality, not field boundaries.
    unlessExact:["oppervlaktewater"],
    unless:["price","prices","prijs","prijzen","prix","nitraat","nitrate","nitrates","nitrat","waterkwaliteit","waterlopen","qualite","concentratie","concentration","pollution"],
    ids:["curated:agri-flanders-2026-s1","curated:agri-wallonia-all-years"],
    why:"The regional paying agencies publish the parcels farmers declare each year: the Flemish agriculture department and the Walloon public service.",
    caveat:"Declarations are made per region; Brussels has almost no agricultural parcels."
  },
  {
    need:"national electricity consumption",
    when:[["belgium","belgian","belgie","belgisch","belgische","belgique","belge","national","nationaal","nationale"],["electricity","elektriciteit","electricite","electrique","stroom"],["consumption","verbruik","consommation","usage"]],
    completeTerms:true,
    unlessExact:["municipality","municipalities","municipal","gemeente","gemeenten","commune","communes","province","provincie","street","straat","sector","nace","household","households","menage","menages","huishouden","huishoudens","flanders","vlaanderen","wallonia","wallonie","brussels","brussel","bruxelles","fluvius","gas","gaz","price","prices","tariff","tariffs","prijs","prijzen","prix","tarif","tarifs","annual","annuel","jaarlijks","yearly","monthly","maandelijks","mensuel"],
    ids:["curated:elia-ods001"],
    why:"Elia publishes measured and forecast total load of the Belgian electricity system, not regional distribution or household consumption statistics.",
    caveat:"Total load includes estimated losses; it is not the final consumption of households or the annual energy balance."
  },
  {
    need:"electricity grid load and generation",
    when:[["grid","generation","load","transmission","hoogspanning","productie","production"],["electricity","elektriciteit","electricite","power","stroom","elia"]],
    ids:["curated:elia-ods001","curated:elia-ods201"],
    why:"Elia, the Belgian high-voltage transmission system operator, publishes the national load and generation by fuel type.",
    caveat:null
  },
  {
    need:"energy consumption",
    when:[["consumption","verbruik","consommation","usage"],["energy","energie","electricity","elektriciteit","electricite","gas","gaz"]],
    ids:["curated:fluvius-consumption-sector-nace","curated:fluvius-consumption-street"],
    why:"Fluvius, the Flemish distribution system operator, publishes measured electricity and gas consumption by statistical sector and street.",
    caveat:"Fluvius covers Flanders; Wallonia (ORES, RESA) and Brussels (Sibelga) are served by other distribution operators."
  },
  {
    need:"share of renewable energy",
    when:[["hernieuwbare","renewable","renewables","renouvelable","renouvelables"],["energie","energy","energies"],["aandeel","share","part","percentage","proportion"]],
    ids:["national:99dcacb1e1404c57aeb42c5f375fbe3f67111b4f"],
    why:"The Federal Planning Bureau publishes the share of renewable energy in Belgium's final energy consumption, year by year.",
    caveat:"A national yearly indicator. For the electricity produced by source on a given day, use Elia's figures."
  },
  {
    need:"foreign trade",
    when:[["export","exports","import","imports","uitvoer","invoer","exportations","importations"],["country","countries","land","landen","pays","china","germany","duitsland","allemagne","france","frankrijk","netherlands","nederland","goods","goederen","marchandises"]],
    completeTerms:true,
    unless:["electricity","elektriciteit","electricite","gas","gaz","capacity","csv","data","file","species"],
    ids:["national:nbb-comext","national:nbb-exttradebecom"],
    fixedOrder:true,
    why:"The National Bank of Belgium publishes Belgium's imports and exports.",
    caveat:"The records do not say how far each table is split by partner country or product: check that in the table itself."
  },
  {
    need:"deaths",
    when:[["deaths","sterfgevallen","overlijdens","deces"]],
    completeTerms:true,
    unless:["genealogie","akten","actes","covid","road","traffic","verkeer","route"],
    ids:["national:3510e8843c54dacbc74dcdb2e1e893266076f839","national:NodeID531","national:NodeID2679"],
    why:"Statbel publishes deaths from the National Register, per day, per month and per year.",
    caveat:"The latest figures are provisional and are revised as late registrations come in."
  },
  {
    need:"postcode boundaries",
    when:[["postcode","postcodes","postalcode","postaux","postal"],["map","kaart","carte","borders","boundaries","boundary","grenzen","limites","polygons","shapefile","districts"]],
    unless:["paarden","horses"],
    ids:["harvest:transport:a6dd2e9b-6e55-4511-adbb-64c072777cea"],
    why:"bpost publishes the borders of the Belgian postcodes.",
    caveat:"The record on geo.be with the same borders is marked outdated by its publisher. For a list of postcodes without borders, search for 'postcodes'."
  },
  {
    need:"castles and other heritage buildings on the map",
    when:[["castle","castles","kasteel","kastelen","chateau","chateaux"]],
    completeTerms:true,
    unless:["merbes","noordkasteel"],
    ids:["harvest:geo-be:d5bdb246-b40e-4af6-8189-458130ffc98d"],
    why:"The National Geographic Institute publishes castles, fortified buildings and other heritage elements as points for the whole country.",
    caveat:"Points on a map, not a list of protected monuments: those are published per region."
  },
  {
    need:"gender pay gap",
    when:[["loonkloof","loonkloven"]],
    ids:["national:08a8abc515f1da002ef9400edbc23e39abf4d244","national:b1a9b9eb88721b4460f078759116b58c5c0b66cb"],
    unless:["pension","pensioen","pensioenen"],
    why:"Statbel publishes the gender pay gap; the Federal Planning Bureau follows it as an indicator over time.",
    caveat:"The gap depends on what is compared (hourly or yearly pay, which sectors): check the definition in the file."
  },
  {
    need:"noise maps of Brussels",
    when:[["noise","geluid","geluidskaart","geluidskaarten","lawaai","nachtlawaai","bruit"],["brussel","brussels","bruxelles"],["map","maps","kaart","kaarten","carte","cartes","cadastre","kadaster"]],
    ids:["national:999f37c9-44d3-4633-9e00-42463efb9228","national:dbafea61-3fa3-4da2-b4f5-3017936a5ccb","national:e092001b-a235-4461-9383-ab18f21be7e8"],
    why:"Brussels Environment publishes the strategic noise maps of road, air and rail traffic.",
    caveat:"Modelled levels for 2021, not measurements. Lden covers the whole day; the maps ending in Ln cover the night."
  },
  {
    need:"sports facilities in Wallonia",
    when:[["sport","sports","sportinfrastructuur","sportives","sporthallen","sportcentra"],["wallonia","wallonie","walloon","wallonne","waals","waalse"]],
    unless:["clubs","subsidies","subsides"],
    ids:["harvest:wallonia:6e98d3fb-974e-4e1a-8e79-d3256fc20dd5"],
    why:"Cadasport is Wallonia's register of public sports facilities, with their location and disciplines.",
    caveat:"Public facilities only."
  },
  {
    need:"on-street parking in Brussels",
    when:[["parking","parkeerplaatsen","parkeerplaats","parkeren","stationnement"],["brussel","brussels","bruxelles"]],
    unless:["bike","bikes","bicycle","fiets","fietsen","velo","velos","taxi","taxis","pmr","moto","motos","livraison","autocars","subsidies","contracts","kiss","camions","poids","garage","garages","disabled","gehandicapten","handicap"],
    ids:["national:21b8aeee-0236-11ef-b9ed-00090ffe0001"],
    why:"parking.brussels measures parking places and how full they are, street by street.",
    caveat:"On-street places at the survey date, not live availability."
  },
  {
    need:"home batteries and energy storage",
    when:[["battery","batteries","batterij","batterijen","thuisbatterij","thuisbatterijen","thuisaccu","accu","batterie","energieopslag","energieopslagsystemen"]],
    unless:["used","collection","collect","collecte","inzameling","inzamelpunt","recycling","recyclage","bebat","afval","waste","piles"],
    ids:["curated:fluvius-storage-systems"],
    why:"Fluvius publishes the energy storage systems, including home batteries, connected to its distribution grid in Flanders.",
    caveat:"Flanders only (the Fluvius grid). Collection points for used batteries (Bebat) are a different subject."
  },
  {
    need:"municipal photovoltaic installations and capacity in Wallonia (ORES network)",
    when:[["zonnepanelen","zonnepaneel","zonnestroom","photovoltaic","photovoltaique","fotovoltaisch","pv"],["municipality","municipalities","municipal","gemeente","gemeenten","commune","communes","locality","localite"],["wallonia","wallonie","walloon","waals","waalse","wallonne","ores"]],
    unlessExact:["brussels","brussel","bruxelles","flanders","vlaanderen","flandre","flemish","belgium","belgie","belgique","national","forecast","forecasting","voorspelling","prevision","potential","potentiel","potentieel","thermal","thermique","thermisch"],
    ids:["harvest:open-data-wallonie-bruxelles:ores-electricite-puissance-des-productions-decentralisees-par-localite-annuel","harvest:open-data-wallonie-bruxelles:ores-electricite-nombre-de-productions-decentralisees-par-localite-annuel"],
    suppressRelatedTool:true,
    why:"ORES publishes annual decentralised generation capacity (MVA) and counts of producer clients by locality, technology and producer category. Filter the Photovoltaïque technology and aggregate the matching localities to municipality only when compatible.",
    caveat:"ORES network only, not the whole Walloon Region or Belgium. Producer clients are not installations or individual panels; installed apparent power in MVA is not generated energy in MWh. Respect suppression, reporting-year coverage and the 2023 processing-delay notice."
  },
  {
    need:"municipal photovoltaic installations and capacity in Flanders (Fluvius network)",
    when:[["zonnepanelen","zonnepaneel","zonnestroom","photovoltaic","photovoltaique","fotovoltaisch","pv"],["municipality","municipalities","municipal","gemeente","gemeenten","commune","communes","locality","localite"]],
    unlessExact:["wallonia","wallonie","walloon","waals","waalse","wallonne","ores","brussels","brussel","bruxelles","belgium","belgie","belgique","national","forecast","forecasting","voorspelling","prevision","potential","potentiel","potentieel","thermal","thermique","thermisch"],
    ids:["curated:fluvius-local-production-municipality"],
    suppressRelatedTool:true,
    why:"Fluvius publishes connected distributed-generation installation counts and installed apparent capacity in kVA by snapshot, municipality, distribution operator and technology. Select ZONNE-ENERGIE for solar installations.",
    caveat:"Flemish Fluvius network only, not a Belgian or Walloon registry. Installation counts are not individual panel counts or household adoption rates; installed kVA is not generated kWh. Verify the reporting date and municipality/DSO aggregation before summing."
  },
  {
    need:"solar power",
    when:[["solar","zonne","zonnepanelen","zonnepaneel","zonnestroom","photovoltaic","photovoltaique","fotovoltaisch","pv","solaire"]],
    unlessExact:["municipality","municipalities","municipal","gemeente","gemeenten","commune","communes","locality","localite","recycling","recyclage","waste","afval","thermal","thermique","thermisch","potential","potentiel","potentieel","irradiance","radiation","instraling","subsidy","subsidies","subsides","subsidie","premie","premies","prime","primes","financing","financement","financiering","cost","costs","prix","kosten","price","prices","tariff","tariffs","tarif","tarifs","tarieven"],
    ids:[ELIA_SOLAR_CURRENT],
    why:"Elia publishes national photovoltaic production estimates. ODS210 replaced ODS087 on 26 October 2026; ODS209 is the successor historical series.",
    caveat:"Elia's figures are upscaled estimates. Filter the national total rather than summing overlapping TSO, DSO and Total dimensions. The local installation stock is a different measure."
  },
  {
    need:"consumer prices and inflation",
    when:[["inflation","inflatie","cpi","consumptieprijzen","consumptieprijsindex","consumentenprijzen","consumentenprijsindex","gezondheidsindex","indexation","indexering"]],
    completeTerms:true,
    unlessExact:["construction","bouwnijverheid","bouw","constructionoutput","industrial","industrie","industry","producer","production","producentenprijzen","afzetprijsindex","house","housing","woning","woningprijzen","immobilier","immobiliers","logement"],
    ids:["curated:statbel-cpi-health"],
    why:"Statbel calculates the official consumer price index and the health index used for wage and rent indexation.",
    caveat:null
  },
  {
    need:"childcare",
    covers:["plaats","plaatsen","places","capacity","capaciteit","capacite","municipality","municipalities","gemeente","gemeenten","commune","communes"],
    when:[["childcare","kinderopvang","creche","creches","opvang","daycare"]],
    completeTerms:true,
    ids:["curated:opgroeien-childcare-capacity-2026","curated:opgroeien-childcare-coverage-2026"],
    why:"Agentschap Opgroeien licenses childcare in Flanders and publishes capacity and coverage per municipality.",
    caveat:"Covers Flanders and Dutch-speaking Brussels; ONE publishes for French-speaking Wallonia and Brussels."
  },
  {
    need:"bicycle counts",
    when:[["bike","bikes","bicycle","bicycles","fiets","fietsen","velo","velos","cycling","cyclists"],["count","counts","counter","counters","telling","tellingen","comptage","comptages"]],
    ids:["curated:awv-bike-counts-monthly","curated:brussels-bike-counts"],
    why:"The Flemish roads agency (AWV) and Brussels Mobility run the permanent automatic bicycle counters.",
    caveat:null
  }
];

const norm=s=>String(s??"").normalize("NFKD").replace(/[̀-ͯ]/g,"").toLowerCase();
const close=(a,b)=>a===b||(a.length>=5&&b.length>=5&&(a.startsWith(b)||b.startsWith(a)));

// Distinguish an aggregate statistical population from a VAT identifier lookup.
// Only exact reviewed terms are used here; symmetric prefixes would make
// "VAT number" indistinguishable from "number of VAT-registered enterprises".
export function vatStatisticsIntent(queryWords,{referenceYear=null}={}){
  const words=queryWords.map(norm),has=(...terms)=>terms.some(t=>words.includes(t));
  const compound=has("btwplichtig","btwplichtige","btwplichtigen","btw-plichtig","btw-plichtige","btw-plichtigen");
  const vat=compound||has("vat","btw","tva");
  const statCue=has("monthly","annual","yearly","maandelijks","maandelijkse","maandevolutie","jaarlijks","jaarlijkse","mensuel","mensuelle","mensuels","mensuelles","annuel","annuelle","number","count","counts","aantal","nombre","statistics","statistiek","statistieken","statistiques");
  const vatUnit=has("plichtigen","assujettis","assujetties")||(statCue&&has("unit","units","unite","unites","eenheid","eenheden"));
  const entity=compound||vatUnit||has("enterprise","enterprises","company","companies","onderneming","ondernemingen","ondernemers","entreprise","entreprises");
  const subject=compound||vatUnit||has("registered","subject","plichtig","plichtige","plichtigen","assujetti","assujettie","assujettis","assujetties");
  if(!vat||!entity||!subject)return null;
  const joined=words.join(" ");
  if(/\b(?:vat|btw|tva|enterprise|company|registration|unit|ondernemings|onderneming|entreprise) (?:number|numbers|nummer|nummers|numero|numeros)\b/.test(joined)||
    has("lookup","verify","validation","valider","opzoeken","controleren","vies","btwnummer","ondernemingsnummer","kbo","bce"))return null;
  if(has("bankruptcy","bankruptcies","faillissement","faillissementen","faillite","faillites","survival","survivals","overleving","survie","migration","migrations","migratie","establishment","establishments","vestigingseenheden","etablissements","exempt","exonerees","vrijgesteld"))return null;
  const classifications=new Set(),years=new Set();
  for(let i=0;i<words.length;i++)if(/^(?:19|20)\d{2}$/.test(words[i])){
    const n=Number(words[i]);
    if(["nace","nacebel","nace-bel"].includes(words[i-1])||(words[i-1]==="bel"&&words[i-2]==="nace"))classifications.add(n);
    else years.add(n);
  }
  const classification=classifications.size===1?[...classifications][0]:null;
  const year=years.size===1?[...years][0]:null;
  const monthly=has("monthly","maandelijks","maandelijkse","maandevolutie","mensuel","mensuelle","mensuels","mensuelles");
  const early=monthly&&has("30")&&has("days","dagen","jours");
  const legal=has("legal","rechtsvorm","rechtsvormen","juridique","juridiques");
  const employer=has("employer","employment","werknemersklasse","werkgeversklasse","taille","employeur","employeurs","effectif","effectifs");
  const unsupported=years.size>1||[...classifications].some(n=>![2008,2025].includes(n))||(monthly&&classifications.size>1);
  const requestedYear=year??referenceYear;
  // Only an explicitly regional + section-level statistical question may be
  // routed to the reviewed table. Named municipalities inside a region are not
  // a reason to silently replace their geography with a regional subtotal.
  const region=has("region","regions","regionale","regio","regios","gewest","gewesten","gewestelijk","regionaux","regionales","regional","regionals");
  const sector=has("sector","sectors","sectoren","secteur","secteurs","section","sections","sectie","secties","nace","nacebel","nace-bel");
  const finer=has("municipality","municipalities","municipal","gemeente","gemeenten","commune","communes","province","provinces","provincie","provincies","arrondissement","arrondissements","district","districts","city","cities","stad","steden","ville","villes","postcode","postal","street","straat","division","divisions","divisie","subsector","subsectors","subsectoren","sous","class","classes","klasse","klassen","code","codes","detail","detailed","detaille","detaillee");
  const detailedCode=words.some((w,i)=>/^\d{2,4}$/.test(w)&&!["2008","2025"].includes(w)&&["nace","nacebel","nace-bel","bel"].includes(words[i-1]));
  const otherMeasure=has("rate","rates","percentage","ratio","taux","graad","turnover","revenue","omzet","chiffre","affaires","profit","profits","winst","benefice","employment","employees","jobs","emplois","werknemers","growth","groei","croissance","density","dichtheid","densite");
  const regional=region&&sector&&!finer&&!detailedCode&&!otherMeasure&&!legal&&!employer&&!monthly&&classifications.size<=1&&classification!==2008&&(requestedYear==null||requestedYear===2025);
  const kind=unsupported?"vatseriesintent":early?"vatmonthlyearlyintent":monthly?(classification===2008||(!requestedYear&&classification!==2025)?"vatmonthlyintent":"vatmonthlynewintent"):
    regional?"vatregionalintent":legal&&!employer?"vatannuallegalintent":employer&&!legal?"vatannualemployerintent":"vatannualintent";
  return {kind,year,classification,monthly,unsupported};
}

// Match only broad, whole-series discovery, not a local unit/layer question.
export function regionalModelIntent(queryWords){
  const words=queryWords.map(norm),has=(...terms)=>terms.some(t=>words.includes(t));
  const geological=["geological","geologisch","geologische","geologique"];
  const hydro=["hydrogeological","hydrogeologisch","hydrogeologische","hydrogeologique"];
  const region=["vlaanderen","vlaamse","flanders","flemish","flandre","flamand","flamande","dov"];
  const allowed=new Set([...geological,...hydro,...region,"3d","model","models","modele","modeles","ondergrond","subsurface","sous","sol","lagenmodel","layer","current","latest","actueel","actuele","huidig","huidige","nieuwste","recent","recente","actuel","actuelle","dernier","derniere","le","la","de","van","of","the","in","du","des","en","for","pour","welk","welke","which","what","quel","quelle","est","is"]);
  if(!words.every(w=>allowed.has(w))||!has("3d")||!has("model","models","modele","modeles","lagenmodel")||!has(...region)||has(...geological)===has(...hydro))return null;
  return has(...hydro)?"hydrogeologicalmodelintent":"geologicalmodelintent";
}

// Decimal model version suffixes are meaningful identifiers, not words.
const MODEL_IDS=Object.freeze({
  "g3dv2":"harvest:dov:series:g3dv2",
  "g3dv3":"harvest:dov:series:g3dv3",
  "g3dv3.1":"harvest:dov:series:g3dv3_1",
  "h3dv2":"harvest:dov:series:h3d",
  "h3dv2.1":"harvest:dov:series:h3dv2_1"
});
export function explicitModelVersion(query){
  const key=norm(query).trim();
  if(!/^[gh]3dv\d+(?:\.\d+)?$/.test(key))return null;
  return {version:key,id:MODEL_IDS[key]??null};
}

// Split only reviewed compounds that identify distinct analytical measures.
function authorityWords(queryWords){
  return [...new Set(queryWords.map(norm).filter(w=>w.length>=2).flatMap(w=>{
    if(/^(?:werkloosheidsgraad|werkloosheidsgraden|werkloosheidspercentages?)$/.test(w))return [w,"werkloosheid","graad"];
    if(/^(?:faillissementsgraad|faillissementsgraden|faillissementspercentages?)$/.test(w))return [w,"faillissementen","graad"];
    if(/^bevolkingsdichthe(?:id|den)$/.test(w))return [w,"bevolking","dichtheid"];
    if(/^(?:elektriciteitsverbruik|stroomverbruik)$/.test(w))return [w,"elektriciteit","verbruik"];
    if(/^(?:gasverbruik|aardgasverbruik)$/.test(w))return [w,"gas","verbruik"];
    if(/^voedselinspecties?$/.test(w))return [w,"voedsel","inspectie"];
    if(w==="densities")return [w,"density"];
    if(w==="densites")return [w,"densite"];
    return [w];
  }))];
}
// Reviewed, narrowly scoped PV stock/capacity discovery. No inference from
// general solar, roof potential, recycling, subsidies, generated energy,
// household adoption, forecasts or arbitrary extra qualifiers.
// Query words come from the accent-folded, stopword-free tokenizer.
const PV_WORDS=new Set(["photovoltaic","photovoltaics","photovoltaique","photovoltaiques","fotovoltaisch","fotovoltaische","zonnepanelen","zonnepaneel","pv"]);
const PV_LOCAL=new Set(["municipality","municipalities","municipal","gemeente","gemeenten","gemeentelijk","commune","communes","communal","communale","locality","localities","localite","localites"]);
const PV_REGIONS={
  flanders:["flanders","vlaanderen","flandre","flemish","vlaams","vlaamse","fluvius"],
  wallonia:["wallonia","wallonie","walloon","waals","waalse","wallonne","ores"],
  brussels:["brussels","brussel","bruxelles","brussels-capital","brugel","sibelga","hoofdstedelijk","capitale"],
  belgium:["belgium","belgie","belgique","national","nationaal","nationale","belgian","belgisch","belgische","belge"]
};
const PV_STOCK=new Set(["installation","installations","installatie","installaties","installed","installe","installee","installees","geinstalleerd","geinstalleerde","capacity","capacite","vermogen","puissance","power","stock","parc","aantal","number","nombre","count","counts","kw","kva","mw","mva","total","totale","totaux","totaal","totale","cumulative","cumulee","cumulatief","cumulatieve","production","productie","electricity","electricite","elektriciteit","solar","solaire","energie","energy","zonne","panels","panelen","panneaux","panel","paneel","region","regions","gewest","capital","capitalregion","capitale"]);
export function municipalPvIntent(queryWords){
  const words=queryWords.map(norm),has=xs=>words.some(w=>xs.has(w));
  if(!has(PV_WORDS)||!has(PV_LOCAL))return null;
  const regionWords=new Set(Object.values(PV_REGIONS).flat());
  const years=words.filter(w=>/^(?:19|20)\d{2}$/.test(w)).map(Number);
  if(new Set(years).size>1||words.some(w=>!PV_WORDS.has(w)&&!PV_LOCAL.has(w)&&!regionWords.has(w)&&!PV_STOCK.has(w)&&!/^(?:19|20)\d{2}$/.test(w)))return null;
  const regions=Object.entries(PV_REGIONS).filter(([,aliases])=>words.some(w=>aliases.includes(w))).map(([region])=>region);
  if(regions.length>1)return null; // cross-region comparisons need explicit separate selections
  const capacity=words.some(w=>["capacity","capacite","vermogen","puissance","power","kw","kva","mw","mva"].includes(w));
  const counts=words.some(w=>["number","nombre","aantal","count","counts"].includes(w));
  const installation=words.some(w=>["installation","installations","installatie","installaties","installed","installe","installee","installees","geinstalleerd","geinstalleerde","stock","parc"].includes(w));
  // Production or electricity alone is a flow, not an installed stock.
  if(words.some(w=>["production","productie","electricity","electricite","elektriciteit"].includes(w))&&!installation&&!capacity&&!counts)return null;
  return {region:regions[0]||"unspecified",measure:capacity&&counts?"both":capacity?"capacity":counts?"installation_count":"stock_and_capacity",year:years[0]??null};
}
export const PV_REGIONAL_SOURCES=Object.freeze({
  flanders:[{id:"curated:fluvius-local-production-municipality",region:"flanders",measure:"connected_installation_count_and_apparent_capacity",capacity_unit:"kVA",scope:"Installations connected to Fluvius distribution networks; snapshot by municipality, DSO and technology.",limit:"Not individual panels, household adoption or generated energy."}],
  wallonia:[
    {id:"harvest:open-data-wallonie-bruxelles:ores-electricite-puissance-des-productions-decentralisees-par-localite-annuel",region:"wallonia",measure:"apparent_capacity",capacity_unit:"MVA",scope:"ORES distribution network, annual locality and technology records.",limit:"Not all Walloon DSOs. Technology classification may select the highest-power installation for a mixed-technology EAN."},
    {id:"harvest:open-data-wallonie-bruxelles:ores-electricite-nombre-de-productions-decentralisees-par-localite-annuel",region:"wallonia",measure:"producer_client_count",scope:"ORES distribution network, annual locality and producer-client counts.",limit:"Clients are not installation or panel counts; not all Walloon DSOs."}],
  brussels:[{id:"national:043c9a7b-b1ff-4982-8c3b-643bed04872f",region:"brussels",measure:"certified_installation_count_and_capacity",scope:"BRUGEL green-electricity statistics, certified installations by municipality and technology.",limit:"Certified installations, not necessarily every grid-connected installation. Confirm units, reporting period and workbook contents; direct download has not been independently profiled.",source_documentation:"https://brugel.brussels/actualites/mise-a-jour-des-donnees-energies-renouvelables-618"}]
});
export function populationDensityIntent(queryWords){
  const words=authorityWords(queryWords);
  return words.some(w=>["population","bevolking","inwoners","habitants","inhabitants"].includes(w))&&
    words.some(w=>["density","densite","dichtheid"].includes(w));
}

// Only reviewed directory-shaped requests; do not turn school statistics,
// specific programme/inspection questions or a named institution into a registry.
export function schoolDirectoryIntent(queryWords){
  const words=new Set(queryWords.map(norm));
  const has=(...xs)=>xs.some(x=>words.has(x));
  if(!has("school","schools","ecole","ecoles","scholen","schoolsites","schoolgebouwen","schooladressen","basisscholen","etablissement","etablissements","onderwijsinstellingen"))return null;
  if(!has("directory","directories","list","lists","liste","listes","annuaire","annuaires","lijst","lijsten","register","registry","adressen","addresses","adresses","schooladressen"))return null;
  if(has("fase","eter","universite","universites","university","universities","hogeschool","hogescholen","superieur","higher","german","deutschsprachige","ostbelgien","germanophone","duitstalige","eupen","kelmis"))return null;
  if(has("number","nombre","aantal","count","counts","statistiques","statistics","statistiek","statistieken","pupils","students","eleves","leerlingen","enrolment","enrollment","inscriptions","inschrijving","results","resultats","resultaten","inspection","inspections","budget","budgets","funding","financement","financiering","performance","rankings","ranking","classement","childcare","kinderopvang","vacancies","vacatures","jobs","emploi","subsidies","subsides","construction","building","buildings","schoolgebouwen"))return null;
  const fr=has("wallonie","wallonia","walloon","waals","waalse","francophone","franstalig","franstalige","francophones","fwb");
  const nl=has("flanders","vlaanderen","flemish","vlaams","vlaamse","nederlandstalig","nederlandstalige","neerlandophone","neerlandophones");
  // Don't silently treat arbitrary additional qualifiers as covered by a
  // broad registry (e.g. accessibility, particular towns or named schools).
  const generic=new Set(["school","schools","ecole","ecoles","scholen","etablissement","etablissements","onderwijsinstellingen","directory","directories","list","lists","liste","listes","annuaire","annuaires","lijst","lijsten","register","registry","adressen","addresses","adresses","schooladressen","primary","secondary","primaire","primaires","secondaire","secondaires","basisscholen","lager","secundair","secundaire","official","officiel","officielle","officiels","officielles","officieel","officiele","all","toutes","tous","alle","enseignement","education","onderwijs","schoolsites"]);
  const geography=new Set(["wallonie","wallonia","walloon","waals","waalse","francophone","franstalig","franstalige","francophones","fwb","flanders","vlaanderen","flemish","vlaams","vlaamse","nederlandstalig","nederlandstalige","neerlandophone","neerlandophones","brussels","brussel","bruxelles","belgium","belgie","belgique","national","nationaal","nationale"]);
  if(![...words].every(w=>generic.has(w)||geography.has(w)))return null;
  if(fr&&!nl)return "schooldirectoryfrench";
  if(nl&&!fr)return "schooldirectoryflemish";
  return "schooldirectorymixed";
}

// Scope-limited catalogue discovery, not an assertion about a particular year's
// numerical observation. Require municipal grain and price subject. Do not
// substitute these statistics for rents, price indices, asking prices or other
// measures. Unknown qualifiers fail closed.
export function municipalPropertyPriceIntent(queryWords){
  const words=new Set(queryWords.map(norm));
  const local=["municipality","municipalities","municipal","gemeente","gemeenten","gemeentelijk","commune","communes","communal","communale"];
  const compound=["vastgoedprijs","vastgoedprijzen","woningprijs","woningprijzen","huizenprijs","huizenprijzen","appartementsprijs","appartementsprijzen"];
  const subject=["house","houses","home","homes","housing","property","properties","real","estate","apartment","apartments","huis","huizen","woning","woningen","vastgoed","appartement","appartementen","immobilier","immobiliers","immobiliere","immobilieres","maison","maisons","logement","logements","appartements"];
  const price=["price","prices","prijs","prijzen","prix","verkoopprijs","verkoopprijzen"];
  const qualifiers=["median","medians","mediane","mediaan","medians","sale","sales","resale","verkoop","vente","ventes","belgium","belgian","belgie","belgisch","belgische","belgique","belge"];
  const any=xs=>xs.some(x=>words.has(x));
  const allowed=new Set([...local,...compound,...subject,...price,...qualifiers]);
  return any(local)&&(any(compound)||any(subject)&&any(price))&&[...words].every(w=>allowed.has(w));
}

/** "taux d'emploi Wallonie", "unemployment rate Belgium": a labour rate for the country, a region or no named place. Any other word (an age, a town, a sex) fails closed. */
export function labourRateIntent(queryWords){
  const words=[...new Set(queryWords.map(norm))],has=xs=>words.some(w=>xs.includes(w));
  const un=["unemployment","werkloosheid","chomage"],em=["employment","emploi","tewerkstelling","werkgelegenheid"],rate=["rate","rates","taux","graad","percentage"];
  const walloon=["wallonia","wallonie","walloon","wallonne","waals","waalse"],place=["belgium","belgie","belgique","flanders","vlaanderen","flandre","flemish","vlaams","vlaamse","flamande","brussels","brussel","bruxelles","region","regions","regio","gewest"],when=["latest","current","actuele","huidige","dernier","actuel"];
  if(has(un)===has(em)||!has(rate)||!words.every(w=>[...un,...em,...rate,...walloon,...place,...when].includes(w)))return null;
  return(has(walloon)?"walloon":"")+(has(un)?"unemployment":"employment")+"rateintent";
}
/** Authorities whose every "when" group is matched by a different query word (and no "unless" word appears). Best first. */
/** Common needs this catalogue does not hold: where the official figures are. Shown beside the partial matches, never instead of an official source we do have. */
export const OFFICIAL_ELSEWHERE=[
  {need:"members of the Chamber of Representatives",when:[["kamerleden","kamerlid","volksvertegenwoordigers"]],unless:["vlaamse","vlaams","waalse"],publisher:"Belgian Chamber of Representatives",url:"https://www.dekamer.be/kvvcr/showpage.cfm?section=/depute&language=nl&cfm=/site/wwwcfm/depute/cvlist54.cfm",note:"The current members of the federal Chamber, by name, party and committee."},
  {need:"COVID-19 cases, hospital admissions and deaths",when:[["covid","corona","coronavirus","covid19"],["cases","case","besmettingen","gevallen","cas","infections","hospitalisations","hospitalisaties","deaths","overlijdens","deces"]],unless:["wastewater","afvalwater","mental","vaccine","vaccin","brussels","brussel","bruxelles"],publisher:"Sciensano (Epistat)",url:"https://epistat.sciensano.be/covid/",note:"The national COVID-19 surveillance dashboard."},
  {need:"hospital beds",when:[["hospital","hospitals","ziekenhuis","ziekenhuizen","hopital","hopitaux","hospitaliers"],["bed","beds","bedden","lit","lits"]],publisher:"FPS Public Health (For a Healthy Belgium)",url:"https://www.healthybelgium.be/en/key-data-in-healthcare/general-hospitals/organisation-en",note:"Accredited hospital beds in Belgium, by type and over time. An accredited bed is not always an available one."},
  {need:"hospital beds",when:[["ziekenhuisbedden","ziekenhuisbed"]],publisher:"FPS Public Health (For a Healthy Belgium)",url:"https://www.healthybelgium.be/en/key-data-in-healthcare/general-hospitals/organisation-en",note:"Accredited hospital beds in Belgium, by type and over time. An accredited bed is not always an available one."},
  {need:"GPs per inhabitant",when:[["huisartsen","huisarts","generalistes","generaliste","gps"]],unless:["gent","ghent","covid"],publisher:"KCE and NIHDI (For a Healthy Belgium)",url:"https://www.healthybelgium.be/en/health-system-performance-assessment/accessibility-of-care/health-workforce-distribution",note:"Practising GPs per 10,000 inhabitants by district, for all of Belgium. Not by municipality."},
  {need:"GPs per inhabitant",when:[["general","family"],["practitioner","practitioners","doctor","doctors"]],unless:["gent","ghent","covid"],publisher:"KCE and NIHDI (For a Healthy Belgium)",url:"https://www.healthybelgium.be/en/health-system-performance-assessment/accessibility-of-care/health-workforce-distribution",note:"Practising GPs per 10,000 inhabitants by district, for all of Belgium. Not by municipality."},
  {need:"municipal finances in Brussels",when:[["municipal","municipality","municipalities","gemeente","gemeenten","gemeentelijke","commune","communes","communal","communales","communaux","lokale"],["finance","finances","financien","debt","debts","dette","dettes","schuld","schulden","budget","budgets","begroting","begrotingen","endettement","comptes"],["brussel","brussels","bruxelles","bruxelloises","brusselse"]],unless:["participatif","participatieve","participatory","compteurs","holidays","household","menages"],publisher:"IBSA (Brussels)",url:"https://ibsa.brussels/themes/finances-publiques/finances-des-communes-bruxelloises",note:"Income and spending of the 19 Brussels municipalities, with historical series."},
  {need:"municipal finances in Flanders",when:[["municipal","municipality","municipalities","gemeente","gemeenten","gemeentelijke","commune","communes","communal","communales","communaux","lokale"],["finance","finances","financien","debt","debts","dette","dettes","schuld","schulden","budget","budgets","begroting","begrotingen","endettement","comptes"],["vlaanderen","vlaamse","flanders","flemish","flandre"]],unless:["participatif","participatieve","participatory","compteurs","holidays","household","menages"],publisher:"Statistiek Vlaanderen",url:"https://www.vlaanderen.be/statistiek-vlaanderen/overheidsfinancien",note:"Spending, income and debt of Flemish municipalities and their welfare centres."},
  {need:"municipal finances in Flanders and Brussels",when:[["municipal","municipality","municipalities","gemeente","gemeenten","gemeentelijke","commune","communes","communal","communales","communaux","lokale"],["finance","finances","financien","debt","debts","dette","dettes","schuld","schulden","budget","budgets","begroting","begrotingen","endettement","comptes"]],unless:["participatif","participatieve","participatory","compteurs","holidays","household","menages","wallonie","wallonia","wallon","wallonnes","waalse"],publisher:"Statistiek Vlaanderen",url:"https://www.vlaanderen.be/statistiek-vlaanderen/overheidsfinancien",note:"Spending, income and debt of Flemish municipalities and their welfare centres.",also:[{"publisher":"IBSA (Brussels)","url":"https://ibsa.brussels/themes/finances-publiques/finances-des-communes-bruxelloises","note":"Income and spending of the 19 Brussels municipalities, with historical series."}]},
  {need:"municipal finances in Brussels",when:[["gemeentefinancien","gemeenteschuld","gemeentebegroting","gemeentebegrotingen"],["brussel","brussels","bruxelles","bruxelloises","brusselse"]],unless:["participatif","participatieve","participatory","compteurs","holidays","household","menages"],publisher:"IBSA (Brussels)",url:"https://ibsa.brussels/themes/finances-publiques/finances-des-communes-bruxelloises",note:"Income and spending of the 19 Brussels municipalities, with historical series."},
  {need:"municipal finances in Flanders",when:[["gemeentefinancien","gemeenteschuld","gemeentebegroting","gemeentebegrotingen"],["vlaanderen","vlaamse","flanders","flemish","flandre"]],unless:["participatif","participatieve","participatory","compteurs","holidays","household","menages"],publisher:"Statistiek Vlaanderen",url:"https://www.vlaanderen.be/statistiek-vlaanderen/overheidsfinancien",note:"Spending, income and debt of Flemish municipalities and their welfare centres."},
  {need:"municipal finances in Flanders and Brussels",when:[["gemeentefinancien","gemeenteschuld","gemeentebegroting","gemeentebegrotingen"]],unless:["participatif","participatieve","participatory","compteurs","holidays","household","menages","wallonie","wallonia","wallon","wallonnes","waalse"],publisher:"Statistiek Vlaanderen",url:"https://www.vlaanderen.be/statistiek-vlaanderen/overheidsfinancien",note:"Spending, income and debt of Flemish municipalities and their welfare centres.",also:[{"publisher":"IBSA (Brussels)","url":"https://ibsa.brussels/themes/finances-publiques/finances-des-communes-bruxelloises","note":"Income and spending of the 19 Brussels municipalities, with historical series."}]},
  {need:"asylum applications and decisions",when:[["asylum","asiel","asile","asielaanvragen","asielzoekers","refugees","vluchtelingen","refugies"]],publisher:"Office of the Commissioner General for Refugees and Stateless Persons (CGRS)",url:"https://www.cgrs.be/en/figures",note:"Monthly figures on applications, decisions and countries of origin."},
  {need:"minimum wages",when:[["minimumloon","minimumlonen"]],publisher:"FPS Employment, Labour and Social Dialogue",url:"https://www.minimumlonen.be/index.html",note:"Minimum wages per joint committee (sector)."},
  {need:"minimum wages",when:[["minimum","minimums","minima"],["wage","wages","loon","lonen","salaire","salaires"]],publisher:"FPS Employment, Labour and Social Dialogue",url:"https://www.salairesminimums.be/index.html",note:"Minimum wages per joint committee (sector), in French; the Dutch version is minimumlonen.be."},
  {need:"vehicles by fuel, electric cars included",when:[["electric","elektrische","electrique","electriques","hybrid","diesel","benzine"],["car","cars","auto","autos","wagen","wagens","voiture","voitures","vehicle","vehicles","voertuigen","vehicules"]],unless:["charging","charge","recharge","laadpalen","laadpunten","laadpaal","stations","bornes"],publisher:"Statbel",url:"https://statbel.fgov.be/en/themes/mobility/traffic/vehicle-stock",note:"Statbel's yearly vehicle stock, with passenger cars by engine type. Check there which geography is published."},
  {need:"fixed broadband and fibre coverage",when:[["broadband","breedband","glasvezel","glasvezelnetwerk","ftth","fttp"]],unless:["mobile","mobiel","mobiele"],publisher:"Belgian Institute for Postal Services and Telecommunications (BIPT)",url:"https://www.bipt-data.be/en/projects/atlas/landline",note:"Map of the download and upload speeds available at an address, by network operator and technology (cable, fibre, DSL)."},
  {need:"fixed broadband and fibre coverage",when:[["internet","fibre","fiber"],["speed","speeds","snelheid","vitesse","debit","coverage","dekking","couverture","optique","optic","optical"]],unless:["mobile","mobiel","mobiele"],publisher:"Belgian Institute for Postal Services and Telecommunications (BIPT)",url:"https://www.bipt-data.be/en/projects/atlas/landline",note:"Map of the download and upload speeds available at an address, by network operator and technology (cable, fibre, DSL)."},
  {need:"farm area, crops and livestock",when:[["landbouwstatistiek","landbouwstatistieken","landbouwoppervlakte","landbouwbedrijven"]],publisher:"Statbel",url:"https://statbel.fgov.be/en/themes/agriculture-fishery/farm-and-horticultural-holdings",note:"Yearly agricultural figures: area by crop, animals and number of holdings, down to the municipality."},
  {need:"farm area, crops and livestock",when:[["landbouw","landbouwbedrijven","agricultural","agriculture","agricole","agricoles","farm","farms","farming","exploitations"],["oppervlakte","area","superficie","superficies","statistiek","statistieken","statistics","statistiques","bedrijven","holdings","number","aantal","nombre"]],unless:["organic","biologische","bio","wind"],publisher:"Statbel",url:"https://statbel.fgov.be/en/themes/agriculture-fishery/farm-and-horticultural-holdings",note:"Yearly agricultural figures: area by crop, animals and number of holdings, down to the municipality."},
  {need:"pupils and students in Flanders",when:[["leerlingen","leerlingenaantallen","pupils","studenten","students"]],unless:["wallonie","wallonia","bruxelles","ukrainian"],publisher:"Flemish Department of Education and Training",url:"https://www.vlaanderen.be/onderwijsprofessionals/regelgeving-data-en-onderzoek/data-en-onderzoek/data",note:"Reports, dashboards and Excel or CSV datasets on Flemish education."},
  {need:"bathing water quality in Flanders",when:[["zwemwater","zwemwaterkwaliteit","zwemplaatsen","bathing","baignade"]],unless:["wallonie","wallonia"],publisher:"Flemish Government",url:"https://www.kwaliteitzwemwater.be/nl",note:"Measured quality of Flemish bathing and recreation water."}
];
export function officialElsewhere(queryWords){
  const words=queryWords.map(norm);
  const m=OFFICIAL_ELSEWHERE.find(e=>!(e.unless||[]).some(u=>words.includes(u))&&e.when.every(g=>words.some(w=>g.includes(w))));
  return m?{need:m.need,publisher:m.publisher,url:m.url,note:m.note+" Not in this catalogue, so not checked here.",...(m.also?{also:m.also}:{})}:null;
}
export function authoritiesFor(queryWords,{max=1,vatIntent=vatStatisticsIntent(queryWords),modelIntent=regionalModelIntent(queryWords),schoolIntent=schoolDirectoryIntent(queryWords),propertyPriceIntent=municipalPropertyPriceIntent(queryWords)}={}){
  const words=authorityWords(queryWords);
  if(schoolIntent)words.push(schoolIntent);
  const labourRate=labourRateIntent(words);if(labourRate)words.push(labourRate);
  if(propertyPriceIntent)words.push("municipalpropertypriceintent");
  if(vatIntent)words.push("vatstatisticalintent",vatIntent.kind);
  if(modelIntent)words.push(modelIntent);
  const out=[];
  for(const a of AUTHORITIES){
    // Exact semantic exclusions must not exclude the shorter parent concept (bevolking).
    if(a.need.startsWith("municipal photovoltaic")&&!municipalPvIntent(words))continue;
    if(a.need==="solar power"&&lifecycleSearchIntent(words.join(" ")).historical)continue;
    if((a.unlessExact||[]).some(u=>words.includes(u))||(a.unless||[]).some(u=>words.some(w=>close(w,u))))continue;
    const used=new Set();let ok=true;
    for(const group of a.when){
      const w=words.find(x=>!used.has(x)&&group.some(g=>!g.includes(" ")&&(a.completeTerms?(x===g||(g.length>=5&&x.startsWith(g))):close(x,g))));
      if(!w){ok=false;break}
      used.add(w);
    }
    if(ok)out.push({a,specificity:a.when.length+(a.sourceRole?1:0)});
  }
  return out.sort((x,y)=>y.specificity-x.specificity).slice(0,max).map(x=>x.a);
}
