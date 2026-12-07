/**
 * Areas and technologies the agent knows about.
 * The LLM must classify every item into exactly one area and zero or more techs
 * from this list — anything else is rejected by the validator (see enrich.ts).
 */

export interface Tech {
  id: string;
  name: string;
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
      { id: "llms", name: "LLMs & model releases" },
      { id: "agents", name: "Agents & tool use" },
      { id: "langchain", name: "LangChain / LangGraph" },
      { id: "huggingface", name: "Hugging Face" },
      { id: "pytorch", name: "PyTorch" },
      { id: "ollama", name: "Ollama / local models" },
      { id: "rag", name: "RAG & vector search" },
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
      { id: "appsec", name: "AppSec / OWASP" },
      { id: "supply-chain", name: "Supply chain" },
      { id: "cve", name: "CVEs & advisories" },
      { id: "ai-security", name: "AI Security" },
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
    (a) => `- ${a.id}: ${a.techs.map((t) => t.id).join(", ")}`,
  ).join("\n");
}
