# Personal and shared AI

Signed-in users can read existing shared research and use the deterministic collection advisor without a provider key or model call. A missing report means no saved analysis yet. Only operators can start shared briefing, exact-printing, or bulk generation, or use the shared provider connection check. Scheduled daily research and the bulk worker remain server-side. Legacy card analysis, batch analysis, and their status endpoints were removed before this feature and remain absent.

## Private research

Open a premium printing in **Intelligence → Card research**, choose its actual finish, then open **Private AI analysis and settings**. The collection card detail also links directly to private research for its owned normal, foil, or holofoil finish. Save a provider key and defaults; change model, reasoning effort, evidence method, or evidence depth for an individual run without changing those defaults. The run uses the saved provider and key; changing provider requires a new key (or deleting the old one first). A blank key input keeps the currently stored key; **Delete personal key** stops new paid runs but does not delete previously saved reports.

The private report uses the same cited public evidence and validation as shared research. Only the public printing and public price metrics/snippets go to the model, not your holdings, wishlist, targets, identity, or other account data. One latest private result is stored per account and exact printing/finish, separate from shared reports and jobs. Starting another run for that finish replaces the previous private result. **My collection advisor → Include my recent private reports** optionally uses up to 500 of your completed private reports from the past 30 days when ranking printings locally; there is no inference call. Deleting your account removes your personal credentials and reports.

## Allowlisted providers and reasoning

| Provider | API model | Reasoning choices |
| --- | --- | --- |
| DeepSeek | `deepseek-v4-pro`, `deepseek-flash` | `off`, `low`, `high`, `max`. Off sends `thinking.type=disabled`; the other choices enable thinking and set `reasoning_effort`. [1][2] |
| OpenAI | `gpt-4.1-mini` | No reasoning; `none` is shown locally and no effort parameter is sent. [3] |
| OpenAI | `gpt-5.4-mini` | `none`, `low`, `medium`, `high`, `xhigh`; sent as `reasoning_effort`. [4] |

Only the two fixed provider API hosts are used for model calls. No user-defined endpoint, freeform model name, automatic provider/model downgrade, or automatic retry on provider rejection is supported. The app requests a JSON object and validates citations, score bounds, recency and sentiment domain coverage instead of trusting output directly. OpenAI Chat Completions requests set `store: false`; that does not override a provider's own processing or retention policy. Provider call timeouts are 15 seconds per search and 120 seconds per completion, with output budgets of 2,400 tokens for non-reasoning and 12,288 for reasoning (inclusive of reasoning tokens where the provider counts them).

## Evidence is separate from inference

- **Cached public evidence** sends no new search requests, using evidence retrieved within 30 days from the most recent completed shared report for the same printing/finish. If there is no usable evidence, the app does not call the model. Search depth does not change cached-only mode.
- **SearXNG** sends only public queries, without either AI key, to the deployment's explicitly opted-in `AI_PERSONAL_SEARXNG_URL`. Leave it unset unless an operator controls or trusts the instance and has verified that the engines available to it do not charge a shared account. SearXNG can use credentials configured on its own upstream engines, even when the app does not send a key. Do not point personal search at a shared billed SearXNG instance. Supply an absolute HTTP(S) base URL without credentials, query parameters, or fragments; `/search` is appended by the app. Both Compose files leave the variable empty by default; personal research never uses the shared `SEARXNG_URL` or its Compose default. A failing search with no usable new evidence stops private research rather than switching to a different search method.
- **DeepSeek Search** uses the same selected DeepSeek key as generation; an OpenAI key cannot pay for it. Choosing it for a private run may incur separate search charges. A private run never uses a shared credential for search or reasoning.

Standard allows up to two queries; Deep allows up to four. Searches preserve exact printing identifiers and the existing date filters. New and reusable evidence may be combined. Recent sentiment excludes known publications older than 45 days and undated results from unrestricted historical queries; older cached undated results are also excluded from sentiment.

## Operator settings and deployment

In **Intelligence → Overview → Shared AI settings**, choose one credential mode:

- **Environment** removes any stored shared key and deliberately restores the deployment's `DEEPSEEK_API_KEY`, `DEEPSEEK_MODEL` and `AI_SEARCH_PROVIDER` settings. This is the initial mode on upgrade.
- **Stored** applies the selected defaults and encrypted provider key immediately to new shared reports, without restarting the server. It never falls back to an environment key, including if decryption or the provider fails. A running report may finish with the credential selected at its start; a bulk queue resolves current settings for each new report.
- **Disabled** deletes any stored shared key, prevents new shared reports and prevents the connection check from authenticating, even if the deployment still has a key. It does not affect existing reports, price data, advisor, or personal AI.

Configure **`AI_ENCRYPTION_SECRET`** on the server as canonical standard Base64 encoding of 32 cryptographically random bytes, separate from JWT, database, and provider secrets. Both Compose files pass it from deployment configuration; loading a new deployment secret requires restarting the server once. Keep it consistent across instances and back it up separately. Do not store it in Git, app settings, or tickets. Missing/invalid secrets prevent stored-key writes and fail closed for stored-key use. Replacing the deployment secret makes existing ciphertext unreadable; re-enter provider keys to restore access. Provider keys are write-only and encrypted with authenticated AES-256-GCM, with context binding to scope/provider/account; they are not returned by API readback or sent to any other service. Global changes are audited with authenticated operator ID, time, mode, action and sanitized settings, not credentials.

Private research permits one in-flight request per account and four per process, with six starts per account per hour per process, a two-minute same-printing cooldown after completion and a fifteen-minute cooldown after failed/unavailable runs. Interrupted private jobs are not retried automatically. Shared bulk manages its own durable queue; operators can inspect the selected model with a read-only connection check that does not test paid usage. No real provider calls are required for the automated tests.

## Sources

1. [DeepSeek thinking mode and effort controls](https://api-docs.deepseek.com/guides/thinking_mode)
2. [DeepSeek model identifiers and pricing](https://api-docs.deepseek.com/quick_start/pricing)
3. [OpenAI GPT-4.1 mini capabilities](https://developers.openai.com/api/docs/models/gpt-4.1-mini)
4. [OpenAI GPT-5.4 mini capabilities and exact effort matrix](https://developers.openai.com/api/docs/models/gpt-5.4-mini)