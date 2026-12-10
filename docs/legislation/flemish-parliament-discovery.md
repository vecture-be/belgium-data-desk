# Flemish Parliament source discovery

Workstream claim: PR #399 comment 7601288079. Isolated research; no production or public MCP changes.

Official API documentation: https://ws.vlpar.be/e/opendata/api
Publisher reuse declaration: https://www.vlaamsparlement.be/nl/parlementair-werk/dossiers/dossiers/open-data
The publisher declares Modellicentie voor Gratis Hergebruik (version 1.0), requires attribution to Vlaams Parlement, and excludes certain third-party visual material. This is not a blanket legal clearance of attachments or personal data.

Native endpoints independently exposed by the publisher's document pages:
- https://www.vlaamsparlement.be/nl/parlementaire-documenten/parlementaire-initiatieven/1907056 (budget explanation, linked initiatives)
- https://www.vlaamsparlement.be/nl/parlementaire-documenten/parlementaire-initiatieven/558769 (historical adopted text)
- https://www.vlaamsparlement.be/nl/parlementaire-documenten/parlementaire-initiatieven/1806761 (amendment)
- https://www.vlaamsparlement.be/nl/parlementaire-documenten/parlementaire-initiatieven/1038513 (proposal)
- https://www.vlaamsparlement.be/nl/parlementaire-documenten/schriftelijke-vragen/2064688 (written question)

Run python3 scripts/audit-flemish-parliament.py. Offline: --self-test. Fixed HTTPS origin and five reviewed IDs only; bounded bodies, no redirects, strict JSON and duplicate-key rejection. Report schema, numeric identity candidates, hashes and observation times without retaining raw text. No coverage or legal-force assertion. Source schema/identity verification is pending live CI; local DNS failed. Inspect actual logs before mapping source fields. Then implement normalized source identity, document relations, dates and lifecycle as separate evidence roles.
