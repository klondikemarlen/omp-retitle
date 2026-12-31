import { getMessageText } from "./context-text.js"

const AUTHORIZATION_REPLAY = /^Call the ask tool now with this exact payload: (\{.*\})\. If approved, retry exactly the blocked [^\r\n]+; otherwise stop\.$/

export function getTitleMessageText(message) {
  const text = getMessageText(message)
  if (message?.role === "user" && isAuthorizationReplay(text)) return ""

  return text
}

function isAuthorizationReplay(text) {
  // The boundary guard delivers this operational handoff as user-role steering.
  const replay = text.match(AUTHORIZATION_REPLAY)
  if (!replay) return false

  try {
    return typeof JSON.parse(replay[1])?.html === "string"
  } catch {
    return false
  }
}
