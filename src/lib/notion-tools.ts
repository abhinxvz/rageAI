import { z } from "zod"
import { StructuredTool } from "@langchain/core/tools"
import { Client } from "@notionhq/client"

export interface NotionConfig {
  token: string
  databaseId: string
}

function normalizeNotionId(raw: string): string {
  const trimmed = raw.trim()
  // Extract 32-char hex ID from a full Notion URL if pasted
  const match = trimmed.match(/([a-f0-9]{32})/i)
  if (match) return match[1]
  return trimmed.replace(/-/g, "")
}

export class NotionLogEntryTool extends StructuredTool {
  name = "notion_log_entry"
  description =
    "Log a matched job, outreach pitch, or release changelog entry into the user's configured Notion database. Automatically adapts to the database's title, text, number, select/status, and URL properties."
  schema = z.object({
    title: z.string().describe("Primary entry title (e.g. 'Staff AI Engineer @ Vercel' or 'v1.4.0 Release')"),
    companyOrRepo: z.string().optional().describe("Company name or GitHub repository"),
    matchScore: z.number().optional().describe("Optional match percentage (0-100)"),
    status: z.string().optional().default("To Apply").describe("Status label (e.g. 'To Apply', 'Drafted', 'Shipped')"),
    url: z.string().optional().describe("Optional apply URL, repo URL, or release URL"),
    notes: z.string().describe("Tailored pitch summary, key highlights, or changelog markdown"),
  })

  private config: NotionConfig

  constructor(config: NotionConfig) {
    super()
    this.config = config
  }

  async _call(input: z.infer<typeof this.schema>): Promise<string> {
    const notion = new Client({ auth: this.config.token.trim() })
    const databaseId = normalizeNotionId(this.config.databaseId)

    const db = await notion.databases.retrieve({ database_id: databaseId })
    const propsSchema = (db as any).properties as Record<string, { type: string; name?: string }>

    const properties: Record<string, any> = {}

    for (const [propName, propDef] of Object.entries(propsSchema || {})) {
      const lower = propName.toLowerCase()
      if (propDef.type === "title") {
        properties[propName] = {
          title: [{ text: { content: input.title.slice(0, 200) } }],
        }
      } else if (propDef.type === "url" && input.url) {
        properties[propName] = { url: input.url.slice(0, 2000) }
      } else if (propDef.type === "number" && typeof input.matchScore === "number") {
        if (lower.includes("score") || lower.includes("match") || lower.includes("fit")) {
          properties[propName] = { number: input.matchScore }
        }
      } else if (propDef.type === "select" && input.status) {
        if (lower.includes("status") || lower.includes("stage")) {
          properties[propName] = { select: { name: input.status.slice(0, 80) } }
        }
      } else if (propDef.type === "status" && input.status) {
        properties[propName] = { status: { name: input.status.slice(0, 80) } }
      } else if (propDef.type === "rich_text") {
        if (lower.includes("company") || lower.includes("org") || lower.includes("repo")) {
          if (input.companyOrRepo) {
            properties[propName] = {
              rich_text: [{ text: { content: input.companyOrRepo.slice(0, 500) } }],
            }
          }
        } else if (lower.includes("note") || lower.includes("pitch") || lower.includes("summary")) {
          properties[propName] = {
            rich_text: [{ text: { content: input.notes.slice(0, 1900) } }],
          }
        }
      }
    }

    const page = await notion.pages.create({
      parent: { database_id: databaseId },
      properties,
      children: [
        {
          object: "block",
          type: "paragraph",
          paragraph: {
            rich_text: [{ type: "text", text: { content: input.notes.slice(0, 1900) } }],
          },
        },
      ],
    })

    return JSON.stringify({
      logged: true,
      pageId: page.id,
      url: (page as any).url,
      title: input.title,
    })
  }
}
