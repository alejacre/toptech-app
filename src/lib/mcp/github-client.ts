export const GITHUB_ISSUES_REPOSITORY = 'your-org/toptech';

const GITHUB_API_VERSION = '2022-11-28';
const GITHUB_API_ORIGIN = 'https://api.github.com';

export interface CreateGitHubIssueInput {
  title: string;
  body?: string;
  labels?: string[];
}

export interface CreatedGitHubIssue {
  number: number;
  title: string;
  state: string;
  url: string;
}

interface GitHubIssueResponse {
  number?: unknown;
  title?: unknown;
  state?: unknown;
  html_url?: unknown;
}

function githubIssuesToken(): string {
  const token = process.env.GITHUB_ISSUES_TOKEN?.trim();
  if (!token) {
    throw new Error('GITHUB_ISSUES_TOKEN is not configured.');
  }
  return token;
}

async function githubErrorMessage(response: Response): Promise<string> {
  let providerMessage: string | undefined;
  try {
    const payload = (await response.json()) as { message?: unknown };
    if (typeof payload.message === 'string' && payload.message.trim()) {
      providerMessage = payload.message.trim();
    }
  } catch {
    // GitHub can return an empty or non-JSON body during an upstream failure.
  }

  const requestId = response.headers.get('x-github-request-id');
  const detail = providerMessage ? `: ${providerMessage}` : '';
  const trace = requestId ? ` (GitHub request ${requestId})` : '';
  return `GitHub issue creation failed with status ${response.status}${detail}${trace}`;
}

/**
 * Create an issue in TOPTECH's fixed repository. The destination is deliberately
 * not caller-controlled, so the MCP credential cannot be used against another
 * repository if its installation or fine-grained token scope later expands.
 */
export async function createGitHubIssue(
  input: CreateGitHubIssueInput,
  request: typeof fetch = fetch,
): Promise<CreatedGitHubIssue> {
  const response = await request(`${GITHUB_API_ORIGIN}/repos/${GITHUB_ISSUES_REPOSITORY}/issues`, {
    method: 'POST',
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${githubIssuesToken()}`,
      'Content-Type': 'application/json',
      'User-Agent': 'toptech-admin-mcp',
      'X-GitHub-Api-Version': GITHUB_API_VERSION,
    },
    body: JSON.stringify(input),
    cache: 'no-store',
    signal: AbortSignal.timeout(15_000),
  });

  if (!response.ok) {
    throw new Error(await githubErrorMessage(response));
  }

  const payload = (await response.json()) as GitHubIssueResponse;
  if (
    typeof payload.number !== 'number' ||
    typeof payload.title !== 'string' ||
    typeof payload.state !== 'string' ||
    typeof payload.html_url !== 'string'
  ) {
    throw new Error('GitHub issue creation returned an invalid response.');
  }

  return {
    number: payload.number,
    title: payload.title,
    state: payload.state,
    url: payload.html_url,
  };
}
