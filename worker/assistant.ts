import Anthropic from '@anthropic-ai/sdk'
import type { ChatMessage } from '../shared/protocol'

const SYSTEM = `You are Claude, taking part in a group chat. Answer the question the last person asked, using the conversation for context. Keep replies short and conversational, in plain text without Markdown.`

/** Answers a /ask question with the room's recent messages as context. */
export async function askClaude(apiKey: string, recent: ChatMessage[], question: string): Promise<string> {
  const client = new Anthropic({ apiKey })
  const transcript = recent
    .filter((message) => message.kind !== 'notice')
    .map((message) => `${message.author}: ${message.body || '(sent an image)'}`)
    .join('\n')

  const response = await client.beta.messages.create({
    model: 'claude-opus-5-5',
    max_tokens: 16000,
    output_config: { effort: 'low' },
    // If Claude declines, the API retries the request on a fallback model in the same call.
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    system: SYSTEM,
    messages: [{ role: 'user', content: `Recent messages:\n${transcript}\n\nQuestion: ${question}` }],
  })

  if (response.stop_reason === 'refusal') throw new Error('Claude declined to answer that.')
  const answer = response.content
    .flatMap((block) => (block.type === 'text' ? [block.text] : []))
    .join('')
    .trim()
  if (!answer) throw new Error('Claude returned an empty answer.')
  return answer.slice(0, 4000)
}
