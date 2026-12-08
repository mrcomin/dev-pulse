// Generates web/demo-data.json (sample items for ?demo=1 and for when no backend is reachable).
// Run: npx tsx scripts/make-demo.ts
import { writeFileSync } from "node:fs";
import { AREAS } from "../src/taxonomy";

type Demo = {
  area: string; techs: string[]; kind: string; importance: number; ageHours: number; source: string;
  pt: [string, string]; en: [string, string];
};

const items: Demo[] = [
  { area: "backend", techs: ["dotnet"], kind: "release", importance: 5, ageHours: 3, source: ".NET Blog",
    pt: ["Exemplo: nova versão do .NET com melhorias no GC", "Item de demonstração. Mostra como um lançamento importante aparece: resumo curto do que mudou e por que importa para quem usa C#."],
    en: ["Sample: new .NET version with GC improvements", "Demo item. Shows how a major release looks: a short summary of what changed and why it matters for C# developers."] },
  { area: "backend", techs: ["java", "spring"], kind: "feature", importance: 3, ageHours: 6, source: "Spring Blog",
    pt: ["Exemplo: Spring adiciona suporte nativo a virtual threads", "Item de demonstração de um novo recurso relevante para backends Java."],
    en: ["Sample: Spring adds native virtual-thread support", "Demo item for a new feature relevant to Java backends."] },
  { area: "backend", techs: ["python"], kind: "security", importance: 5, ageHours: 9, source: "Python Insider",
    pt: ["Exemplo: correção de segurança no interpretador Python", "Item de demonstração de um aviso de segurança — aparece em vermelho e sobe no ranking."],
    en: ["Sample: security fix in the Python interpreter", "Demo item for a security advisory — shown in red and ranked higher."] },
  { area: "frontend", techs: ["typescript"], kind: "release", importance: 4, ageHours: 5, source: "TypeScript Blog",
    pt: ["Exemplo: TypeScript beta com checagem mais rápida", "Item de demonstração de uma versão beta com ganhos de performance no compilador."],
    en: ["Sample: TypeScript beta with faster type-checking", "Demo item for a beta release with compiler performance gains."] },
  { area: "frontend", techs: ["react", "nextjs"], kind: "deprecation", importance: 4, ageHours: 20, source: "Next.js Blog",
    pt: ["Exemplo: API antiga de rotas será removida", "Item de demonstração de uma mudança que quebra compatibilidade, com prazo de migração."],
    en: ["Sample: legacy routing API will be removed", "Demo item for a breaking change with a migration deadline."] },
  { area: "frontend", techs: ["web-platform"], kind: "feature", importance: 3, ageHours: 30, source: "Chrome for Developers",
    pt: ["Exemplo: novo recurso de CSS chega aos navegadores", "Item de demonstração de um recurso da plataforma web agora disponível."],
    en: ["Sample: new CSS feature ships in browsers", "Demo item for a web platform feature now available."] },
  { area: "database", techs: ["postgresql"], kind: "release", importance: 4, ageHours: 11, source: "PostgreSQL News",
    pt: ["Exemplo: versão de manutenção do PostgreSQL", "Item de demonstração de uma atualização com correções de bugs e melhorias de replicação."],
    en: ["Sample: PostgreSQL maintenance release", "Demo item for an update with bug fixes and replication improvements."] },
  { area: "database", techs: ["redis"], kind: "news", importance: 2, ageHours: 50, source: "Redis releases",
    pt: ["Exemplo: Redis publica notas de versão", "Item de demonstração de baixa importância."],
    en: ["Sample: Redis publishes release notes", "Demo item with low importance."] },
  { area: "data", techs: ["dbt", "duckdb"], kind: "feature", importance: 3, ageHours: 26, source: "dbt-core releases",
    pt: ["Exemplo: dbt melhora integração com DuckDB", "Item de demonstração para a área de dados/analista."],
    en: ["Sample: dbt improves DuckDB integration", "Demo item for the data/analyst area."] },
  { area: "qa", techs: ["playwright"], kind: "release", importance: 3, ageHours: 14, source: "Playwright releases",
    pt: ["Exemplo: Playwright traz novo modo de depuração", "Item de demonstração para QA: novidade em testes end-to-end."],
    en: ["Sample: Playwright ships a new debug mode", "Demo item for QA: news in end-to-end testing."] },
  { area: "ai", techs: ["llms", "agents"], kind: "release", importance: 5, ageHours: 2, source: "Hugging Face Blog",
    pt: ["Exemplo: novo modelo aberto com suporte a tool use", "Item de demonstração para IA: lançamento de modelo com chamadas de ferramentas."],
    en: ["Sample: new open model with tool-use support", "Demo item for AI: a model release with tool calling."] },
  { area: "ai", techs: ["rag", "langchain"], kind: "guide", importance: 3, ageHours: 40, source: "LangChain releases",
    pt: ["Exemplo: guia de avaliação para pipelines RAG", "Item de demonstração de um guia prático."],
    en: ["Sample: evaluation guide for RAG pipelines", "Demo item for a hands-on guide."] },
  { area: "devops", techs: ["kubernetes"], kind: "deprecation", importance: 4, ageHours: 60, source: "Kubernetes Blog",
    pt: ["Exemplo: API do Kubernetes entra em descontinuação", "Item de demonstração de uma API marcada para remoção."],
    en: ["Sample: Kubernetes API enters deprecation", "Demo item for an API scheduled for removal."] },
  { area: "devops", techs: ["github-actions"], kind: "feature", importance: 3, ageHours: 8, source: "GitHub Changelog",
    pt: ["Exemplo: GitHub Actions ganha novo tipo de runner", "Item de demonstração de DevOps/CI."],
    en: ["Sample: GitHub Actions gets a new runner type", "Demo item for DevOps/CI."] },
  { area: "security", techs: ["supply-chain", "appsec"], kind: "security", importance: 4, ageHours: 18, source: "GitHub Security Blog",
    pt: ["Exemplo: alerta sobre pacotes maliciosos no npm", "Item de demonstração de segurança de supply chain."],
    en: ["Sample: alert about malicious npm packages", "Demo item for supply-chain security."] },
  { area: "mobile", techs: ["flutter"], kind: "release", importance: 3, ageHours: 70, source: "Flutter releases",
    pt: ["Exemplo: Flutter estável com melhorias de renderização", "Item de demonstração para mobile."],
    en: ["Sample: Flutter stable with rendering improvements", "Demo item for mobile."] },
];

const out = {
  areas: AREAS,
  items: items.map((d, i) => ({
    id: `demo-${i}`,
    url: "https://github.com/",
    source: d.source,
    ageHours: d.ageHours,
    area: d.area,
    techs: d.techs,
    kind: d.kind,
    importance: d.importance,
    title: { "pt-BR": d.pt[0], en: d.en[0] },
    summary: { "pt-BR": d.pt[1], en: d.en[1] },
    points: {
      "pt-BR": [
        "Exemplo: o que mudou nesta versão, em uma frase curta e objetiva.",
        "Exemplo: um número ou fato concreto citado pela fonte original.",
        "Exemplo: novidade de API, configuração ou compatibilidade.",
      ],
      en: [
        "Sample: what changed in this release, in one short, objective sentence.",
        "Sample: a concrete number or fact from the original source.",
        "Sample: new API, configuration or compatibility detail.",
      ],
    },
    impact: {
      "pt-BR": "Exemplo: quem é afetado e o que fazer — atualizar, migrar, testar ou nada por enquanto.",
      en: "Sample: who is affected and what to do — upgrade, migrate, try it, or nothing for now.",
    },
    readFullPage: true,
    aiGenerated: true,
    // Demo of de-duplication: a couple of stories reported by more than one source.
    alsoIn: i === 0 ? [{ id: "demo-x1", source: "Microsoft Developer Blogs", url: "https://devblogs.microsoft.com/" }]
      : i === 10 ? [{ id: "demo-x2", source: "Google AI Blog", url: "https://blog.google/" }, { id: "demo-x3", source: "Ollama releases", url: "https://github.com/ollama/ollama/releases" }]
      : [],
  })),
};

writeFileSync(new URL("../web/demo-data.json", import.meta.url), JSON.stringify(out, null, 2));
console.log(`wrote ${out.items.length} demo items`);
