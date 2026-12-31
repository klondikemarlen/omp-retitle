const MAX_USER_CONTEXT_LENGTH = 120

// A linked file and line range locates review evidence; its label is not a task.
const FILE_LINE_LINK = /\[`?[^[\]\n`]+:\d+(?:[-–]\d+)?`?\]\([^\s)]*\)?/g
const AUTHORIZATION_REPLAY = /^Call the ask tool now with this exact payload: (\{.*\})\. If approved, retry exactly the blocked [^\r\n]+; otherwise stop\.$/

export function withoutFileCitations(text) {
  const prose = text.replace(FILE_LINE_LINK, " ")
  if (prose !== text && !/[\p{L}\p{N}]/u.test(prose)) return ""

  return prose
}

export function getRecentUniqueText(values, limit) {
  const seen = new Set()
  const result = []

  for (let index = values.length - 1; index >= 0 && result.length < limit; index -= 1) {
    const value = values[index]
    if (seen.has(value)) continue

    seen.add(value)
    result.unshift(value)
  }

  return result
}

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

function getMessageText(message) {
  const content = message?.content

  if (typeof content === "string") return content
  if (!Array.isArray(content)) return ""

  const textParts = []
  for (const part of content) {
    if (part?.type === "text" && part.text) {
      textParts.push(part.text)
    }
  }

  return textParts.join(" ")
}

export function normalizeContextText(value, limit = MAX_USER_CONTEXT_LENGTH) {
  if (typeof value !== "string") return ""

  return withoutFileCitations(value).replace(/\p{Cc}/gu, " ").replace(/\s+/g, " ").trim().slice(0, limit)
}
