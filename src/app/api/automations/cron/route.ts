import crypto from 'crypto'
import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/prisma'
import { ChatService } from '@/services/chat.service'
import { buildAutomationPrompt, selectSmartTierModel } from '@/lib/automations'
import { getFallbackModelForKeys, getApiKeyForProvider, getProviderForModel } from '@/lib/models'
import type { APIKeys } from '@/lib/api-keys'

const CronPayloadSchema = z.object({
  userEmail: z.string().email().optional(),
  playbook: z.enum(['job-hunter', 'ship-distribute', 'morning-autopilot']).default('morning-autopilot'),
  model: z.string().trim().optional(),
  targetRole: z.string().max(200).optional(),
  targetBoards: z.string().max(1000).optional(),
  defaultRepo: z.string().max(200).optional(),
  watchedRepos: z.string().max(500).optional(),
  resumeText: z.string().max(16000).optional(),
  discordWebhook: z.string().url().optional(),
  slackWebhook: z.string().url().optional(),
  githubToken: z.string().max(500).optional(),
  notionToken: z.string().max(500).optional(),
  notionDatabaseId: z.string().max(200).optional(),
  geminiKey: z.string().max(500).optional(),
  nemotronKey: z.string().max(500).optional(),
  openaiKey: z.string().max(500).optional(),
})

function verifyBearerSecret(authHeader: string | null, expectedSecret: string | undefined): boolean {
  if (!authHeader || !expectedSecret) return false
  const expected = `Bearer ${expectedSecret}`
  const a = Buffer.from(authHeader)
  const b = Buffer.from(expected)
  if (a.length !== b.length) return false
  return crypto.timingSafeEqual(a, b)
}

async function consumeTextStream(stream: ReadableStream): Promise<string> {
  const reader = stream.getReader()
  const decoder = new TextDecoder()
  let out = ''
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    out += decoder.decode(value, { stream: true })
  }
  return out
}

export async function POST(req: NextRequest) {
  try {
    const cronSecret = process.env.CRON_SECRET
    if (!cronSecret) {
      return NextResponse.json(
        { error: 'CRON_SECRET is not configured on the server' },
        { status: 503 }
      )
    }

    if (!verifyBearerSecret(req.headers.get('authorization'), cronSecret)) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const rawBody = await req.json().catch(() => ({}))
    const parsed = CronPayloadSchema.safeParse(rawBody)
    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid cron payload' }, { status: 400 })
    }

    const data = parsed.data
    const userEmail = data.userEmail || process.env.AUTOPILOT_USER_EMAIL
    if (!userEmail) {
      return NextResponse.json(
        { error: 'userEmail (or AUTOPILOT_USER_EMAIL env) is required' },
        { status: 400 }
      )
    }

    const user = await prisma.user.findUnique({ where: { email: userEmail } })
    if (!user) {
      return NextResponse.json({ error: 'User not found' }, { status: 404 })
    }

    const keys: APIKeys = {
      gemini: (data.geminiKey || process.env.GEMINI_API_KEY)
        ? { key: (data.geminiKey || process.env.GEMINI_API_KEY)! }
        : undefined,
      nemotron: (data.nemotronKey || process.env.NVIDIA_API_KEY)
        ? { key: (data.nemotronKey || process.env.NVIDIA_API_KEY)! }
        : undefined,
      openai: (data.openaiKey || process.env.OPENAI_API_KEY)
        ? { key: (data.openaiKey || process.env.OPENAI_API_KEY)! }
        : undefined,
    }

    let chosenModel = data.model
    let apiKey: string | undefined
    if (chosenModel) {
      apiKey = getApiKeyForProvider(keys, getProviderForModel(chosenModel))
    }
    if (!apiKey) {
      const smart = selectSmartTierModel(keys)
      if (!smart) {
        return NextResponse.json(
          { error: 'No LLM API key provided in payload or server env' },
          { status: 400 }
        )
      }
      chosenModel = smart.model
      apiKey = smart.apiKey
    }

    const fallbackModel = getFallbackModelForKeys(chosenModel!, keys) || undefined
    const fallbackApiKey = fallbackModel
      ? getApiKeyForProvider(keys, getProviderForModel(fallbackModel))
      : undefined

    const prompt = buildAutomationPrompt(data.playbook, {
      targetRole: data.targetRole,
      targetBoards: data.targetBoards,
      defaultRepo: data.defaultRepo,
      watchedRepos: data.watchedRepos,
    })

    const chatService = new ChatService({
      id: user.id,
      name: user.name || userEmail,
      email: user.email,
    })

    const stream = await chatService.processChat({
      messages: [{ role: 'user', content: prompt }],
      threadId: `cron-${data.playbook}-${Date.now()}`,
      model: chosenModel!,
      apiKey,
      fallbackModel,
      fallbackApiKey,
      webhooks: {
        discord: data.discordWebhook || process.env.DISCORD_WEBHOOK_URL,
        slack: data.slackWebhook || process.env.SLACK_WEBHOOK_URL,
      },
      githubToken: data.githubToken || process.env.GITHUB_TOKEN,
      notion: {
        token: data.notionToken || process.env.NOTION_TOKEN,
        databaseId: data.notionDatabaseId || process.env.NOTION_DATABASE_ID,
      },
      resumeText: data.resumeText,
      streamEvents: false,
      ephemeral: true,
    })

    const output = await consumeTextStream(stream)

    return NextResponse.json({
      ok: true,
      playbook: data.playbook,
      model: chosenModel,
      output,
    })
  } catch (error: any) {
    console.error('Cron automation error:', error?.message || error)
    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 })
  }
}
