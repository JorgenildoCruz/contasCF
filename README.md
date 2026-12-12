# Contas CF

Aplicação desktop local para registrar movimentações da comissão e preencher os modelos S-26, S-44 e S-24 fornecidos.

## Executar e gerar o portátil

No Windows, instale Node.js e execute `npm install` e `npm start`. Para gerar o executável portátil, execute `npm run dist`; o arquivo ficará em `dist`. Ao executar o portátil, mantenha-o em uma pasta com permissão de escrita: `Dados` e `Modelo` são criadas ao lado do executável. Os modelos são copiados na primeira execução sem substituir arquivos existentes. No modo de desenvolvimento, essas pastas ficam na raiz do projeto.

## Utilização

Em **Ações > Parâmetros**, informe os dados da comissão e cadastre as classificações de receitas e despesas com suas letras para a coluna S. Os parâmetros ficam em `Dados\parametros.json`; alterações nas classificações não alteram lançamentos anteriores. Os dados já existentes do mês atual são usados inicialmente quando ainda não houver parâmetros. Classificações antigas continuam nos lançamentos, mesmo sem letra cadastrada.

Escolha o mês e use **Atualizar saldos** para informar os saldos iniciais. Nessa tela, é possível resgatar os saldos finais do mês anterior já salvo; ajustes posteriores exigem novo resgate e salvamento explícitos. Cada mês é independente e salvo em `Dados\AAAA\MM\AAAAMM.json`. Faça cópias de segurança da pasta `Dados`: ela contém os parâmetros, os dados e os anexos em formato JSON.

Cadastre entradas, saídas ou transferências. Transferências afetam as duas contas, mas não são receitas ou despesas no S-44. Em uma saída é possível vincular uma baixa à reserva de despesas futuras. Na tela de movimentações da reserva, registre acréscimos e diminuições manuais; baixas de despesas aparecem automaticamente e são editadas no lançamento associado. O saldo da reserva não é uma movimentação bancária. Acréscimos cadastrados na versão anterior são preservados na primeira gravação do mês.

Na lista e no S-26, os lançamentos são ordenados por data; em cada data, aparecem primeiro as receitas, depois as transferências e as despesas. Dentro de cada tipo, são ordenados pelo número do documento.

Cada lançamento aceita um documento próprio e várias notas com arquivos PDF, PNG ou JPEG de até 20 MB cada. Uma diferença entre o lançamento e suas notas é avisada, mas não impede salvar. O botão **Recibo** gera o S-24 para impressão e assinatura; depois, digitalize e anexe o recibo assinado ao lançamento ou a uma nota.

**Gerar PDFs** oferece incluir as notas nas linhas do S-26. Os relatórios e documentos anexados são gerados no diretório do mês; imagens são convertidas para PDF. Se os relatórios já existirem, escolha entre gerar novas cópias ou substituir os relatórios originais. Comprovantes e recibos existentes nunca são substituídos. O ícone de anexo na lista permite baixar o original ou converter uma imagem para PDF. Imprima os PDFs pelo visualizador padrão. O S-26 pagina os lançamentos; o S-44 aceita até oito classificações de entrada e treze de despesas. Se algum texto não couber nos campos do formulário, abrevie-o antes da exportação.

Os relatórios S-26 e S-44 são preenchidos nos campos interativos dos modelos, mantendo os cálculos do formulário. Valores são exibidos com ponto de milhar e vírgula decimal, enquanto os valores internos permanecem numéricos para os cálculos. A execução automática depende do suporte a JavaScript do leitor de PDF; o sistema já grava os totais calculados. O S-24 não possui campos interativos e é preenchido visualmente. Os campos de confronto bancário/cofre da segunda página do S-26 dependem dos extratos e permanecem em branco para preenchimento e conferência. Revise os formulários gerados, valores e documentos antes de assinar ou arquivar.
