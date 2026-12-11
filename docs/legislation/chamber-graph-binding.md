# Chamber graph binding (#464)

Exclusive isolated workstream from fully green b684798. Composes the existing Chamber exact identity search, fixed-origin XML normalizer and canonical relationship graph. No duplicate parser, graph, downloader, or public integration.

## Contract
One normalized observation per explicitly requested dossier reference per input batch. Native graph dossier IDs are literal publisher ID strings (leading zero preserved); document IDs are explicit DOCNR (not constructed from dossier IDs). Namespace be-chamber, edge publisher_lists_document_for_dossier, scope chamber_dossier_xml. Only the single explicit main document is supported. Input report URL, digest, byte count and identity field paths must match; identity validation uses the existing exact dossier search. Unavailable transport and unestablished document identity are distinct; malformed provenance, repeated requested references or native ID collisions fail closed. No PDF identity, subdocument, event, Senate transmission or Gazette relation is inferred. A source-listed main document is not a statement of enactment or legal force. An observation hash is not an approved edition ID.

## Evidence and verification
Baseline live source job [149765869765](https://github.com/vecture-be/belgium-data-desk/actions/runs/48720625060/job/149765869765) observed dossier 56K1580 with native ID 036382 and DOCNR 56K1580001, and nine lifecycle controls including 55K3730. The source control workflow reuses the same existing probe for all ten references and streams normalized results directly to the graph check; no raw captures or personal fields emitted by the new workflow. Offline tests are synthetic and deliberately include a non-001 document and bad identity, source and scope controls. Exact-head new CI and source results pending. Coordinator should connect the new bridge to existing normalized Chamber reports from the corpus workstream, not retain this separate source replay in the foundation's ordinary ingestion pipeline.

Rights, edition activation, broader subdocument identity and complete historical coverage remain unapproved/unestablished. Do not deploy or change the 24-tool public declaration.
