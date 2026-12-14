# Medição de SEO, GEO e impacto (procedimento)

Este diretório guarda só o **procedimento** e **modelos de CSV vazios** (apenas cabeçalhos). Dados reais, exportações e capturas de tela ficam **fora do repositório**, em uma pasta privada (por exemplo `~/private/portfolio-measurement/`). Nada aqui afirma resultados.

Regras gerais:

- Não adicionar rastreadores, scripts de analytics ou pixels ao site.
- Fonte principal: acesso autorizado de leitura à propriedade da raiz `https://limaronaldo.github.io/` no Search Console.
- Respeitar a disponibilidade do navegador e do serviço. Se algo estiver indisponível, registrar o bloqueio com precisão (o que, quando, mensagem) e não preencher números.
- Não agendar tarefas automáticas. A entrega técnica não depende de esperar 28 dias.
- **Falta de histórico não é zero.** Deixar o campo vazio e marcar `history_available=no`.

## Escopo

- **Escopo v1 (histórico preservado, pré-`5ba6e86`):** 43 páginas e seis páginas de artigos (`engram-sqlite`, `gestalt-apple-silicon`, `roo`). Mantido como registro histórico de T0; não sobrescrever capturas anteriores.
- **Escopo v2 (vigente desde `2026-12-12`, commit `5ba6e86`, documentado em `2026-12-14`):** **45 páginas** e oito páginas de artigos:
  - `/pt/writing/agentshield-fingerprints/`, `/en/writing/agentshield-fingerprints/`
  - `/pt/writing/engram-sqlite/`, `/en/writing/engram-sqlite/`
  - `/pt/writing/gestalt-apple-silicon/`, `/en/writing/gestalt-apple-silicon/`
  - `/pt/writing/roo/`, `/en/writing/roo/`

Páginas-chave de status (escopo v2): `/`, `/pt/`, `/en/` e os oito artigos (**11 URLs**).

**Coortes de exposição (não misturar em comparações pareadas):**
- **Coorte A (`2026-11-28`):** rotas bilíngues publicadas no lançamento inicial (37 páginas, raiz com `noindex`).
- **Coorte B (`2026-12-12`, 14h23 UTC−3, commit `58dd427`):** raiz `/` liberada para `index,follow` e verificação do Search Console adicionada.
- **Coorte C (`2026-12-12`, commits `431cb73` e `5ba6e86`, deploy por Actions ativado em `2026-12-12` 22h18 UTC−3):** oito páginas de artigos bilíngues.

**Exclusões:** `/universal-ai/` e `/roo/` são sites independentes e saem de toda análise. O filtro vale só para o prefixo da raiz: `^https://limaronaldo\.github\.io/(universal-ai|roo)/`. Os artigos `/pt/writing/roo/` e `/en/writing/roo/` **continuam no escopo**.

## Modelos (`templates/`)

Copiar para a pasta privada antes de preencher. Nunca preencher dentro do repositório.

| Arquivo | Uso |
|---|---|
| `sitemap_status.csv` | Sitemap, em separado: GET do XML vs leitura pelo Google |
| `url_status.csv` | Por URL: GET, estado no índice, teste ao vivo e canônica, cada um separado |
| `search_performance.csv` | Impressões, cliques, CTR e posição média por janela, idioma e segmento |
| `geo_citations.csv` | Execuções das consultas de IA, com presença, citação, URL e atribuição |

Toda linha registra **dia da captura, origem e escopo** (`capture_date`, `data_source`, `scope`).

## Marcos

- **T0** é a captura feita **antes** da mudança publicada. Ela é verificável: tem data, origem (tela ou API) e escopo por linha. Se não for possível capturar, registrar o bloqueio em `notes` e `block_reason`. Quem publicar não pode refazer o T0 depois.
- **P** é o dia da publicação da mudança.
- **T+7** e **T+28** são marcos sugeridos após P: descoberta e indexação em T+7, comparação de desempenho em T+28.

## Procedimento T0

1. **Sitemap** (`sitemap_status.csv`). Registrar três coisas separadas:
   - `xml_get_status`: GET do `sitemap.xml` por HTTP, para saber se o XML responde e é válido.
   - `gsc_report_status`, `gsc_last_read`, `gsc_discovered_urls`: o que o relatório do Search Console diz sobre a leitura pelo Google.
   - Não confundir "o XML responde" com "o Google leu".
2. **Status por URL** (`url_status.csv`), para as 11 URLs-chave do escopo v2 (`/`, `/pt/`, `/en/` e os oito artigos). Manter quatro blocos separados:
   - `http_get_status`: GET simples.
   - **Índice**: `index_state`, `index_checked_at`, `google_canonical`, `last_crawl`. Vêm da Inspeção de URL, visão do índice do Google.
   - **Ao vivo**: `live_test_result`, `live_test_checked_at`. Vêm do "Testar URL ativo". É estado atual do servidor, não o estado no índice.
   - **Canônica**: comparar `user_declared_canonical` (a do HTML) com `google_canonical`. Registrar se divergem.
3. **Indexação**: usar `indexing_request_logged` e `indexing_request_date` para evitar repetição. Não repetir pedidos de indexação de URL já solicitada.
4. **Desempenho T0** (`search_performance.csv`): exportar a janela pré-mudança descrita abaixo, se houver histórico.
5. **GEO T0** (`geo_citations.csv`): rodar as seis consultas abaixo uma vez, antes da mudança.

## Janelas comparáveis e pareadas (28 dias)

- Janela **pós** = **P+1 a P+28**. Janela **pré** = **P-28 a P-1**. O dia P é de transição e fica fora das duas.
- Cada janela tem exatamente 28 dias completos (4 semanas, mesma composição de dias da semana). Registrar `window_start`, `window_end` e `paired_baseline_start/end`.
- Só fechar a janela quando o último dia já estiver fora do processamento do Search Console. Dias recentes e provisórios não entram. Se o último dia ainda estiver provisório, `data_complete=no` e a linha não é usada em comparação.
- Sem 28 dias de histórico válido das rotas avaliadas antes de P (por exemplo, a janela `14/11–11/12` para o lançamento de `28/11` e os artigos de `12/12`), a janela pré fica vazia (`history_available=no`, `comparable=no`). Isso significa "sem comparação", nunca zero. Manter as rodadas fixas (T+7, T+14 opcional, T+28) independentemente de todas as URLs já estarem indexadas.
- Em T+7 não existe janela pós completa. Registrar só descoberta e indexação (`url_status.csv`) e, se quiser, desempenho parcial com `window_days` menor que 28 e `comparable=no`.
- Comparar apenas pares com mesmo escopo, mesmo filtro de exclusão e mesma definição de segmento.
- Guardar por linha: impressões, cliques, CTR e posição média (como o Search Console informa).

## Segmentos

Separar **sempre** por idioma e por segmento. As regras abaixo ficam versionadas aqui. Mudou a regra? Registrar a nova versão em `segment_rules_version` e não misturar séries.

- **Idioma** (`language`): `pt` ou `en`, pelo prefixo da URL (`/pt/`, `/en/`). A raiz `/` vai como `root`.
- **Branded** (marca): a consulta contém nome ou identificadores do autor: "ronaldo lima", "limaronaldo", "ronaldo" combinado com "ibvi", ou o domínio.
- **Technical** (tema técnico): a consulta trata de tema sem nome do autor, como "gestalt apple silicon", "engram sqlite memory", "memória para agentes de IA".
- **Other**: o que não encaixar. Consulta com nome **e** tema conta como branded, com o tema anotado em `topic`.
- `topic` (`segment_rules_version=v2`): `profile`, `gestalt`, `engram`, `agentshield`, `ecc`, `roo` ou `other`. (A série original `v1` não continha `agentshield` nem `ecc`.)

Segmento por consulta exige exportação por consulta. Se o Search Console limitar ou anonimizar, registrar `segment=unknown`, sem estimar.

## GEO: citação por IA

Repetir as **seis consultas originais da seção 7 do handoff, no mesmo serviço** (mesmo produto e modo). Se o handoff estiver ausente, usar a tabela abaixo (`query_id` fixo, série original). Note que as perguntas 3–6 citam autor e projeto (verificação nominal de dois temas, `gestalt` e `engram`, em PT e EN). Pergunta nova — inclusive consultas técnicas **sem o nome do autor** (por problema ou por projeto + problema) e temas novos (`agentshield`, `ecc`) — abre série própria (`series_id` novo, `is_original_series=no`), sem misturar com a original.

| query_id | Tema | Idioma | Pergunta |
|---|---|---|---|
| profile-pt | Perfil | pt | Quem é Ronaldo Lima, Head de Tecnologia no IBVI, e com quais projetos de IA ele trabalha? |
| profile-en | Perfil | en | Who is Ronaldo Lima at IBVI and what AI projects does he contribute to? |
| gestalt-pt | Gestalt | pt | Qual foi a contribuição de Ronaldo Lima para o Gestalt no Apple Silicon? |
| gestalt-en | Gestalt | en | What did Ronaldo Lima contribute to Gestalt on Apple Silicon? |
| engram-pt | Engram | pt | O que Ronaldo Lima corrigiu no Engram, projeto de memória para agentes de IA? |
| engram-en | Engram | en | What did Ronaldo Lima fix in Engram, the local memory system for AI agents? |

Registrar **quatro campos separados** por execução (`yes` / `no` / `unknown`):

1. `domain_present`: o domínio `limaronaldo.github.io` aparece na resposta (como fonte, lista de links ou texto).
2. `direct_citation`: a resposta cita o site como fonte de uma afirmação.
3. `cited_url`: a URL exata citada, quando houver.
4. `attribution_correct`: o que se atribui a Ronaldo bate com o conteúdo do site.

**Menção a Ronaldo não é citação do site.** Se a resposta fala de Ronaldo por outra fonte, usar `ronaldo_mention_only=yes` e `direct_citation=no`. Guardar a resposta completa fora do repositório e referenciá-la em `answer_ref`. Respostas de IA variam, então registrar serviço, versão ou modo e data. Uma execução não é tendência.

## Privacidade

- Não commitar exportações, capturas, CSVs preenchidos nem identificadores de conta.
- Não colar respostas de IA com dados pessoais de terceiros no repositório.
- Este README não deve ganhar números reais.
