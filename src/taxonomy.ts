/**
 * Areas and technologies the agent knows about.
 * The LLM must classify every item into exactly one area and zero or more techs
 * from this list — anything else is rejected by the validator (see enrich.ts).
 */

export interface Tech {
  id: string;
  name: string;
  /** Short disambiguation for the LLM, when the id alone is ambiguous. */
  hint?: string;
}

export interface Area {
  id: string;
  name: { "pt-BR": string; en: string };
  techs: Tech[];
}

export const AREAS: Area[] = [
  {
    id: "backend",
    name: { "pt-BR": "Backend", en: "Backend" },
    techs: [
      { id: "dotnet", name: "C# / .NET" },
      { id: "java", name: "Java" },
      { id: "spring", name: "Spring" },
      { id: "kotlin", name: "Kotlin" },
      { id: "go", name: "Go" },
      { id: "rust", name: "Rust" },
      { id: "python", name: "Python" },
      { id: "nodejs", name: "Node.js" },
      { id: "php", name: "PHP" },
    ],
  },
  {
    id: "frontend",
    name: { "pt-BR": "Frontend", en: "Frontend" },
    techs: [
      { id: "typescript", name: "TypeScript" },
      { id: "react", name: "React" },
      { id: "nextjs", name: "Next.js" },
      { id: "vue", name: "Vue" },
      { id: "angular", name: "Angular" },
      { id: "svelte", name: "Svelte" },
      { id: "web-platform", name: "Web Platform (HTML/CSS/Browsers)" },
    ],
  },
  {
    id: "mobile",
    name: { "pt-BR": "Mobile", en: "Mobile" },
    techs: [
      { id: "swift", name: "Swift / iOS" },
      { id: "android", name: "Android" },
      { id: "flutter", name: "Flutter" },
      { id: "react-native", name: "React Native" },
    ],
  },
  {
    id: "database",
    name: { "pt-BR": "Banco de dados", en: "Databases" },
    techs: [
      { id: "postgresql", name: "PostgreSQL" },
      { id: "mysql", name: "MySQL" },
      { id: "sqlserver", name: "SQL Server" },
      { id: "mongodb", name: "MongoDB" },
      { id: "redis", name: "Redis" },
      { id: "sqlite", name: "SQLite" },
    ],
  },
  {
    id: "data",
    name: { "pt-BR": "Dados / Analista", en: "Data / Analytics" },
    techs: [
      { id: "pandas", name: "pandas" },
      { id: "dbt", name: "dbt" },
      { id: "spark", name: "Apache Spark" },
      { id: "duckdb", name: "DuckDB" },
      { id: "powerbi", name: "Power BI" },
    ],
  },
  {
    id: "qa",
    name: { "pt-BR": "QA / Testes", en: "QA / Testing" },
    techs: [
      { id: "playwright", name: "Playwright" },
      { id: "cypress", name: "Cypress" },
      { id: "selenium", name: "Selenium" },
      { id: "jest-vitest", name: "Jest / Vitest" },
      { id: "k6", name: "k6" },
    ],
  },
  {
    id: "ai",
    name: { "pt-BR": "IA / ML", en: "AI / ML" },
    techs: [
      { id: "llms", name: "LLMs & model releases", hint: "new models, model APIs, benchmarks (any vendor)" },
      { id: "claude", name: "Claude (Anthropic)", hint: "Anthropic, Claude models, Claude API/SDK, Claude Code" },
      { id: "openai", name: "OpenAI / ChatGPT", hint: "OpenAI, GPT models, ChatGPT, OpenAI API/SDK" },
      { id: "gemini", name: "Gemini (Google)", hint: "Google Gemini and Gemma models, Gemini API, Google DeepMind" },
      { id: "llama", name: "Llama (Meta)", hint: "Meta Llama models, Llama Stack" },
      { id: "mistral", name: "Mistral AI", hint: "Mistral models and API" },
      { id: "nvidia-ai", name: "NVIDIA AI", hint: "NVIDIA GPUs for AI, CUDA, NIM, TensorRT, NeMo" },
      { id: "azure-ai", name: "Microsoft / Azure AI", hint: "Azure AI Foundry, Azure OpenAI, Copilot platform for developers" },
      { id: "agents", name: "Agents & tool use", hint: "agent frameworks, tool calling, MCP" },
      { id: "langchain", name: "LangChain / LangGraph" },
      { id: "huggingface", name: "Hugging Face" },
      { id: "pytorch", name: "PyTorch" },
      { id: "ollama", name: "Ollama / local models" },
      { id: "rag", name: "RAG & vector search", hint: "retrieval, embeddings, vector databases, RAG evaluation" },
    ],
  },
  {
    id: "devops",
    name: { "pt-BR": "DevOps / Cloud", en: "DevOps / Cloud" },
    techs: [
      { id: "docker", name: "Docker" },
      { id: "kubernetes", name: "Kubernetes" },
      { id: "terraform", name: "Terraform" },
      { id: "aws", name: "AWS" },
      { id: "azure", name: "Azure" },
      { id: "gcp", name: "Google Cloud" },
      { id: "github-actions", name: "GitHub / Actions" },
    ],
  },
  {
    id: "security",
    name: { "pt-BR": "Segurança", en: "Security" },
    techs: [
      { id: "appsec", name: "AppSec / OWASP", hint: "secure coding, web/app vulnerabilities, OWASP web Top 10" },
      { id: "supply-chain", name: "Supply chain", hint: "malicious packages, dependencies, signing, SBOM" },
      { id: "cve", name: "CVEs & advisories", hint: "specific vulnerabilities and security patches" },
      { id: "ai-security", name: "AI Security", hint: "security of AI/LLM apps: prompt injection, OWASP LLM Top 10, model abuse" },
    ],
  },
];

export const AREA_IDS = AREAS.map((a) => a.id);
export const TECH_IDS = AREAS.flatMap((a) => a.techs.map((t) => t.id));

export const KINDS = [
  "release",
  "feature",
  "deprecation",
  "security",
  "guide",
  "news",
] as const;
export type Kind = (typeof KINDS)[number];

/** Compact text version of the taxonomy for the LLM prompt. */
export function taxonomyForPrompt(): string {
  return AREAS.map(
    (a) => `- ${a.id}: ${a.techs.map((t) => (t.hint ? `${t.id} (${t.hint})` : t.id)).join(", ")}`,
  ).join("\n");
}
