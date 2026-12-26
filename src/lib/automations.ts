import type { APIKeys } from "./api-keys"

export type AutomationPlaybookId = "job-hunter" | "ship-distribute" | "morning-autopilot"

export interface PlaybookInput {
  targetRole?: string
  targetBoards?: string
  defaultRepo?: string
  watchedRepos?: string
}

/**
 * Shared prompt builder used by both the interactive Composer buttons and the
 * headless scheduled Autopilot runner.
 */
export function buildAutomationPrompt(
  playbook: AutomationPlaybookId,
  input: PlaybookInput = {}
): string {
  if (playbook === "job-hunter") {
    const roleLabel = input.targetRole?.trim()
      ? `for "${input.targetRole.trim()}"`
      : "matching my resume"
    const boardsClause = input.targetBoards?.trim()
      ? ` Also scrape these target startup boards: ${input.targetBoards.trim()}.`
      : ""

    return [
      `Run my Repo-Aware Startup Job Hunter pipeline ${roleLabel}:`,
      `1. Call scrape_jobs with relevant keywords from my resume.${boardsClause}`,
      `2. For the top 3 matched companies, call research_company_github to inspect their public GitHub repos, tech stack, and open issues.`,
      `3. Rank the top matches with score %, location, salary, and apply URL.`,
      `4. Write hyper-specific outreach messages referencing each company's real GitHub repos/issues + my matching experience.`,
      `5. If connected/configured: log top matches via notion_log_entry or save a tailored Job Brief in Google Docs, create Gmail outreach drafts (gmail_create_draft), schedule a 3-day follow-up on Google Calendar, and push the digest to Discord/Slack via send_webhook_notification.`,
    ].join("\n")
  }

  if (playbook === "ship-distribute") {
    const repoTarget = input.defaultRepo?.trim() || "my configured GitHub repository"
    return [
      `Run my Ship Code -> Ship Distribution pipeline for ${repoTarget}:`,
      `1. Call github_release_digest to inspect recent commits, merged PRs, and latest releases.`,
      `2. Generate a crisp markdown Changelog & Release Notes (log via notion_log_entry or save in Google Docs if connected).`,
      `3. Draft a punchy Build-in-Public LinkedIn post AND a 3-post X/Twitter thread highlighting what shipped and why it matters.`,
      `4. Push a concise release digest to Discord/Slack via send_webhook_notification if configured.`,
    ].join("\n")
  }

  const watchedClause = input.watchedRepos?.trim()
    ? ` Also check recent releases for my watched GitHub repos: ${input.watchedRepos.trim()}.`
    : ""

  return [
    `Give me my Morning Command Brief:`,
    `1. Check today's Google Calendar events (if connected) and summarize any prep context.`,
    `2. Summarize recent priority unread Gmail threads and prepare concise reply drafts (if connected).`,
    `3. Pull top AI & tech headlines via tavily_search (if available).${watchedClause}`,
    `4. Deliver a clean structured Morning Brief and push it to Discord/Slack via send_webhook_notification if configured.`,
  ].join("\n")
}

/**
 * Selects the fastest free-tier/cost-effective model for high-frequency
 * classification/cron runs, or falls back to any configured provider key.
 */
export function selectSmartTierModel(keys: APIKeys): { model: string; apiKey: string } | null {
  if (keys.gemini?.key?.trim()) {
    return { model: "gemini-3.5-flash-lite", apiKey: keys.gemini.key.trim() }
  }
  if (keys.nemotron?.key?.trim()) {
    return { model: "nvidia/nemotron-3.5-bolt-e4b", apiKey: keys.nemotron.key.trim() }
  }
  if (keys.openai?.key?.trim()) {
    return { model: "gpt-4o-mini", apiKey: keys.openai.key.trim() }
  }
  return null
}
