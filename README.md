# Portfólio de Ronaldo Lima

[Português](https://limaronaldo.github.io/pt/) · [English](https://limaronaldo.github.io/en/) · [Artigos](https://limaronaldo.github.io/pt/writing/)

O GitHub Pages publica o HTML estático da raiz de `main`. O gerador usa Python 3.9 ou superior e a biblioteca padrão. O Node.js 22 e o jsdom servem apenas para testes.

## Editar e conferir

Na raiz de um clone, instale as dependências de teste com `npm ci --prefix _src --ignore-scripts`. Depois de editar as fontes, execute os comandos abaixo.

```sh
python3 _src/build.py
python3 _src/build.py --check
node --check assets/site.js
npm test --prefix _src
python3 -m http.server 8824 --bind 127.0.0.1
```

Abra [a prévia local](http://127.0.0.1:8824/). Confira menu móvel, filtros, alternância de idioma, links e impressão. Encerre com Ctrl+C. Para comparar somente os HTMLs e o XML em outra pasta, use `python3 _src/build.py --output /caminho/da/previa`. O gerador não copia os recursos estáticos nessa modalidade.

## Onde fazer mudanças

- `_src/pages/root.html` contém a entrada bilíngue. Cada pasta de idioma tem um `home.html` e as páginas de conteúdo. Por exemplo, `_src/pages/pt/projects/roo.html` gera `pt/projects/roo/index.html`.
- Cada fonte começa com os metadados em JSON, seguidos de uma linha com `---` e do HTML do conteúdo principal. Crie cada página no mesmo caminho relativo em `pt` e `en`. Use links relativos ao diretório final, com barra no fim.
- Para um artigo, use um arquivo existente de `writing/` como modelo. Atualize os campos `article` e `lead`, o conteúdo, as referências e os links relacionados. Mantenha os marcadores `{{intro}}` e `{{bio}}`. A listagem e o sitemap são gerados automaticamente. Ao revisar substancialmente um texto, indique `lastmod` no JSON em formato AAAA-MM-DD.
- `_src/templates/` contém a estrutura compartilhada. `_src/build.py` define navegação, autoria, alternância de idiomas e dados estruturados. CSS, JavaScript e imagens são editados em `assets/`.
- Preserve o arquivo público de verificação do Google e as duas linhas de sitemap em `robots.txt`. O domínio também hospeda o Universal AI.

Inclua no mesmo commit as fontes e a saída gerada. A opção `--check` detecta diferenças sem gravar arquivos. Para remover uma rota, revise os links e as duas traduções. O gerador avisa quando encontra saídas sem fonte e nunca as exclui automaticamente.

O workflow [Portfolio checks](.github/workflows/portfolio.yml) roda nos pull requests e em pushes para `main`. Ele confere geração, sitemap, pares de idioma, links, fragmentos, autoria, metadados e interações simuladas. A publicação do Pages permanece independente desses testes.
