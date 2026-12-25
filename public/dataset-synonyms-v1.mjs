// Dutch / French / English concept groups for Belgian open-data search. Words in one group are treated as the same concept.
// Shared by the MCP search (OR within a group, AND across the query's groups) and the browser search. Words are lower-case, accent-free.
export const CONCEPTS=[
  // regions and their adjectives: "geologisch 3D model Vlaanderen" must find "… van de Vlaamse ondergrond" in a title
  ["flanders","vlaanderen","vlaams","vlaamse","flandre","flamand","flamande","flemish"],
  ["wallonia","wallonie","waals","waalse","wallon","wallonne","walloon"],
  ["brussels","brussel","bruxelles","brusselse","bruxellois","bruxelloise"],
  ["gent","ghent","gand"],
  ["municipality","gemeente","gemeenten","commune","communes","municipal","gemeentelijk","communal","stad","ville","city"],
  ["population","bevolking","inwoners","habitants","population","demografie","demographie","demography","census","volkstelling","recensement"],
  ["household","huishouden","huishoudens","menage","menages","gezin","family","families"],
  ["election","elections","verkiezing","verkiezingen","scrutin","vote","stemmen","uitslag","uitslagen"],
  ["parliament","parlement","kamer","chamber","senate","senaat"],
  ["crime","criminaliteit","criminalite","misdrijf","misdrijven","delit","police","politie","politiek","criminal","criminels","feiten"],
  ["accident","ongeval","ongevallen","accidents","verkeersongevallen","road safety","verkeersveiligheid"],
  ["traffic","verkeer","trafic","circulation","telling","tellingen","comptage","counts"],
  ["bicycle","bike","fiets","fietsen","velo","velos","cycling","cyclable","fietspad"],
  ["fietstellingen","fietstelling","fietstelpaal","fietstelpalen","fietstelgegevens"],
  ["parking","parkeren","stationnement","parkings"],
  ["transport","vervoer","mobility","mobiliteit","mobilite","openbaar","public transport","transports"],
  ["train","trein","treinen","rail","spoor","sncb","nmbs","infrabel","station","gare","stations"],
  ["bus","tram","metro","stib","mivb","delijn","lijn","tec","gtfs","timetable","dienstregeling","horaire"],
  ["airport","luchthaven","aeroport","vlucht","flight","aviation"],
  ["unemployment","werkloosheid","chomage","werkzoekenden","jobseekers","demandeurs"],
  ["employment","werkgelegenheid","emploi","jobs","arbeid","travail","labour","labor","werk","work"],
  ["income","inkomen","inkomens","revenu","revenus","wages","loon","salaire","salaires","salary"],
  ["poverty","armoede","pauvrete","risk of poverty","deprivation"],
  ["housing","woning","woningen","logement","logements","wonen","habitat","dwelling","dwellings","huisvesting"],
  ["price","prijs","prijzen","prix","inflation","inflatie","cpi","consumptieprijzen"],
  ["estate","vastgoed","vastgoedprijzen","vastgoedprijs","immobilier","immobiliers","immobiliere","immo","onroerend","onroerende","woningprijzen","huizenprijzen"],
  ["tax","belasting","belastingen","impot","impots","fiscal","fiscaal","taxes","fiscalite"],
  ["budget","begroting","begrotingen","budgets","public finance","overheidsfinancien","finances"],
  ["enterprise","enterprises","company","companies","onderneming","ondernemingen","entreprise","entreprises","kbo","bce","crossroads","kruispuntbank","vkbo","ondernemingsnummer","business","businesses","bedrijf","bedrijven","firm","vat","btw","tva","numero"],
  ["bankruptcy","bankruptcies","faillissement","faillissementen","faillite","faillites","faillissements","insolvency"],
  ["address","adres","adressen","adresse","adresses","locatie","location"],
  ["map","kaart","kaarten","carte","cartes","maps","cartography","geodata","gis","geo","geografisch","geographic","geospatial"],
  ["boundary","boundaries","grenzen","grens","limites","limite","administrative","administratief","administratif"],
  ["parcel","perceel","percelen","parcelle","parcelles","cadastre","kadaster","cadastral","kadastraal"],
  ["building","gebouw","gebouwen","batiment","batiments","buildings","construction","bouw","bouwen"],
  ["land use","bodemgebruik","landgebruik","occupation du sol","landcover","land cover","bodembedekking"],
  ["agriculture","landbouw","agricole","agricultural","farm","farms","boer","boeren","gewas","gewassen","crop","crops","culture","cultures"],
  ["forest","bos","bossen","foret","forets","woodland","forestry","bosbouw"],
  ["nature","natuur","biodiversity","biodiversiteit","biodiversite","species","soorten","especes","fauna","flora","natura"],
  ["soil","bodem","sol","sols","pedology","bodemkaart"],
  ["geology","geologie","geologique","geological","ondergrond","subsurface","borehole","boringen","forages","sondage"],
  ["groundwater","grondwater","eaux souterraines","nappe","aquifer","aquifere","freatisch"],
  ["water","eau","eaux","waterkwaliteit","water quality","qualite eau","rivier","rivieren","river","rivers","riviere","rivieres","waterloop","waterlopen","cours deau"],
  ["flood","overstroming","overstromingen","inondation","inondations","flooding","hoogwater"],
  ["rain","regen","neerslag","precipitation","pluie","rainfall","pluviometrie"],
  ["weather","weer","meteo","temperature","temperatuur","climate","klimaat","climat","kmi","rmi","irm"],
  ["air","lucht","luchtkwaliteit","qualite air","air quality","pollution","vervuiling","uitstoot","emissions","emissies","emission","fijn stof","particulate","pm10","pm25","ozone","ozon"],
  ["noise","geluid","lawaai","bruit","geluidshinder","nuisance"],
  ["energy","energie","energies","electricity","elektriciteit","electricite","strom","gas","gaz","wind","consumption","verbruik","consommation"],
  ["waste","afval","dechets","recycling","recyclage","recyclage","huisvuil","containerpark","recyparc"],
  ["quality","kwaliteit","qualite"],
  // Solar irradiance is not evidence of installed photovoltaic panels.
  ["solar","zonne","solaire"],
  ["zonnepanelen","zonnepaneel","zonnestroom","photovoltaique","photovoltaic","photovoltaics","fotovoltaisch","pv"],
  ["panels","panelen","paneel","panneaux","panneau"],
  ["batteries","battery","batterij","batterijen","thuisbatterij","thuisbatterijen","thuisaccu","batterie","accu","accus","energieopslag","energieopslagsystemen"],
  ["storage","opslag","stockage","energieopslag","opslagsystemen"],
  ["home","thuis","domestic","residential","domicile","particulier","particuliers","huishoudelijk"],
  ["environment","milieu","environnement","environmental","ecologie","ecology"],
  ["health","gezondheid","sante","zorg","soins","care","healthcare","gezondheidszorg"],
  ["hospital","ziekenhuis","ziekenhuizen","hopital","hopitaux","hospitals"],
  ["vaccination","vaccinatie","vaccin","vaccins","vaccine","vaccines","covid","corona","coronavirus"],
  ["disease","ziekte","ziektes","maladie","maladies","cancer","kanker","diabetes","infection","infectie"],
  ["death","sterfte","mortalite","mortality","overlijden","deces","deaths","doodsoorzaken","causes"],
  ["birth","geboorte","geboortes","naissance","naissances","births","fertility","vruchtbaarheid","natalite"],
  ["school","scholen","ecole","ecoles","onderwijs","enseignement","education","educatie","schools","leerlingen","eleves","pupils","students","studenten"],
  ["university","universiteit","universite","hogeschool","hautes ecoles","higher education","hoger onderwijs"],
  ["childcare","kinderopvang","accueil","creche","creches","opvang","petite enfance"],
  ["culture","cultuur","musee","musea","museum","museums","erfgoed","patrimoine","heritage","bibliotheek","bibliotheque","library"],
  ["sport","sports","sportinfrastructuur","sportaccommodaties"],
  ["tourism","toerisme","tourisme","hotel","hotels","overnachtingen","nuitees","accommodation","logies"],
  ["migration","migratie","immigration","immigratie","asile","asiel","asylum","nationality","nationaliteit","nationalite","foreigners","vreemdelingen","etrangers"],
  ["language","taal","taalgebruik","langue","langues","languages"],
  ["age","leeftijd","age","ages","leeftijdsgroepen","groupes dage","senior","ouderen","elderly","youth","jongeren","jeunes"],
  ["gender","geslacht","sexe","sex","genre","women","vrouwen","femmes","men","mannen","hommes"],
  ["postcode","postal","postnummer","postcodes","code postal","codes postaux"],
  ["road","weg","wegen","route","routes","straat","straten","rue","rues","street","streets","road network","wegennet","reseau routier","wegenregister"],
  ["lighting","verlichting","eclairage","street lighting"],
  ["internet","broadband","breedband","large bande","telecom","telecommunicatie","mobile","gsm","coverage","dekking","couverture","bipt","bipt"],
  ["security","veiligheid","securite","fire","brandweer","pompiers","emergency","nood","urgence","112"],
  ["justice","justitie","tribunal","rechtbank","courts","hof","prison","gevangenis"],
  ["public procurement","overheidsopdrachten","marches publics","aanbestedingen","tenders","procurement"],
  ["subsidy","subsidie","subsidies","subvention","subventions","grants","toelage"],
  ["civil servants","ambtenaren","fonctionnaires","personeel","personnel","staff"],
  ["sea","zee","mer","noordzee","north sea","kust","coast","cote","maritime","marine","haven","port","havens","ports"],
  ["shipping","scheepvaart","navigation","vaart","vessel","schepen","navires","inland waterway","binnenvaart"],
  ["border","grens","frontiere","cross-border","grensarbeiders","frontaliers","commuting","pendel","pendelaars","navetteurs"]
];

const norm=s=>String(s??"").normalize("NFKD").replace(/[̀-ͯ]/g,"").toLowerCase();
export const isPhotovoltaicTerm=word=>/^(?:zonnepaneel|zonnepanelen|zonnestroom|photovoltaiques?|photovoltaics?|fotovoltaisch(?:e)?|pv)$/.test(norm(word));
// Index key for a reviewed multilingual concept. Never index the ambiguous
// acronym PV in a non-energy record (e.g. procès-verbal).
export const PV_CONCEPT_KEY="~pvconcept";
export const photovoltaicEvidence=(word,topic)=>isPhotovoltaicTerm(word)&&(norm(word)!=="pv"||topic==="energy");
const matchesMember=(member,t)=>member===t||(t.length>=5&&member.startsWith(t))||(member.length>=5&&t.startsWith(member));

/** Equivalent single words for one query word (the word itself first). Short words only match exactly. Multi-word members
 *  ("air quality", "risk of poverty") are skipped: split into words they would make "air" match water quality and "poverty" match "risk". */
export function expandWord(word,concepts=CONCEPTS){
  const t=norm(word).trim(),out=new Set([t]);
  if(!t)return[];
  // Exact inflections: the prefix index only stores prefixes of 7+ letter
  // words, so plural "reports" cannot otherwise find a singular "report".
  // Keep reporting processes and annual reports distinct from each other.
  for(const forms of [["report","reports"],["rapport","rapports"],["verslag","verslagen"],["jaarverslag","jaarverslagen"]]){
    if(forms.includes(t))for(const form of forms)out.add(form);
  }
  for(const group of concepts){
    if(!group.some(m=>!m.includes(" ")&&(isPhotovoltaicTerm(t)?isPhotovoltaicTerm(m)&&matchesMember(m,t):matchesMember(m,t))))continue;
    for(const m of group)if(!m.includes(" ")&&m.length>=2)out.add(m);
  }
  // Broad solar queries may include photovoltaic applications; the reverse
  // is deliberately not true. Preserve generic solar recall without treating
  // irradiance as evidence of installed panels.
  if(["solar","solaire","zonne"].includes(t))for(const m of ["photovoltaic","photovoltaics","photovoltaique","fotovoltaisch","zonnepaneel","zonnepanelen","zonnestroom","pv"])out.add(m);
  return[...out].slice(0,24);
}


// Reviewed multilingual compound concepts. Index full phrases, not their component
// words: food safety must not match bicycle safety, nor slaughter match gender.
// Publisher aliases are evidence about the publisher field, never about a
// third-party description mentioning that institution.
const FASFC_NAMES=["fasfc","favv","afsca","favv fasfc","favv afsca","afsca favv",
 "federal agency for the safety of the food chain",
 "federaal agentschap voor de veiligheid van de voedselketen",
 "agence federale pour la securite de la chaine alimentaire",
 "foderalagentur fur die sicherheit der nahrungsmittelkette","fasnk"];
const AWV_NAMES=["awv","agentschap wegen en verkeer","flemish roads and traffic agency","flemish roads agency","agence flamande des routes et de la circulation"];
const REVIEWED_CONCEPTS=[
 // Everyday subjects that portals title in one language only, or whose words resemble another subject (stations/stationnement, lucht/luchtfoto).
 {term:"nursinghomeconcept",key:"~nursinghomeconcept",aliases:["nursing homes","nursing home","rusthuis","rusthuizen","woonzorgcentrum","woonzorgcentra","maison de repos","maisons de repos","retirement homes"],queryOnlyAliases:["ouderenvoorzieningen","care homes"]},
 {term:"heatpumpconcept",key:"~heatpumpconcept",aliases:["heat pump","heat pumps","warmtepomp","warmtepompen","pompe a chaleur","pompes a chaleur"]},
 {term:"streetlightingconcept",key:"~streetlightingconcept",aliases:["street lighting","street lights","public lighting","openbare verlichting","straatverlichting","eclairage public"],evidence:["des luminaires"]},
 {term:"swimmingpoolconcept",key:"~swimmingpoolconcept",aliases:["swimming pool","swimming pools","zwembad","zwembaden","piscine","piscines"]},
 {term:"milkproductionconcept",key:"~milkproductionconcept",aliases:["milk production","melkproductie","production laitiere"],queryOnlyAliases:["milk","melk","lait"],evidence:["milk and cream collected","milk and milk product statistics"]},
 {term:"trainpassengerconcept",key:"~trainpassengerconcept",aliases:["train passengers","treinreizigers","voyageurs en train"],queryOnlyAliases:["passengers per station","reizigers per station","aantal reizigers per station","voyageurs par gare","passagers par gare"],evidence:["voyageurs montes en gare"]},
 {term:"surnameconcept",key:"~surnameconcept",aliases:["surname","surnames","familienamen","familienaam","achternamen","noms de famille","nom de famille"]},
 {term:"firstnameconcept",key:"~firstnameconcept",aliases:["first names","voornamen","prenoms"],queryOnlyAliases:["baby names","babynamen"]},
 {term:"municipalelectionconcept",key:"~municipalelectionconcept",aliases:["municipal elections","local elections","gemeenteraadsverkiezingen","elections communales"],queryOnlyAliases:["gemeenteverkiezingen"],evidence:["elections of municipal councils"]},
 {term:"publicdebtconcept",key:"~publicdebtconcept",aliases:["public debt","government debt","staatsschuld","overheidsschuld","dette publique"],queryOnlyAliases:["national debt","dette de l etat"]},
 {term:"marketplaceconcept",key:"~marketplaceconcept",aliases:["street markets","weekmarkt","weekmarkten","openbare markten","marches de plein air","marches alimentaires","marches annuels"],queryOnlyAliases:["markten","weekly markets","food markets","marches hebdomadaires"],evidence:["les marches"]},
 {term:"theatreconcept",key:"~theatreconcept",aliases:["theatre","theatres","theater","theaters"],queryOnlyAliases:["schouwburgen"]},
 {term:"cemeteryconcept",key:"~cemeteryconcept",aliases:["cemetery","cemeteries","begraafplaats","begraafplaatsen","kerkhof","kerkhoven","cimetiere","cimetieres"]},
 {term:"influenzaconcept",key:"~influenzaconcept",aliases:["influenza","griep","grippe"],queryOnlyAliases:["flu"]},
 {term:"suicideconcept",key:"~suicideconcept",aliases:["suicide","suicides","zelfdoding","zelfdodingen","zelfmoord"]},
 {term:"disabilityconcept",key:"~disabilityconcept",aliases:["personen met een handicap","personnes handicapees","personnes en situation de handicap","persons with disabilities","gezondheidsproblemen of handicap"],queryOnlyAliases:["people with disabilities"]},
 {term:"droughtconcept",key:"~droughtconcept",aliases:["drought","droughts","droogte","secheresse","secheresses"],evidence:["droogtestudie"]},
 {term:"hydrogenconcept",key:"~hydrogenconcept",aliases:["hydrogen refuelling stations","hydrogen refueling stations"],queryOnlyAliases:["hydrogen","waterstof","hydrogene"]},
 {term:"recyclingparkconcept",key:"~recyclingparkconcept",aliases:["recycling park","recycling parks","recyclagepark","recyclageparken","containerpark","containerparken","recyparc","recyparcs","recypark","parc a conteneurs","parcs a conteneurs"]},
 {term:"cashmachineconcept",key:"~cashmachineconcept",aliases:["cash machines","geldautomaat","geldautomaten","bankautomaten","guichets automatiques bancaires","distributeurs de billets"],queryOnlyAliases:["atm","atms","bancontact automaten"]},
 {term:"dogconcept",key:"~dogconcept",aliases:["dog areas","hondenweide","hondenweiden","hondentoilet","hondentoiletten"],queryOnlyAliases:["dog","dogs","hond","honden","chien","chiens"],evidence:["pour chiens","de chiens et de chats","chiens admis"]},
 {term:"meatconsumptionconcept",key:"~meatconsumptionconcept",aliases:["meat consumption","vleesconsumptie","consommation de viande"],evidence:["supply balance sheets for meat"]},
 {term:"waveheightconcept",key:"~waveheightconcept",aliases:["wave height","golfhoogte","hauteur des vagues","hauteur de vagues"],queryOnlyAliases:["golven"]},
 {term:"drinkingfountainconcept",key:"~drinkingfountainconcept",aliases:["drinking fountains","drinking fountain","drinkfonteinen","drinkfontein","drinkwaterplekken","drinkwaterfonteinen","fontaines a eau potable"],queryOnlyAliases:["fontaines a eau","tap water points"]},
 {term:"bridgeconcept",key:"~bridgeconcept",aliases:["bridges","bruggen"],queryOnlyAliases:["ponts"]},
 {term:"elevationmodelconcept",key:"~elevationmodelconcept",aliases:["digital elevation model","digital terrain model","digital surface model","digitaal hoogtemodel","digitaal terreinmodel","hoogtemodel","modele numerique de terrain","modele numerique de surface"],queryOnlyAliases:["elevation","hoogtekaart"]},
 {term:"refugeeconcept",key:"~refugeeconcept",aliases:["refugees","vluchtelingen"],queryOnlyAliases:["refugee","refugies"]},
 {term:"windturbineconcept",key:"~windturbineconcept",aliases:["windturbine","windturbines","windmolen","windmolens","windmolenpark","windmolenparken","wind turbine","wind turbines","eolienne","eoliennes"],queryOnlyAliases:["windpark","windparken","wind farm","wind farms","parc eolien","parcs eoliens"]},
 {term:"livestockconcept",key:"~livestockconcept",aliases:["livestock","veestapel","veestapels","cheptel","cheptels"],queryOnlyAliases:["pig population","cattle population","number of pigs","number of cows","aantal varkens","aantal koeien","aantal runderen","varkensstapel","rundveestapel","nombre de vaches","nombre de porcs"]},
 {term:"lifeexpectancyconcept",key:"~lifeexpectancyconcept",aliases:["life expectancy","life tables","levensverwachting","sterftetafels","esperance de vie","tables de mortalite"]},
 {term:"museumconcept",key:"~museumconcept",aliases:["museum","museums","musea","musee","musees"]},
 {term:"publiclibraryconcept",key:"~publiclibraryconcept",aliases:["public library","public libraries","bibliotheek","bibliotheken","bibliotheque","bibliotheques"],queryOnlyAliases:["library","libraries"]},
 {term:"playgroundconcept",key:"~playgroundconcept",aliases:["playground","playgrounds","speelplein","speelpleinen","speelpleinlocaties","speeltuin","speeltuinen","speelterrein","speelterreinen","aire de jeux","aires de jeux","aires jeux","plaine de jeux","plaines de jeux"]},
 {term:"publicparkconcept",key:"~publicparkconcept",aliases:["public parks","city parks","parks and gardens","stadsparken","parken","parcs et jardins","parcs publics"]},
 {term:"streetnameconcept",key:"~streetnameconcept",aliases:["street name","street names","straatnaam","straatnamen","nom de rue","noms de rue","noms de rues","noms des rues"]},
 {term:"aerialphotoconcept",key:"~aerialphotoconcept",aliases:["aerial photo","aerial photos","aerial photograph","aerial photographs","aerial photography","aerial imagery","aerial images","luchtfoto","luchtfotos","luchtfoto s","orthofoto","orthofotos","orthofoto s","orthofotomozaiek","orthophoto","orthophotos","photo aerienne","photos aeriennes","photographies aeriennes"]},
 {term:"firestationconcept",key:"~firestationconcept",aliases:["fire station","fire stations","brandweerkazerne","brandweerkazernes","brandweerpost","brandweerposten","caserne de pompiers","casernes de pompiers","caserne des pompiers"]},
 {term:"foreigntradeconcept",key:"~foreigntradeconcept",aliases:["foreign trade","external trade","international trade in goods","buitenlandse handel","commerce exterieur"],queryOnlyAliases:["import export","export import","imports and exports","exports and imports","invoer en uitvoer","uitvoer en invoer","import en export","importations et exportations","exportations et importations"]},
 {term:"jobvacancyconcept",key:"~jobvacancyconcept",aliases:["job vacancy","job vacancies","vacature","vacatures","offre d emploi","offres d emploi","emplois vacants"],queryOnlyAliases:["vacancy","vacancies"]},
 {term:"transmitterantennaconcept",key:"~transmitterantennaconcept",aliases:["zendantenne","zendantennes","zendmast","zendmasten","gsm mast","gsm masten","antennes emettrices","antennes gsm","antenne gsm","transmitter antennas","mobile phone masts","cell towers"],queryOnlyAliases:["5g antenna","5g antennas","5g antennes","5g masten"]},
 {term:"earthquakeconcept",key:"~earthquakeconcept",aliases:["earthquake","earthquakes","aardbeving","aardbevingen","seisme","seismes","tremblement de terre","tremblements de terre","seismicity","seismic zoning"]},
 {term:"mayorconcept",key:"~mayorconcept",aliases:["mayor","mayors","burgemeester","burgemeesters","bourgmestre","bourgmestres"]},
 {term:"pharmacyconcept",key:"~pharmacyconcept",aliases:["pharmacy","pharmacies","apotheek","apotheken","pharmacie"]},
 {term:"hospitalsconcept",key:"~hospitalsconcept",aliases:["hospitals","ziekenhuizen","hopitaux"],queryOnlyAliases:["hospital list","list hospitals","list of hospitals","hospitals list","lijst ziekenhuizen","liste des hopitaux"]},
 // Keep hazard, risk, station inventories and measured observations distinct.
 {"term":"floodriskconcept","key":"~floodriskconcept","aliases":["flood risk","risque d inondation","risques d inondation","overstromingsrisico","overstromingsrisicokaart","flood risk map","flood risk maps"]},
 {"term":"treeinventoryconcept","key":"~treeinventoryconcept","aliases":["tree inventory","inventory of trees","bomeninventaris","inventaris van bomen","bomenbestand","inventaire des arbres","inventaire arboricole","inventaire des arbres publics","public tree inventory"],"queryOnlyAliases":["trees","bomen"],"evidence":["locaties bomen","municipal trees","arbres geres par","bomen beheerd door","trees managed by","inventaire des arbres d alignement","inventaris straatbomen"]},
 {"term":"groundwaterlevelconcept","key":"~groundwaterlevelconcept","aliases":["groundwater levels","groundwater level","groundwater level monitoring","grondwaterstanden","grondwaterstand","grondwaterpeil","grondwaterpeilen","niveau des eaux souterraines","niveaux des eaux souterraines","niveau piezometrique","niveaux piezometriques","suivi piezometrique"]},
 {"term":"environmentalpermitconcept","key":"~environmentalpermitconcept","aliases":["environmental permits","environmental permit","environmental permit applications","permis environnement","permis d environnement","permis environnementaux","milieuvergunning","milieuvergunningen","milieuvergunningsaanvragen"],"evidence":["inventory of the environmental permits","environmental permit applications"]},
 {"term":"noisestationconcept","key":"~noisestationconcept","aliases":["noise monitoring stations","noise monitoring network","noise sensors","capteurs de bruit","reseau de mesure du bruit","stations de mesure du bruit","geluidsmeetnet","geluidsmeetstations","geluidsmeters"]},
 {"term":"noiseobservationconcept","key":"~noiseobservationconcept","aliases":["noise measurements","measured noise levels","noise observations","mesures de bruit","mesures acoustiques","niveaux sonores mesures","geluidsmetingen","gemeten geluidsniveaus"],"evidence":["measured noise levels by station","releves acoustiques"]},
 {"term":"surfacewaterqualityconcept","key":"~surfacewaterqualityconcept","aliases":["surface water quality","quality of surface water","qualite des eaux de surface","qualite eaux de surface","oppervlaktewaterkwaliteit","kwaliteit van oppervlaktewater"],"evidence":["quality monitoring of surface waters","surveillance de la qualite chimique et physico chimique des eaux de surface","surveillance de la qualite biologique des eaux de surface","physico chemical status of surface water","surface water and groundwater quality monitoring"]},
 {"term":"groundwaterqualityconcept","key":"~groundwaterqualityconcept","aliases":["groundwater quality","quality of groundwater","grondwaterkwaliteit","kwaliteit van grondwater","qualite des eaux souterraines","qualite eaux souterraines"],"evidence":["groundwater quality monitoring","physico chemical status of surface water and groundwater","surface water and groundwater quality monitoring"]},
 // Environmental concepts: keep compound subjects distinct from generic pollution, road, soil or heat.
 {"term":"brusselsenvironmentpublisher","key":"~publisherbrusselsenvironment","aliases":["leefmilieu brussel","bruxelles environnement","brussels environment","institut bruxellois pour la gestion de l environnement","brussels instituut voor milieubeheer","ibge"],"publishers":["leefmilieu brussel","bruxelles environnement","brussels environment","institut bruxellois pour la gestion de l environnement","brussels instituut voor milieubeheer","ibge","bim"],"publisherOnly":true},
 {"term":"roadnoiseexposure","key":"~roadnoiseexposure","aliases":["geluidsoverlast wegverkeer","geluidshinder wegverkeer","geluidsbelasting wegverkeer","wegverkeerslawaai","wegverkeersgeluid","bruit routier","bruit du trafic routier","bruit des transports routiers","road traffic noise","road noise","bruit des axes routiers"],"evidence":["geluidsbelastingskaart wegverkeer","geluidsbelastingskaart 2021 wegverkeer"]},
 {"term":"soilconditioninventory","key":"~soilconditioninventory","aliases":["inventaris bodemtoestand","inventaris van de bodemtoestand","inventaire etat du sol","inventaire de l etat du sol","soil condition inventory","soil condtion inventory"],"evidence":["banque de donnees de l etat des sols"]},
 {"term":"floodhazardconcept","key":"~floodhazardconcept","aliases":["overstromingsgevaar","overstromingsgevaarkaart","alea inondation","alea d inondation","aleas d inondation","flood hazard","flood hazard maps","flood hazard map"]},
 {"term":"greenspaceconcept","key":"~greenspaceconcept","aliases":["groene ruimten","groene ruimtes","groenruimten","espaces verts","green spaces"]},
 {"term":"publicgreenspaceconcept","key":"~publicgreenspaceconcept","aliases":["openbare groene ruimten","publiek toegankelijke groene ruimten","espaces verts accessibles au public","espaces verts publics","public green spaces","publicly accessible green spaces"],"evidence":["green spaces and recreational areas in the brussels capital region accessible to the public"]},
 {"term":"noisemonitoringresource","key":"~noisemonitoringresource","aliases":["noisemonitoring"],"queryOnlyAliases":["webnoise"]},
 {"term":"urbanheatconcept","key":"~urbanheatconcept","aliases":["urban heat island","urban heat islands","heat islands","hitte eilanden","stedelijke hitte eilanden","stedelijk hitte eiland","ilots de chaleur","ilot de chaleur","ilots de chaleur urbains","ilot de chaleur urbain"]},
 {"term":"impervioussurfaceconcept","key":"~impervioussurfaceconcept","aliases":["impermeabilisation sols","impermeabilisation des sols","surfaces impermeables","impervious surfaces","impervious surface","soil sealing","bodemafdichting","verharding van de bodem","ondoorlatende oppervlakken"]},
 {"term":"energycertificateconcept","key":"~energycertificateconcept","aliases":["certificats peb","certificat peb","certificats epb","epb certificaten","epb certificaat","epc certificaten","energy performance certificates","energy performance certificate"]},
 {"term":"householdwasteconcept","key":"~householdwasteconcept","aliases":["dechets menagers","dechets des menages","household waste","huishoudelijk afval","huishoudelijke afvalstoffen"]},
 {term:"publieksanitair",key:"~publicsanitation",aliases:["publiek sanitair","openbaar sanitair","openbare toiletten","publieke toiletten","public toilets","public restrooms","toilettes publiques","sanitaires publics"]},
 {term:"lageemissiezone",key:"~lowemissionzone",aliases:["lage emissie zone","lage emissiezone","low emission zone","low emission zones","zone de basses emissions","zones de basses emissions","zone a faibles emissions"],queryOnlyAliases:["lez"]},
 {term:"awv",key:"~publisherawv",aliases:AWV_NAMES,publishers:AWV_NAMES,publisherOnly:true},
 {term:"wegverkeersmetingen",key:"~roadtrafficcounts",aliases:["verkeersintensiteit","verkeerstellingen","verkeersmetingen","traffic counts","road traffic counts","vehicle counts","comptages routiers","comptage routier","intensite du trafic routier"],evidence:["minuutwaarden verkeersmetingen","meten in vlaanderen","road traffic detector","traffic detector live counts","vlaams dataportaal verkeersgegevens"]},
 {term:"wegenwerken",key:"~roadworks",aliases:["wegenwerken","wegwerkzaamheden","roadworks","road works","travaux routiers","travaux de voirie"],evidence:["geplande mobiliteitshinder","planned mobility disruption","actuele wegenwerken","planned roadworks"]},
 {term:"snelheidsregimes",key:"~roadspeedlimits",aliases:["snelheidsregimes","snelheidslimieten","speed limits","speed limit","limitations de vitesse","limites de vitesse"],evidence:["maximum speed","maximale snelheid","snelheidsbeperkingen"]},
 // A named operator is publisher evidence, never a generic energy synonym.
 {term:"fluvius",key:"~publisherfluvius",aliases:["fluvius"],publishers:["fluvius","dataroom fluvius","fluvius system operator"],publisherOnly:true},
 {term:"elia",key:"~publisherelia",aliases:["elia"],publishers:["elia","elia transmission belgium"],publisherOnly:true},
 {term:"onbalansprijs",key:"~imbalanceprice",aliases:["onbalansprijs","onbalansprijzen","imbalance price","imbalance prices","prix de desequilibre","prix du desequilibre","tarif de desequilibre","tarifs de desequilibre","ausgleichsenergiepreis","ausgleichsenergiepreise"]},
 {term:"capaciteitswijzer",key:"~fluviuscapacitymap",aliases:["capaciteitswijzer","fluvius capacity map","fluvius hosting capacity map","carte de capacite fluvius","fluvius kapazitatskarte"]},
 {term:"laadpunten",key:"~evchargingpoints",aliases:["laadpunten","laadpunt","laadpalen","laadpaal","oplaadpunten","oplaadpunt","ev charging points","ev charging stations","charging points","charging stations","bornes de recharge","points de recharge","ladepunkte","ladestationen"]},
 // Qualified distribution-operator questions must not equate measured energy use with production, network assets or capacity.
 {term:"energieverbruiksgegevens",key:"~distributionconsumption",queryPublisher:"fluvius",aliases:["verbruiksgegevens","elektriciteitsverbruik","stroomverbruik","energieverbruik","electricity consumption","electricity use","energy consumption","consommation d electricite","consommation electrique","consommation d energie","stromverbrauch","energieverbrauch"],evidence:["consumption data","verbruiksdata"]},
 // A home-storage query targets the registration source, not generic electricity use or waste collection.
 {term:"energieopslagregister",key:"~gridstorageregister",queryPublisher:"fluvius",aliases:["thuisbatterij","thuisbatterijen","thuisaccu","thuisaccus","energieopslag","energieopslagsystemen","home battery","home batteries","residential batteries","residential battery","home storage","energy storage","energy storage systems","batterie domestique","batteries domestiques","stockage d energie","systemes de stockage d energie","heimspeicher","heimbatterie","heimbatterien","energiespeicher"],evidence:["storage systems connected to the distribution grid","energieopslagsystemen gekoppeld op distributienet"]},
 {term:"distributienetcapaciteit",key:"~distributioncapacity",queryPublisher:"fluvius",aliases:["netcapaciteit","netcongestie","grid capacity","grid congestion","hosting capacity","network capacity","capacite du reseau","congestion du reseau","netzkapazitat","netzengpass"],evidence:["capaciteitswijzer","beschikbare capaciteit op het middenspanningsnet"]},
 {term:"fasfc",key:"~publisherfasfc",aliases:FASFC_NAMES,publishers:FASFC_NAMES,publisherOnly:true},
 {term:"voedselveiligheid",key:"~foodsafety",aliases:["voedselveiligheid","food safety","securite alimentaire","lebensmittelsicherheit","veiligheid van de voedselketen","securite de la chaine alimentaire"],publishers:FASFC_NAMES},
 {term:"slachtstatistieken",key:"~animalslaughter",aliases:["slachtstatistieken","slachtstatistiek","slaughter statistics","animal slaughtering","animal slaughter","slaughtered animals","geslachte dieren","statistiques d abattage","abattages d animaux","animaux abattus","schlachtstatistik","schlachtstatistiken","geschlachtete tiere"]},
 {term:"autocontrole",key:"~foodselfchecking",aliases:["autocontrole","autocontrol","self checking system","self checking systems","self checking certification","systeme d autocontrole","zelfcontrolesysteem","eigenkontrollsystem"]},
 {term:"operatorregistraties",key:"~foodoperatorregistration",aliases:["operator registrations","operator registration","food business registration","food chain operators","geregistreerde operatoren","registratie van operatoren","enregistrement des operateurs","operateurs enregistres","registrierte lebensmittelbetriebe"],evidence:["registered with the fasfc","geregistreerd bij het favv","enregistres aupres de l afsca"]},
 {term:"hygieneinspecties",key:"~foodhygieneinspection",aliases:["food hygiene inspections","food hygiene inspection","food safety inspections","food safety inspection","voedselhygiene inspecties","voedselveiligheidsinspecties","controles d hygiene alimentaire","lebensmittelhygienekontrollen"]},
 {term:"drinkwaterkwaliteit",key:"~drinkingwaterquality",aliases:["drinking water quality","quality of drinking water","quality of water intended for human consumption","drinkwaterkwaliteit","kwaliteit van drinkwater","qualite de l eau potable","qualite des eaux destinees a la consommation humaine","trinkwasserqualitat"]}
];
const phraseText=s=>norm(s).replace(/[^a-z0-9]+/g," ").trim();
const phrasePattern=xs=>new RegExp("\\b(?:"+[...new Set(xs)].sort((a,b)=>b.length-a.length).join("|")+")\\b","g");
const QUERY_ALIASES=new Map(REVIEWED_CONCEPTS.flatMap(r=>[...r.aliases,...(r.queryOnlyAliases||[]),r.term].map(a=>[a,r.term])));
const QUERY_PATTERN=phrasePattern([...QUERY_ALIASES.keys()]);
const QUERY_CONCEPTS=new Map(REVIEWED_CONCEPTS.map(r=>[r.term,r]));
export const FASFC_TITLE_MENTION_KEY="~fasfctitlemention";
const hasPhrase=(text,phrases)=>phrases.some(p=>(" "+text+" ").includes(" "+p+" "));
export const reviewedConceptKey=t=>REVIEWED_CONCEPTS.find(r=>r.term===t)?.key||null;
export function reviewedSearchQuery(query){
  const q=phraseText(query);
  // Whole-query translations of unambiguous German concepts retain the existing
  // authoritative-source logic, without translating arbitrary qualifiers.
  const translations={"bevolkerung nach gemeinde":"population by municipality","bevolkerung pro gemeinde":"population by municipality","zugpunktlichkeit":"train punctuality","luftqualitat":"luchtkwaliteit",
    // only as the whole question: "national parks" and "parcs d'activité" are other subjects
    "disability":"disabilityconcept","handicap":"disabilityconcept","marches":"marketplaceconcept","markets":"marketplaceconcept","parks":"publicparkconcept","parcs":"publicparkconcept"};
  if(Object.hasOwn(translations,q))return translations[q];
  // Longest phrase wins across the entire registry, not merely within a rule.
  // In particular, food safety inspections is not a broad food safety query.
  const out=q.replace(QUERY_PATTERN,phrase=>{
    const term=QUERY_ALIASES.get(phrase),required=QUERY_CONCEPTS.get(term)?.queryPublisher;
    // The French place-name particle in Chapelle-lez-Herlaimont is not an acronym.
    if(phrase==="lez"&&!/(?:^|\s)lez(?:$|\s|[?.!,])/i.test(String(query)))return phrase;
    return required&&!hasPhrase(q,[required])?phrase:term;
  });
  return out!==q?out:query;
}
export function reviewedConceptKeys({title="",description="",publisher=""}={}){
  const t=phraseText(title),d=phraseText(description),p=phraseText(publisher),keys=[];
  for(const r of REVIEWED_CONCEPTS){
    const publisherMatch=!!r.publishers?.includes(p);
    if(publisherMatch||!r.publisherOnly&&(hasPhrase(t,[...r.aliases,r.term,...(r.evidence||[])])||hasPhrase(d,[...r.aliases,r.term,...(r.evidence||[])])))keys.push(r.key);
  }
  // Qualified queries may target an exact title published by a different
  // institution; an unqualified publisher alias still requires publisher identity.
  if(hasPhrase(t,FASFC_NAMES))keys.push(FASFC_TITLE_MENTION_KEY);
  return keys;
}
