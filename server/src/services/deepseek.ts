/** The retired deepseek-chat alias must not be used for new requests.
 * Explicitly disable thinking to retain the existing non-thinking analysis
 * behavior, token budgets and JSON output latency on the current Flash model.
 * https://api-docs.deepseek.com/guides/thinking_mode/
 */
export const DEEPSEEK_CHAT_URL = "https://api.deepseek.com/chat/completions";
export const DEEPSEEK_FLASH_OPTIONS = {
  model: "deepseek-flash",
  thinking: { type: "disabled" },
} as const;
