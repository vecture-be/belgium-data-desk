// Reviewed controls, not a complete relevance judgement set. Reuse only
// existing reviewed metadata and exact-head audit observations; no raw capture.
const C="be:chamber:dossier:56:1580", W="be:walloon-parliament:publication:";
const chamberSource="https://www.lachambre.be/flwb/pdf/56/1580/56K1580001.pdf";
const walloonSource="https://www.odwb.be/explore/dataset/pw_publicationsdetail/";
const audit="https://github.com/vecture-be/belgium-data-desk/actions/runs/48658322710";
export const benchmarkEvidence={reviewedOn:"2026-12-10",foundation:"05bbcd94bc0707c17be93a3b7cfe735b054ef1db",audit,
  chamberSha256:"83fcef793bf3fde281faab9ab6b3b21ecca8659633c9746a74763e4e77055451",
  walloonRawSha256:"2cc2cff14cbf764efc4b5a74eb19b50d438a0255df8e02eb9ce164508e2ad3ba"};
const positive=(id,source,language,query,targets,kind="topic",extra={})=>({id,source,language,query,targets,kind,expect:"searched",evidence:source==="chamber"?chamberSource:walloonSource,...extra});
const boundary=(id,source,language,query,expect)=>({id,source,language,query,targets:[],kind:"boundary",expect,evidence:audit});
export const cases=[
  positive("c-doc-de","chamber","de","DOC 56 1580/001",[C],"identity",{mode:"exact_document"}),
  positive("c-native-fr","chamber","fr","56K1580",[C],"identity",{mode:"exact_dossier"}),
  positive("c-id-nl","chamber","nl",C,[C],"identity",{mode:"exact_dossier"}),
  positive("c-topic-nl","chamber","nl","aftrekbaarheid bedrijfsvoertuigen",[C]),
  positive("c-topic-fr","chamber","fr","déductibilité véhicules société",[C]),
  positive("c-editorial-en","chamber","en","company car tax deductibility",[C],"topic",{mode:"reviewed_editorial_label"}),
  positive("c-editorial-nl","chamber","nl","fiscale aftrekbaarheid bedrijfswagens",[C],"topic",{mode:"reviewed_editorial_label"}),
  positive("w-id-de","walloon","de",W+"53663",[W+"53663"],"identity",{mode:"exact_id"}),
  positive("w-agenda-ref","walloon","de","ODJC 69 (2026-2027)",[W+"53584"],"identity",{mode:"exact_reference"}),
  positive("w-qr-ref","walloon","nl","QR 7 (2026-2027)",[W+"53660"],"identity",{mode:"exact_reference"}),
  positive("w-budget-fr","walloon","fr","budget général des dépenses 2027",[W+"53663"],"topic",{equivalence:"budget"}),
  positive("w-budget-nl","walloon","nl","algemene uitgavenbegroting 2027",[W+"53663"],"topic",{equivalence:"budget",mode:"reviewed_phrase_mapping"}),
  positive("w-budget-en","walloon","en","general expenditure budget 2027",[W+"53663"],"topic",{equivalence:"budget",mode:"reviewed_phrase_mapping"}),
  positive("w-qr-fr","walloon","fr","questions et réponses",[W+"53660"],"topic",{equivalence:"questions"}),
  positive("w-qr-nl","walloon","nl","vragen en antwoorden",[W+"53660"],"topic",{equivalence:"questions",mode:"reviewed_phrase_mapping"}),
  positive("w-qr-en","walloon","en","questions and answers",[W+"53660"],"topic",{equivalence:"questions",mode:"reviewed_phrase_mapping"}),
  positive("w-spatial-fr","walloon","fr","aménagement du territoire pouvoirs locaux",[W+"53584"],"topic",{equivalence:"spatial"}),
  positive("w-spatial-nl","walloon","nl","ruimtelijke ordening lokale besturen",[W+"53584"],"topic",{equivalence:"spatial",mode:"reviewed_phrase_mapping"}),
  positive("w-spatial-en","walloon","en","spatial planning local authorities",[W+"53584"],"topic",{equivalence:"spatial",mode:"reviewed_phrase_mapping"}),
  positive("w-ambiguous-report","walloon","de","RAPPORT  (2021-2022)",[W+"42033",W+"42034",W+"42035"],"ambiguity",{fullExport:true,mode:"exact_reference",observedMultiplicity:37,evidence:audit}),
  positive("w-ambiguous-zero","walloon","fr","DOC 0 (2022-2023)",[W+"44678",W+"43754"],"ambiguity",{fullExport:true,mode:"exact_reference",observedMultiplicity:2,evidence:audit}),
  boundary("c-missing-doc","chamber","en","DOC 56 1580/002","searched_zero"),
  boundary("c-mixed-language","chamber","nl","aftrekbaarheid véhicules","searched_zero"),
  boundary("w-unrelated","walloon","en","general expenditure budget zyxnonexistent","searched_zero"),
  boundary("w-unsupported-de","walloon","de","tierwohl","language_not_supported"),
  boundary("c-unsupported-de","chamber","de","tierwohl","language_not_supported")
];
