/**
 * Where the agent looks every morning. Official sources only (blogs, release
 * feeds, changelogs) — no scraping, no paid search API.
 *
 * `area` / `techs` are *hints*: the LLM gets them as context, but it decides the
 * final classification (a .NET blog post can be about Azure, for example).
 *
 * Feeds break or move over time. Failing feeds are recorded in the
 * `feed_health` table and shown at /api/admin/health, so you can fix the list.
 */

export interface Source {
  id: string;
  name: string;
  url: string;
  area: string;
  techs: string[];
}

const gh = (repo: string) => `https://github.com/${repo}/releases.atom`;

export const SOURCES: Source[] = [
  // Backend
  { id: "dotnet-blog", name: ".NET Blog", url: "https://devblogs.microsoft.com/dotnet/feed/", area: "backend", techs: ["dotnet"] },
  { id: "inside-java", name: "Inside Java", url: "https://inside.java/feed.xml", area: "backend", techs: ["java"] },
  { id: "spring-blog", name: "Spring Blog", url: "https://spring.io/blog.atom", area: "backend", techs: ["spring", "java"] },
  { id: "kotlin-blog", name: "Kotlin Blog", url: "https://blog.jetbrains.com/kotlin/feed/", area: "backend", techs: ["kotlin"] },
  { id: "go-blog", name: "The Go Blog", url: "https://go.dev/blog/feed.atom", area: "backend", techs: ["go"] },
  { id: "rust-blog", name: "Rust Blog", url: "https://blog.rust-lang.org/feed.xml", area: "backend", techs: ["rust"] },
  { id: "python-insider", name: "Python Insider", url: "https://blog.python.org/feeds/posts/default", area: "backend", techs: ["python"] },
  { id: "node-releases", name: "Node.js releases", url: gh("nodejs/node"), area: "backend", techs: ["nodejs"] },
  { id: "php-releases", name: "PHP releases", url: gh("php/php-src"), area: "backend", techs: ["php"] },

  // Frontend
  { id: "typescript-blog", name: "TypeScript Blog", url: "https://devblogs.microsoft.com/typescript/feed/", area: "frontend", techs: ["typescript"] },
  { id: "react-blog", name: "React Blog", url: "https://react.dev/rss.xml", area: "frontend", techs: ["react"] },
  { id: "nextjs-blog", name: "Next.js Blog", url: "https://nextjs.org/feed.xml", area: "frontend", techs: ["nextjs", "react"] },
  { id: "vue-releases", name: "Vue releases", url: gh("vuejs/core"), area: "frontend", techs: ["vue"] },
  { id: "angular-releases", name: "Angular releases", url: gh("angular/angular"), area: "frontend", techs: ["angular"] },
  { id: "svelte-releases", name: "Svelte releases", url: gh("sveltejs/svelte"), area: "frontend", techs: ["svelte"] },
  { id: "chrome-devs", name: "Chrome for Developers", url: "https://developer.chrome.com/static/blog/feed.xml", area: "frontend", techs: ["web-platform"] },

  // Mobile
  { id: "swift-blog", name: "Swift.org", url: "https://www.swift.org/atom.xml", area: "mobile", techs: ["swift"] },
  { id: "android-devs", name: "Android Developers Blog", url: "https://android-developers.googleblog.com/feeds/posts/default", area: "mobile", techs: ["android"] },
  { id: "flutter-releases", name: "Flutter releases", url: gh("flutter/flutter"), area: "mobile", techs: ["flutter"] },
  { id: "react-native-releases", name: "React Native releases", url: gh("facebook/react-native"), area: "mobile", techs: ["react-native"] },

  // Databases
  { id: "postgres-news", name: "PostgreSQL News", url: "https://www.postgresql.org/news.rss", area: "database", techs: ["postgresql"] },
  { id: "redis-releases", name: "Redis releases", url: gh("redis/redis"), area: "database", techs: ["redis"] },
  { id: "sqlserver-blog", name: "SQL Server Blog", url: "https://www.microsoft.com/en-us/sql-server/blog/feed/", area: "database", techs: ["sqlserver"] },
  { id: "mongodb-blog", name: "MongoDB Blog", url: "https://www.mongodb.com/blog/rss", area: "database", techs: ["mongodb"] },
  { id: "mysql-releases", name: "MySQL releases", url: "https://github.com/mysql/mysql-server/tags.atom", area: "database", techs: ["mysql"] },
  { id: "sqlite-releases", name: "SQLite releases", url: "https://github.com/sqlite/sqlite/tags.atom", area: "database", techs: ["sqlite"] },

  // Data / Analytics
  { id: "pandas-releases", name: "pandas releases", url: gh("pandas-dev/pandas"), area: "data", techs: ["pandas"] },
  { id: "dbt-releases", name: "dbt-core releases", url: gh("dbt-labs/dbt-core"), area: "data", techs: ["dbt"] },
  { id: "duckdb-releases", name: "DuckDB releases", url: gh("duckdb/duckdb"), area: "data", techs: ["duckdb"] },
  { id: "spark-releases", name: "Spark releases", url: gh("apache/spark"), area: "data", techs: ["spark"] },
  { id: "powerbi-blog", name: "Power BI Blog", url: "https://powerbi.microsoft.com/en-us/blog/feed/", area: "data", techs: ["powerbi"] },

  // QA
  { id: "playwright-releases", name: "Playwright releases", url: gh("microsoft/playwright"), area: "qa", techs: ["playwright"] },
  { id: "cypress-releases", name: "Cypress releases", url: gh("cypress-io/cypress"), area: "qa", techs: ["cypress"] },
  { id: "selenium-releases", name: "Selenium releases", url: gh("SeleniumHQ/selenium"), area: "qa", techs: ["selenium"] },
  { id: "vitest-releases", name: "Vitest releases", url: gh("vitest-dev/vitest"), area: "qa", techs: ["jest-vitest"] },
  { id: "k6-releases", name: "k6 releases", url: gh("grafana/k6"), area: "qa", techs: ["k6"] },
  { id: "jest-releases", name: "Jest releases", url: gh("jestjs/jest"), area: "qa", techs: ["jest-vitest"] },

  // AI
  { id: "hf-blog", name: "Hugging Face Blog", url: "https://huggingface.co/blog/feed.xml", area: "ai", techs: ["huggingface", "llms"] },
  { id: "openai-news", name: "OpenAI News", url: "https://openai.com/news/rss.xml", area: "ai", techs: ["openai", "llms"] },
  { id: "google-ai", name: "Google AI Blog", url: "https://blog.google/technology/ai/rss/", area: "ai", techs: ["gemini", "llms"] },
  { id: "langchain-releases", name: "LangChain releases", url: gh("langchain-ai/langchain"), area: "ai", techs: ["langchain", "agents"] },
  { id: "ollama-releases", name: "Ollama releases", url: gh("ollama/ollama"), area: "ai", techs: ["ollama"] },
  { id: "pytorch-releases", name: "PyTorch releases", url: gh("pytorch/pytorch"), area: "ai", techs: ["pytorch"] },
  { id: "llamaindex-releases", name: "LlamaIndex releases", url: gh("run-llama/llama_index"), area: "ai", techs: ["rag"] },
  { id: "openai-agents-releases", name: "OpenAI Agents SDK releases", url: gh("openai/openai-agents-python"), area: "ai", techs: ["openai", "agents"] },
  // AI labs: model/API news and official SDKs (where API changes, new models and deprecations show up).
  { id: "anthropic-sdk", name: "Anthropic SDK (Claude API) releases", url: gh("anthropics/anthropic-sdk-python"), area: "ai", techs: ["claude", "llms"] },
  { id: "claude-code-releases", name: "Claude Code releases", url: gh("anthropics/claude-code"), area: "ai", techs: ["claude", "agents"] },
  { id: "openai-sdk", name: "OpenAI SDK releases", url: gh("openai/openai-python"), area: "ai", techs: ["openai", "llms"] },
  { id: "gemini-sdk", name: "Google Gen AI SDK (Gemini API) releases", url: gh("googleapis/python-genai"), area: "ai", techs: ["gemini", "llms"] },
  { id: "deepmind-blog", name: "Google DeepMind Blog", url: "https://deepmind.google/blog/rss.xml", area: "ai", techs: ["gemini", "llms"] },
  { id: "llama-stack-releases", name: "Llama Stack releases", url: gh("meta-llama/llama-stack"), area: "ai", techs: ["llama", "llms"] },
  { id: "mistral-sdk", name: "Mistral SDK releases", url: gh("mistralai/client-python"), area: "ai", techs: ["mistral", "llms"] },
  { id: "nvidia-dev-blog", name: "NVIDIA Technical Blog", url: "https://developer.nvidia.com/blog/feed", area: "ai", techs: ["nvidia-ai"] },
  { id: "azure-ai-foundry", name: "Azure AI Foundry Blog", url: "https://devblogs.microsoft.com/foundry/feed/", area: "ai", techs: ["azure-ai", "llms"] },
  { id: "mcp-blog", name: "Model Context Protocol Blog", url: "https://blog.modelcontextprotocol.io/index.xml", area: "ai", techs: ["agents"] },

  // DevOps / Cloud
  { id: "kubernetes-blog", name: "Kubernetes Blog", url: "https://kubernetes.io/feed.xml", area: "devops", techs: ["kubernetes"] },
  { id: "docker-blog", name: "Docker Blog", url: "https://www.docker.com/blog/feed/", area: "devops", techs: ["docker"] },
  { id: "terraform-releases", name: "Terraform releases", url: gh("hashicorp/terraform"), area: "devops", techs: ["terraform"] },
  { id: "aws-news", name: "AWS News Blog", url: "https://aws.amazon.com/blogs/aws/feed/", area: "devops", techs: ["aws"] },
  { id: "github-changelog", name: "GitHub Changelog", url: "https://github.blog/changelog/feed/", area: "devops", techs: ["github-actions"] },
  { id: "azure-updates", name: "Azure Updates", url: "https://www.microsoft.com/releasecommunications/api/v2/azure/rss", area: "devops", techs: ["azure"] },
  { id: "gcp-release-notes", name: "Google Cloud release notes", url: "https://cloud.google.com/feeds/gcp-release-notes.xml", area: "devops", techs: ["gcp"] },

  // Security
  { id: "github-security", name: "GitHub Security Blog", url: "https://github.blog/security/feed/", area: "security", techs: ["appsec", "supply-chain"] },
  { id: "google-security", name: "Google Online Security Blog", url: "https://security.googleblog.com/feeds/posts/default", area: "security", techs: ["appsec", "cve"] },
  { id: "openssf-blog", name: "OpenSSF Blog", url: "https://openssf.org/feed/", area: "security", techs: ["supply-chain"] },
];

/**
 * The cron runs in up to 3 ingest steps; each takes one slice of the sources
 * so a single invocation never exceeds the subrequest cap.
 */
export function sourcesForSlice(slice: number, totalSlices: number): Source[] {
  return SOURCES.filter((_, i) => i % totalSlices === slice);
}
