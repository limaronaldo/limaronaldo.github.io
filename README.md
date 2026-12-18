# Portfólio de Ronaldo Lima

[Português](https://limaronaldo.github.io/pt/) · [English](https://limaronaldo.github.io/en/) · [Artigos](https://limaronaldo.github.io/pt/writing/)

O GitHub Pages publica o HTML estático da raiz de `main`. O gerador usa Python 3.9 ou superior e a biblioteca padrão. A validação e o empacotamento usam Node 22.22 ou superior na linha 22.

## Editar e conferir

Na raiz de um clone, instale as dependências de teste com `npm ci --prefix _src --ignore-scripts`. Depois de editar as fontes, execute os comandos abaixo.

```sh
python3 _src/build.py
python3 _src/build.py --check
node --check assets/site.js
npm test --prefix _src
git diff --check
```

Para comparar somente os HTMLs e os sitemaps XML e TXT em outra pasta, use `python3 _src/build.py --output /caminho/da/previa`. O gerador não copia os recursos estáticos nessa modalidade.

## Onde fazer mudanças

- `_src/pages/root.html` contém a entrada bilíngue. Cada pasta de idioma tem um `home.html` e as páginas de conteúdo. Por exemplo, `_src/pages/pt/projects/roo.html` gera `pt/projects/roo/index.html`.
- Cada fonte começa com os metadados em JSON, seguidos de uma linha com `---` e do HTML do conteúdo principal. Crie cada página no mesmo caminho relativo em `pt` e `en`. Use links relativos ao diretório final, com barra no fim.
- Para um artigo, use um arquivo existente de `writing/` como modelo. Atualize os campos `article` e `lead`, o conteúdo, as referências e os links relacionados. Mantenha os marcadores `{{intro}}` e `{{bio}}`. A listagem e o sitemap são gerados automaticamente. Ao revisar substancialmente um texto, indique `lastmod` no JSON em formato AAAA-MM-DD.
- `_src/templates/` contém a estrutura compartilhada. `_src/build.py` define navegação, autoria, alternância de idiomas e dados estruturados. CSS, JavaScript e imagens são editados em `assets/`.
- O arquivo experimental `sitemap.txt` contém as mesmas URLs do XML do portfólio, uma por linha. O envio separado no Search Console permite acompanhar a leitura sem alterar o robots.txt.
- Preserve o arquivo público de verificação do Google e as duas linhas de sitemap em `robots.txt`. O domínio também hospeda o Universal AI.

Inclua no mesmo commit as fontes e a saída gerada. A opção `--check` detecta diferenças sem gravar arquivos. Para remover uma rota, revise os links e as duas traduções. O gerador avisa quando encontra saídas sem fonte e nunca as exclui automaticamente.

## Conferir o pacote em navegadores reais

Rode na raiz, com as dependências do lockfile instaladas. A suíte rápida usa jsdom e testes de empacotamento. Para a validação completa, o Playwright instala os três navegadores de teste. Use uma pasta temporária nova a cada execução.

```sh
_src/node_modules/.bin/playwright install chromium firefox webkit
export RUN_DIR="$(mktemp -d)"
export SITE_DIR="$RUN_DIR/site" REPORT_DIR="$RUN_DIR/reports"
export BASE_URL=http://127.0.0.1:4300
npm run stage --prefix _src
node _src/release/verify.cjs "$SITE_DIR" "$SITE_DIR.manifest.sha256"
python3 _src/quality/serve.py >"$RUN_DIR/http.log" 2>&1 &
server_pid=$!
curl -fsS --retry 10 --retry-connrefused --retry-delay 1 "$BASE_URL/" -o /dev/null
npm run test:e2e --prefix _src
npm run test:a11y --prefix _src -- --print-pdf
npm run test:perf --prefix _src
kill "$server_pid"
```

Confira a saída de cada etapa. Se a porta estiver em uso, escolha outra em `BASE_URL`. O pacote exige destino vazio fora do repositório. O manifesto fica ao lado dele. Ao adicionar um recurso público, reveja a lista de arquivos em `_src/release/lib.cjs`. Os relatórios ficam em `$REPORT_DIR/{e2e,axe,perf}`. Confira a ordem de foco, zoom de 200% e os PDFs de `axe/print` nos dois idiomas.

O Lighthouse executa três rodadas móveis em sete rotas, em perfis novos. Evite outros testes pesados em paralelo. Os mínimos das medianas são 90 em desempenho e 95 em acessibilidade. Para comparar versões, sirva os arquivos públicos da base com a mesma configuração, rode o mesmo teste em outro diretório de relatórios e defina `PERF_BASELINE` com o caminho absoluto de `perf/perf-report.json` da base ao testar o candidato. Uma queda superior a cinco pontos reprova a comparação. A medição de laboratório não fornece INP de usuários reais. Para busca e citações, siga o [procedimento de medição](_src/measurement/README.md).

## Publicação

[Portfolio checks](.github/workflows/portfolio.yml) valida a geração, monta um pacote único e confere os hashes antes de cada suíte. Um PR só executa verificações. Para publicar por Actions, siga o [roteiro de transição e recuperação](_src/release/ACTIVATION.md). Enquanto a origem do Pages for a raiz de `main` em modo `legacy`, um push nessa branch pode publicar independentemente do resultado dos testes.
