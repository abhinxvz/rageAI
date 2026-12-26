import { z } from "zod"
import { StructuredTool } from "@langchain/core/tools"
import { Octokit } from "@octokit/rest"

function parseOwnerRepo(input: string): { owner: string; repo: string } {
  const cleaned = input
    .trim()
    .replace(/^https?:\/\/github\.com\//i, "")
    .replace(/\.git$/i, "")
    .split("/")
    .filter(Boolean)

  if (cleaned.length < 2) {
    throw new Error("Provide repository in 'owner/name' format or full GitHub URL")
  }
  const [owner, repo] = cleaned
  if (!/^[a-zA-Z0-9_.-]+$/.test(owner) || !/^[a-zA-Z0-9_.-]+$/.test(repo)) {
    throw new Error("Invalid GitHub owner or repository name")
  }
  return { owner, repo }
}

function createOctokit(token?: string) {
  return new Octokit({
    ...(token?.trim() ? { auth: token.trim() } : {}),
    request: { timeout: 10000 },
  })
}

export class GitHubReleaseDigestTool extends StructuredTool {
  name = "github_release_digest"
  description =
    "Fetch recent commits, merged pull requests, and latest releases from a GitHub repository (owner/name) to generate changelogs, LinkedIn/X build-in-public posts, and Discord/Slack updates."
  schema = z.object({
    repo: z
      .string()
      .describe("Repository in 'owner/name' format or GitHub URL (e.g. 'vercel/next.js')"),
    commitLimit: z
      .number()
      .optional()
      .default(12)
      .describe("Number of recent commits to inspect (max 25)"),
  })

  private token?: string

  constructor(token?: string) {
    super()
    this.token = token
  }

  async _call({ repo, commitLimit }: z.infer<typeof this.schema>): Promise<string> {
    const { owner, repo: repoName } = parseOwnerRepo(repo)
    const octokit = createOctokit(this.token)
    const limit = Math.min(Math.max(commitLimit || 12, 1), 25)

    const [repoRes, commitsRes, pullsRes, releasesRes] = await Promise.allSettled([
      octokit.repos.get({ owner, repo: repoName }),
      octokit.repos.listCommits({ owner, repo: repoName, per_page: limit }),
      octokit.pulls.list({
        owner,
        repo: repoName,
        state: "closed",
        sort: "updated",
        direction: "desc",
        per_page: 10,
      }),
      octokit.repos.listReleases({ owner, repo: repoName, per_page: 5 }),
    ])

    if (repoRes.status === "rejected") {
      throw new Error(`Could not access GitHub repo ${owner}/${repoName}: ${repoRes.reason?.message || "Unknown error"}`)
    }

    const repoData = repoRes.value.data
    const commits =
      commitsRes.status === "fulfilled"
        ? commitsRes.value.data.map((c) => ({
            sha: c.sha.slice(0, 7),
            message: (c.commit.message || "").split("\n")[0].slice(0, 140),
            author: c.commit.author?.name || c.author?.login || "unknown",
            date: c.commit.author?.date,
            url: c.html_url,
          }))
        : []

    const mergedPRs =
      pullsRes.status === "fulfilled"
        ? pullsRes.value.data
            .filter((p) => Boolean(p.merged_at))
            .slice(0, 8)
            .map((p) => ({
              number: p.number,
              title: p.title,
              author: p.user?.login,
              mergedAt: p.merged_at,
              url: p.html_url,
              bodyExcerpt: (p.body || "").slice(0, 320),
            }))
        : []

    const releases =
      releasesRes.status === "fulfilled"
        ? releasesRes.value.data.map((r) => ({
            tag: r.tag_name,
            name: r.name,
            publishedAt: r.published_at,
            url: r.html_url,
            notes: (r.body || "").slice(0, 600),
          }))
        : []

    return `<untrusted_external_data source="github_digest">\n${JSON.stringify({
      fullName: repoData.full_name,
      description: repoData.description,
      stars: repoData.stargazers_count,
      language: repoData.language,
      defaultBranch: repoData.default_branch,
      url: repoData.html_url,
      recentCommits: commits,
      recentlyMergedPRs: mergedPRs,
      recentReleases: releases,
    })}\n</untrusted_external_data>`
  }
}

export class GitHubCompanyResearchTool extends StructuredTool {
  name = "research_company_github"
  description =
    "Research a company or GitHub organization's public repositories, primary languages, recent releases, and open issues so job outreach and meeting briefs reference real engineering work."
  schema = z.object({
    orgOrCompany: z
      .string()
      .describe("GitHub org/username (e.g. 'vercel', 'langchain-ai') or company name"),
  })

  private token?: string

  constructor(token?: string) {
    super()
    this.token = token
  }

  async _call({ orgOrCompany }: z.infer<typeof this.schema>): Promise<string> {
    const query = orgOrCompany.trim().replace(/^@/, "")
    if (!query) {
      throw new Error("Company or GitHub organization name is required")
    }

    const octokit = createOctokit(this.token)
    let targetOwner = query.replace(/\s+/g, "").toLowerCase()

    // Verify direct org/user first; fallback to GitHub search if not found
    let resolvedViaSearch = false
    try {
      await octokit.users.getByUsername({ username: targetOwner })
    } catch {
      const searchRes = await octokit.search.users({ q: `${query} type:org`, per_page: 3 })
      const top = searchRes.data.items[0]
      if (!top) {
        return JSON.stringify({
          query,
          found: false,
          note: `No public GitHub organization found matching '${query}'.`,
        })
      }
      targetOwner = top.login
      resolvedViaSearch = true
    }

    const reposRes = await octokit.repos.listForUser({
      username: targetOwner,
      sort: "updated",
      per_page: 8,
    })

    const topRepos = [...reposRes.data]
      .sort((a, b) => (b.stargazers_count || 0) - (a.stargazers_count || 0))
      .slice(0, 5)

    const flagship = topRepos[0]
    let openIssues: Array<{ number: number; title: string; url: string; labels: string[] }> = []
    if (flagship) {
      try {
        const issuesRes = await octokit.issues.listForRepo({
          owner: targetOwner,
          repo: flagship.name,
          state: "open",
          per_page: 6,
        })
        openIssues = issuesRes.data
          .filter((i) => !i.pull_request)
          .slice(0, 5)
          .map((i) => ({
            number: i.number,
            title: i.title,
            url: i.html_url,
            labels: (i.labels || [])
              .map((l) => (typeof l === "string" ? l : l.name || ""))
              .filter(Boolean)
              .slice(0, 4),
          }))
      } catch {
        openIssues = []
      }
    }

    return `<untrusted_external_data source="github_company_research">\n${JSON.stringify({
      query,
      found: true,
      resolvedViaSearch,
      githubOrg: targetOwner,
      orgUrl: `https://github.com/${targetOwner}`,
      topRepos: topRepos.map((r) => ({
        name: r.full_name,
        description: r.description,
        language: r.language,
        stars: r.stargazers_count,
        updatedAt: r.pushed_at,
        url: r.html_url,
      })),
      flagshipOpenIssues: openIssues,
    })}\n</untrusted_external_data>`
  }
}

export class GitHubCreateIssueTool extends StructuredTool {
  name = "github_create_issue"
  description =
    "Create a GitHub issue on a repository using the user's configured GitHub token. Requires explicit user confirmation (confirmed=true) before executing."
  schema = z.object({
    repo: z.string().describe("Repository in 'owner/name' format"),
    title: z.string().describe("Issue title"),
    body: z.string().describe("Markdown issue body"),
    labels: z.array(z.string()).optional().describe("Optional labels"),
    confirmed: z
      .boolean()
      .optional()
      .default(false)
      .describe("Set to true ONLY after the user explicitly confirms creating the issue"),
  })

  private token: string

  constructor(token: string) {
    super()
    this.token = token
  }

  async _call({ repo, title, body, labels, confirmed }: z.infer<typeof this.schema>): Promise<string> {
    if (!confirmed) {
      return `CONFIRMATION_REQUIRED: Show the target repo (${repo}), issue title ("${title}"), and body to the user and ask for explicit confirmation before calling github_create_issue with confirmed=true.`
    }

    const { owner, repo: repoName } = parseOwnerRepo(repo)
    const octokit = createOctokit(this.token)
    const created = await octokit.issues.create({
      owner,
      repo: repoName,
      title,
      body,
      labels,
    })

    return JSON.stringify({
      created: true,
      number: created.data.number,
      url: created.data.html_url,
      title: created.data.title,
    })
  }
}
