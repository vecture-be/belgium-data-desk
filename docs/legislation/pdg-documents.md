# PDG document evidence (research only)

Claim #423; isolated from shared #399. Reviewed 2026-12-10:
- https://pdg.be/desktopdefault.aspx/tabid-4034/ lists documents currently under discussion **or recently adopted**; presence is not a status.
- The four committee chronicles are tabs 4630–4633. These are editorial listings, not a complete register.
- Document 178 (2026-2027) appears under multiple committees. The verified committee I and II URLs use different view IDs (7319, 7321), same read ID 77467; both detail pages show matching headings and dated workflow rows, including distinct same-day entries. Treat read ID as a portal article identity, not a legal act ID.
- Chronicle I contains reference 9-HH2025-2027 (2026-2027) Nr. 1–9, which must retain part and session. The source path https://pdg.be/desktopdefault.aspx/tabid-4630/8156_read-77318/ was visible in the list but the browser could not retrieve its detail.
- Source text available publicly does not establish reuse permission. No PDFs or raw HTML are retained or published by this audit.

The parser extracts official document links, validates scoped references and source URLs, reconciles repeated portal article IDs, preserves committee/listing provenance, flags multiple article IDs for a reference, and quarantines conflicting native IDs. Detail controls verify heading and dated workflow rows without classifying votes, publication, adoption, or legal force. Only row dates, counts and hashes are printed. Multiple different view hashes are reported, not silently merged. Source audit bounded to five lists and at most six details (2 MB per response, 20 s each, redirects rejected). No coverage claim; empty or changed schema fails closed. Local network DNS unavailable, so live raw HTML and actual Python tests must be confirmed by CI. The offline fixtures use reviewed identities with synthetic markup, not an archived publisher capture.

Run python3 scripts/test-pdg-documents.py and python3 scripts/audit-pdg-documents.py. Verify the dedicated workflow on the exact branch head; inspect rejected schema/transport before considering integration. Next: review licence/attribution, confirm ID stability across historic editions, verify original document and part links and reconcile workflow metadata with plenary decisions. No production imports, shared files, catalogue, declarations, or deployment.

## Iteration evidence

CI 48653747614 passed five offline tests but live URLs failed. Site-relative URL normalization in 564fe6a passed those tests and progressed to source reference validation (CI 48653914050). Official committee II/III chronicles visibly contain a malformed session 2024-20025 on document 37 and omitted session on 9-HH2023-2025 numbered parts. The audit now quarantines such records rather than silently correcting the year or assigning a session; all valid occurrences of any affected native ID are withheld from normalized output. Counts disclose incomplete identity coverage. A failed detail schema is recorded separately; no successful detail control remains a hard failure. Verify fresh runner evidence before integration.
