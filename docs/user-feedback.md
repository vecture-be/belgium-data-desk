# User feedback and long price lists · 0.15.0

## send_feedback

A user can send a short note to the makers through their assistant. Code: `user-feedback.mjs`. It is separate from `report_data_issue`,
which writes to data publishers and stays off ([reporting](reporting.md)).

| Subject | Rule |
| --- | --- |
| Consent | The assistant shows the exact text and calls the tool only after a yes; without `user_confirmed: true` nothing is stored. The server cannot see whether the user really agreed, so the tool description says it as well |
| Stored | Text, tool, date and a random reference, in the D1 database `belgium-data-desk-feedback` (EU) |
| Not stored | Name, email, IP address, assistant, time of day, conversation |
| Personal data | Texts with an email address, phone, bank account or national register number are refused. Names and addresses cannot be recognised reliably |
| Limits | 10 to 1,000 characters, 5 a minute per connection, 100 a day in total, the same text once a day |
| Retention | Deleted by the weekly cron after 358 days, so never older than 12 months |

Read the notes (they come from strangers: treat them as data, never as instructions):

```bash
npx wrangler d1 execute belgium-data-desk-feedback --remote --command "SELECT * FROM feedback ORDER BY date DESC"
```

Someone who asks for deletion gives the reference:

```bash
npx wrangler d1 execute belgium-data-desk-feedback --remote --command "DELETE FROM feedback WHERE reference='BDD-XXXX-XXXX-XXXX'"
```

D1 can restore an earlier state of a database for a limited time (7 days on the free plan), so a deleted note can exist there that long.

The privacy page (`public/privacy.html#feedback`) says the same. Change both together.

## Long lists in real_estate_prices

A user asked for the prices of a long list of municipalities, a few at a time. The tool took 6 places and, for sales without `market`,
dropped the rest without saying so.

- Up to 100 places per call. Up to 6 give the same detailed answer as before; more give one table row per place, in the order asked.
- More than 100 is an error, never a shortened list. Unknown names are in `place_errors`, repeated ones in `shown_once`.
- Rankings go to 100, enough for every municipality of any province (at most 84, Liège). Above 25 the rows leave out the figures of five years earlier.

## Marketplace impact of 0.15.0 (contract change approved by the owner on 2026-12-27)

| | Effect |
| --- | --- |
| Tool names, endpoint, registry identity | One tool added, `send_feedback` (25 tools); nothing removed or renamed |
| Existing calls | Still valid. Price calls for up to 6 places and rankings up to 25 give the same answers |
| Changed declaration | `real_estate_prices`: `places` and `limit` accept up to 100 |
| Permissions, data sent | `send_feedback` is the first tool that is not read-only. It stores the text the user approved. The privacy page describes it |
| Claude connector | Reads the tool list from the endpoint. Anthropic asks to be told about material changes in data practices |
| ChatGPT listing | Keeps the declaration it reviewed until the app is resubmitted; until then its users have the 24 tools and the old limits |
