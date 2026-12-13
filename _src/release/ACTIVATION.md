# Transição do GitHub Pages

Este roteiro separa a preparação do workflow da autorização para alterar o site. Antes da mudança, o Pages em modo `legacy` publica pela raiz da branch `main` independentemente dos testes.

## Preparação

1. Registre a saída de `gh api repos/limaronaldo/limaronaldo.github.io/pages --jq '{build_type,source,html_url}'`, o SHA saudável, o pacote e os hashes da produção fora do repositório.
2. Confira as proteções de branch e restrinja o ambiente `github-pages` à branch `main`. Mantenha a variável de repositório `PORTFOLIO_PAGES_ACTIVATED` ausente ou diferente de `true`.
3. Valide em PR. Exija sucesso de `validate`, `package`, `e2e`, `a11y` e `perf` e confirme que `deploy` foi pulado. Guarde a execução e o manifesto. Use uma cópia isolada para ensaiar links quebrados, traduções ausentes ou um teste vermelho.

## Mudança autorizada

1. Antes de integrar conteúdo novo em `main`, selecione **Settings → Pages → Source → GitHub Actions** e releia a configuração. Só continue se `build_type` for `workflow`. Coordene a janela de transição com o responsável pela publicação.
2. Integre a revisão aprovada e confira os testes na nova ponta de `main`. Com a variável desativada, o deploy ainda deve ser pulado.
3. Com autorização de publicação, defina `PORTFOLIO_PAGES_ACTIVATED=true` nas variáveis do repositório. Dispare `gh workflow run portfolio.yml --ref main`. Essa configuração também habilita publicações futuras por push em `main` após as verificações.
4. Confira o SHA da execução, o ambiente, o resultado efetivo do passo de deploy e a verificação HTTP de todos os hashes. Se a ponta mudou, a execução antiga pode ser pulada. Um job verde por si só não comprova publicação.
5. Confira as páginas principais, as buscas nos dois idiomas, o sitemap e a ausência de arquivos internos. Registre data e SHA e só então marque a proteção como ativa. Inicie as janelas de medição nessa data.

## Recuperação

Desative a variável, confira execuções em andamento e guarde logs e manifestos. Se o conteúdo falhar, prepare uma reversão por PR que recupere os arquivos saudáveis e preserve as verificações. Valide, compare o manifesto com a cópia saudável e repita o procedimento de publicação autorizado sobre a nova ponta. Reexecutar um SHA antigo é bloqueado pela checagem de `main`. Voltar à origem por branch requer autorização específica e uma ponta já verificada. Confira novamente o estado remoto e os bytes servidos.
