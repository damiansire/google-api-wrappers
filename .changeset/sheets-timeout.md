---
"google-sheets-wizard": patch
---

- Requests now have a time limit, so a connection that hangs no longer blocks your code
  forever. It is 30 seconds by default, and the new `timeoutMs` option changes it:
  `new GoogleSheetsWizard(auth, spreadsheetId, { timeoutMs: 5000 })`. `0` or `Infinity`
  means no limit, and a negative number is a `TypeError`.
- The limit covers the whole request: the retries that `googleapis` makes and the request
  for the access token count too. `getRanges` sends one request for every 100 ranges, and
  each one has its own limit.
- When the time runs out, the error says `The request timed out after 30000 ms.` and its
  `cause.code` is `"TimeoutError"`.
- A request for the access token that hangs is not cancelled, and the calls that share its
  `auth` keep running out of time until it ends. The readme explains how to give `auth` a
  timeout of its own.
